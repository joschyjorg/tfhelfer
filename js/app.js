'use strict';
// Tf-Helfer: Hauptlogik. Alles hängt an EINER Funktion: onFix(wert, quelle).
// Die Simulation (Testmodus) und das GPS (js/gps.js) rufen sie auf; immer ist nur eine Quelle aktiv.

// Das Netz (OSM-Daten) liegt bei der App. Persönliche Daten gibt es NUR auf dem Gerät (IndexedDB, siehe storage.js)
// und kommen per "Laden" dorthin: nie vom Server.
const DATA = { network: 'network.json' };
const OFF_ROUTE_M = 300;

const $ = id => document.getElementById(id);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ohne Speicher weiterarbeiten */ } }
};
const state = {
  passed: 0, net: null, personal: {}, route: null, sel: null, pos: null, proj: null, heading: 0, lastS: 0,
  source: 'none',        // aktive Positionsquelle: 'none' | 'gps' | 'sim' (nie mehr als eine)
  fix: null,             // letzter Wert der Quelle { lat, lon, acc, speed, heading, at }
  hasLock: false,        // gibt es schon eine auf die Strecke bezogene Position?
  lastApplyAt: 0,        // Zeitpunkt des letzten benutzten Wertes
  cand: null,            // Kandidat für "Position liegt woanders auf der Strecke"
  headingSet: false, speed: 0, q: 'off', gpsError: null
};

// Einstellungen der Positionsverarbeitung (fest im Code, nicht in den Einstellungen)
const GPS_MAX_ACC_M = 100;      // Genauigkeit schlechter als 100 m: Wert wird nicht benutzt ("GPS ungenau")
const STALE_MS = 10000;         // länger als 10 s kein neuer Wert: "Kein GPS-Signal"
const WINDOW_M = 3000;          // Suchfenster ± 3 km entlang der Strecke um die letzte bekannte Stelle
const REACQ_MS = 120000;        // nach mehr als 2 Minuten ohne Wert wird wieder auf der ganzen Strecke gesucht
const REACQ_CONFIRM_MS = 15000; // so lange muss eine ganz andere Stelle durchgehend passen, bevor die Position dorthin springt
const MIN_HEAD_SPEED = 2;       // m/s: darunter bleibt der Pfeil in der letzten Richtung
const clock = { now: () => Date.now() };   // austauschbar für Tests

// ---------- Anzeige-Hilfen ----------
// Entfernungen überall in km mit einer Nachkommastelle (auch unter 1 km: 0,9 km ... 0,0 km). Keine Meter.
function fmtDist(m) {
  return (Math.max(0, m) / 1000).toFixed(1).replace('.', ',') + ' km';
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// ---------- Thema ----------
const themeBtns = document.querySelectorAll('[data-set-theme]');
function getColors() {
  const cs = getComputedStyle(document.documentElement);
  const g = n => cs.getPropertyValue(n).trim();
  return { mapbg: g('--mapbg'), route: g('--route'), done: g('--done'), tx: g('--tx'), panel: g('--panel'), mut: g('--mut') };
}
function applyTheme(t) {
  const root = document.documentElement;
  if (t === 'hell' || t === 'dunkel') root.dataset.theme = t; else { delete root.dataset.theme; t = 'auto'; }
  themeBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.setTheme === t)));
  store.set('tf.theme', t);
  themeIcon();
  map.redraw();
}
// Ist die Anzeige gerade dunkel? (gewählt oder "Automatisch" nach System)
function isDark() {
  const t = document.documentElement.dataset.theme;
  return t ? t === 'dunkel' : window.matchMedia('(prefers-color-scheme: dark)').matches;
}
// Kleine Taste oben: zeigt, wohin sie umschaltet
function themeIcon() { $('themeBtn').textContent = isDark() ? '☀' : '☾'; }
$('themeBtn').onclick = () => applyTheme(isDark() ? 'hell' : 'dunkel');
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { themeIcon(); map.redraw(); });

// ---------- Karte und Positionsquellen ----------
// Zwei Quellen mit demselben Ausgang: Simulation (Testmodus, nur PC) und GPS. Beide rufen onFix(wert, quelle) auf.
// Ein Wert hat die Form { lat, lon, acc (m), speed (m/s oder null), heading (Grad oder null) }.
const map = createMap($('map'), getColors);
const sim = createSim(
  () => state.route,
  (lat, lon, ex) => onFix({ lat, lon, acc: 5, speed: ex ? ex.speed : 0, heading: ex ? ex.heading : null }, 'sim'),
  () => { $('simPlay').textContent = 'Start'; }
);
const gps = createGps({
  onFix: f => onFix(f, 'gps'),
  onError: e => { state.gpsError = e; updateQuality(); updateGpsUi(); }
});

// Eingang für jeden Positionswert. Nur die aktive Quelle zählt.
function onFix(fix, src) {
  if (src !== state.source) return;
  const now = clock.now();
  const prev = state.fix;
  state.fix = { lat: fix.lat, lon: fix.lon, acc: Number.isFinite(fix.acc) ? fix.acc : 0, speed: fix.speed, heading: fix.heading, at: now };
  state.gpsError = null;
  // Zu ungenaue Werte werden nicht benutzt: die Anzeige bleibt stehen und wird als "GPS ungenau" markiert
  if (state.fix.acc <= GPS_MAX_ACC_M) applyFix(state.fix, prev, now);
  updateQuality();
}

function fixSpeed(fix, prev) {
  if (Number.isFinite(fix.speed) && fix.speed >= 0) return fix.speed;
  if (prev && fix.at > prev.at) return Geo.dist([prev.lat, prev.lon], [fix.lat, fix.lon]) / ((fix.at - prev.at) / 1000);
  return 0;
}

// Wert auf die Strecke legen (Projektion), Richtung bestimmen, Anzeige aktualisieren
function applyFix(fix, prev, now) {
  const route = state.route;
  state.pos = { lat: fix.lat, lon: fix.lon };
  if (!route) return;
  // Ganze Strecke durchsuchen: beim ersten Wert und nach mehr als 2 Minuten Signalverlust. Sonst nur ein Fenster um die letzte Stelle.
  const whole = !state.hasLock || now - state.lastApplyAt > REACQ_MS;
  let pr;
  if (whole) {
    pr = Route.project(route, fix.lat, fix.lon, state.lastS);
    state.cand = null;
  } else {
    pr = Route.project(route, fix.lat, fix.lon, state.lastS, { from: state.lastS - WINDOW_M, to: state.lastS + WINDOW_M });
    if (!pr) pr = Route.project(route, fix.lat, fix.lon, state.lastS);
    if (pr.off > OFF_ROUTE_M) {
      // Im Fenster liegt die Strecke weit weg. Passt der Wert anderswo auf die Strecke, wird das nur dann
      // übernommen, wenn es durchgehend (REACQ_CONFIRM_MS) dieselbe Stelle ist. Ein einzelner Ausreißer ändert nichts.
      const g = Route.project(route, fix.lat, fix.lon, state.lastS);
      if (g.off <= OFF_ROUTE_M && Math.abs(g.s - state.lastS) > WINDOW_M) {
        if (state.cand && Math.abs(g.s - state.cand.s) < 500) {
          if (now - state.cand.since >= REACQ_CONFIRM_MS) { pr = g; state.cand = null; }
        } else state.cand = { s: g.s, since: now };
      } else state.cand = null;
      if (pr !== g) pr = Object.assign({}, pr, { s: state.lastS }); // Entfernungen bleiben bei der letzten bekannten Stelle
    } else state.cand = null;
  }
  state.proj = pr;
  state.lastS = pr.s;
  state.hasLock = true;
  state.lastApplyAt = now;
  // Richtung: nur bei Geschwindigkeit über MIN_HEAD_SPEED, sonst bleibt die letzte Richtung
  const spd = fixSpeed(fix, prev);
  state.speed = spd;
  if (spd > MIN_HEAD_SPEED) {
    if (Number.isFinite(fix.heading)) state.heading = fix.heading;
    else if (prev && Geo.dist([prev.lat, prev.lon], [fix.lat, fix.lon]) > 3) state.heading = Geo.bearing([prev.lat, prev.lon], [fix.lat, fix.lon]);
    state.headingSet = true;
  } else if (!state.headingSet) state.heading = pr.bearing; // Anfang: Richtung der Strecke
  map.setPosition(state.pos, state.heading, pr.s);
  render();
}

// Ohne Quelle (oder vor dem ersten Wert): Anzeige ab Streckenanfang, grau
function showStart() {
  const r = state.route;
  if (!r) return;
  const p = r.pts[0];
  state.pos = { lat: p[0], lon: p[1] };
  state.proj = Route.project(r, p[0], p[1], 0);
  state.lastS = state.proj.s;
  state.heading = state.proj.bearing;
  state.headingSet = false;
  map.setPosition(state.pos, state.heading, state.proj.s);
  render();
}

// Zustand des Signals: ok | bad (zu ungenau) | lost (kein neuer Wert) | wait (noch nichts) | off (keine Quelle)
function updateQuality() {
  const now = clock.now();
  let q = 'ok', text = '';
  if (state.source === 'none') { q = 'off'; text = 'GPS aus – Anzeige ab Streckenanfang'; }
  else if (state.gpsError && !state.fix) { q = 'wait'; text = 'GPS: ' + gpsErrorShort(state.gpsError.code); }
  else if (!state.fix) { q = 'wait'; text = 'Warte auf GPS-Signal …'; }
  else if (now - state.fix.at > STALE_MS) { q = 'lost'; text = 'Kein GPS-Signal seit ' + Math.round((now - state.fix.at) / 1000) + ' s'; }
  else if (state.fix.acc > GPS_MAX_ACC_M) { q = 'bad'; text = 'GPS ungenau'; }
  state.q = q;
  const sb = $('gpsStatus');
  sb.classList.toggle('hide', q === 'ok');
  sb.classList.toggle('quiet', q === 'off');
  if (sb.textContent !== text) sb.textContent = text;
  document.querySelector('.side').classList.toggle('stale', q !== 'ok');
  map.setStale(q !== 'ok');
  // "Nicht auf der Strecke" nur bei brauchbarem Signal
  const pr = state.proj;
  const off = q === 'ok' && !!pr && pr.off > OFF_ROUTE_M;
  $('offwarn').classList.toggle('hide', !off);
  if (off) setText($('offdist'), '· Abstand ' + fmtDist(pr.off));
}

function isMoving() {
  return state.source !== 'none' && !!state.fix && clock.now() - state.fix.at < STALE_MS && state.speed > MIN_HEAD_SPEED;
}

function setSource(kind) {
  if (kind === state.source) return;
  if (state.source === 'gps') gps.stop();
  if (state.source === 'sim') { sim.playing = false; $('simPlay').textContent = 'Start'; }
  state.source = kind;
  state.fix = null; state.hasLock = false; state.cand = null; state.gpsError = null; state.speed = 0;
  $('testMode').checked = kind === 'sim';
  $('simPanel').classList.toggle('hide', kind !== 'sim');
  store.set('tf.gps', kind === 'gps' ? 'on' : 'off');
  updateQuality();
  if (kind === 'gps') gps.start();
  if (kind === 'sim') sim.emit();
  updateQuality();
  updateGpsUi();
}

// ---------- GPS in Info ----------
function gpsErrorShort(code) {
  return code === 'denied' ? 'Zugriff verweigert' : code === 'timeout' ? 'Zeitüberschreitung' : code === 'unsupported' ? 'nicht unterstützt' : 'nicht verfügbar';
}
const GPS_HELP = {
  denied: 'Der Zugriff auf den Standort wurde verweigert. So erlauben Sie ihn: In Chrome auf das Symbol links neben der Adresse tippen, Berechtigungen, Standort, Zulassen. Bei der installierten App: Android-Einstellungen, Apps, Chrome, Berechtigungen, Standort, Zulassen. Danach hier „Erneut versuchen“ drücken.',
  unavailable: 'Der Standort ist nicht verfügbar. Standort (GPS) des Tablets in den Schnelleinstellungen einschalten und freie Sicht zum Himmel suchen (nicht im Gebäude). Es wird weiter versucht.',
  timeout: 'Noch kein Wert vom GPS erhalten. Freie Sicht zum Himmel? Das erste Signal kann einige Minuten dauern. Es wird weiter versucht.',
  unsupported: 'Dieses Gerät oder diese Seite erlaubt keine Standortabfrage. Die App muss über HTTPS (oder localhost) geöffnet sein.'
};
function updateGpsUi() {
  const on = state.source === 'gps';
  const stopped = on && !gps.running;   // z. B. Zugriff verweigert
  setText($('gpsBtn'), stopped ? 'Erneut versuchen' : on ? 'GPS ausschalten' : 'GPS einschalten');
  setText($('menuGps'), $('gpsBtn').textContent);
  $('gpsBtn').classList.toggle('primary', !on || stopped);
  const line = $('gpsInfo'), help = $('gpsHelp');
  let text = 'GPS ist aus.', bad = false, hint = '';
  if (state.source === 'sim') text = 'GPS ist aus. Testmodus (Simulation) ist aktiv.';
  else if (on) {
    const f = state.fix, now = clock.now();
    if (state.gpsError && !f) { text = 'GPS: ' + gpsErrorShort(state.gpsError.code) + '.'; bad = true; hint = GPS_HELP[state.gpsError.code]; }
    else if (!f) text = 'GPS eingeschaltet. Warte auf das erste Signal …';
    else {
      const age = Math.round((now - f.at) / 1000);
      const acc = Math.round(f.acc) + ' m';
      if (state.q === 'lost') { text = 'Kein GPS-Signal seit ' + age + ' s. Letzte Genauigkeit ' + acc + '.'; bad = true; }
      else if (state.q === 'bad') { text = 'GPS ungenau: Genauigkeit ' + acc + ' (schlechter als 100 m). Letzter Wert vor ' + age + ' s.'; bad = true; }
      else text = 'GPS aktiv · Genauigkeit ' + acc + ' · letzter Wert vor ' + age + ' s';
      if (state.gpsError) { hint = GPS_HELP[state.gpsError.code]; }
    }
  }
  setText(line, text);
  line.classList.toggle('bad', bad);
  setText(help, hint || '');
  help.classList.toggle('hide', !hint);
}
$('gpsBtn').onclick = () => {
  if (state.source === 'gps' && !gps.running) { state.gpsError = null; gps.start(); updateQuality(); updateGpsUi(); return; } // nach Verweigerung: erneut versuchen
  setSource(state.source === 'gps' ? 'none' : 'gps');
};
$('gpsStatus').onclick = () => $('infoBtn').click();

// War GPS beim letzten Mal an und ist die Erlaubnis schon erteilt, startet es von selbst. Sonst nur auf Knopfdruck.
async function gpsAutostart() {
  if (store.get('tf.gps') !== 'on') return;
  try {
    const p = await navigator.permissions.query({ name: 'geolocation' });
    if (p.state === 'granted' && state.source === 'none') setSource('gps');
  } catch (e) { /* ohne Permissions-API nur per Knopf */ }
}

// Vorläufige Schlüssel ("TMP-...", echte Ril 100 noch unbekannt) werden nie als Ril 100 angezeigt
function rilText(ril) { return /^TMP-/.test(ril || '') ? '' : ril; }

// ---------- Anzeige rechts ----------
// Auf der Hauptseite stehen nur Name, Entfernung und Zs 2. Rufnummern, Strecke und Angaben stehen in "Details".
// Strecken-Nummern einer Betriebsstelle (Streckenbuch/Autor), ohne Verweise
function streckeNummern(ril) {
  const p = state.personal.stations && state.personal.stations[ril];
  return ((p && p.strecke) || []).map(x => String(x.nummer)).filter(Boolean);
}
// Dieselbe Nummer kann in zwei Regionen zwei verschiedene Linien sein. Regionen gehören zur selben Linie, wenn eine
// Betriebsstelle beide trägt oder ein Streckenabschnitt beide Teile verbindet. Ergebnis je Nummer: Map Region -> Name der Gruppe ("Nord/West").
// Einträge ohne Region passen zu allen.
let streckenGruppenCache = null;
function streckenGruppen() {
  const c = streckenGruppenCache;
  if (c && c.daten === state.personal && c.netz === state.net) return c.karte;
  const je = new Map();   // Nummer -> [{ regionen: Set, stationen: Set }, ...]
  const zusammenlegen = (nr, teile) => {
    const neu = { regionen: new Set(), stationen: new Set() };
    teile.forEach(t => { t.regionen.forEach(v => neu.regionen.add(v)); t.stationen.forEach(v => neu.stationen.add(v)); });
    je.set(nr, (je.get(nr) || []).filter(g => !teile.includes(g)).concat(neu));
  };
  Object.entries((state.personal && state.personal.stations) || {}).forEach(([ril, p]) => (p.strecke || []).forEach(x => {
    const r = (x.regionen || []).filter(Boolean);
    if (!r.length) return;
    const nr = String(x.nummer);
    const treffer = (je.get(nr) || []).filter(g => r.some(v => g.regionen.has(v)));
    zusammenlegen(nr, treffer.concat({ regionen: new Set(r), stationen: new Set([ril]) }));
  }));
  // An der Buchgrenze liegt die letzte Betriebsstelle des einen Buches neben der ersten des anderen:
  // verbindet ein Abschnitt des Netzes zwei Teile derselben Nummer, ist es eine Strecke
  ((state.net && state.net.segments) || []).forEach(s => {
    je.forEach((gruppen, nr) => {
      if (gruppen.length < 2) return;
      const a = gruppen.find(g => g.stationen.has(s.from));
      const b = gruppen.find(g => g.stationen.has(s.to));
      if (a && b && a !== b) zusammenlegen(nr, [a, b]);
    });
  });
  const karte = new Map();
  je.forEach((gruppen, nr) => {
    const m = new Map();
    gruppen.forEach(g => { const name = [...g.regionen].sort().join('/'); g.regionen.forEach(v => m.set(v, name)); });
    karte.set(nr, { mehrere: gruppen.length > 1, region: m });
  });
  streckenGruppenCache = { daten: state.personal, netz: state.net, karte };
  return karte;
}
// Kennzeichnung einer Strecke: nur die Nummer; "200 (Nord)" erst, wenn es die Nummer als zwei verschiedene Linien gibt
function streckeKennung(nr, regionen) {
  const g = streckenGruppen().get(String(nr));
  if (!g || !g.mehrere) return String(nr);
  const r = (regionen || []).find(v => g.region.has(v));
  return r ? nr + ' (' + g.region.get(r) + ')' : String(nr);
}
function streckeKennungen(ril) {
  const p = state.personal.stations && state.personal.stations[ril];
  return ((p && p.strecke) || []).filter(x => x.nummer).map(x => streckeKennung(x.nummer, x.regionen));
}
// Woher stammt ein Eintrag? "Strecke 100 · BZ Nord" (weitere Herkunft, wenn derselbe Eintrag auch aus anderer Strecke kam)
function herkunftText(rec) {
  const one = (s, r) => 'Strecke ' + s + (r ? ' · BZ ' + r : '');
  const parts = [];
  if (rec && rec.strecke) parts.push(one(rec.strecke, rec.region));
  ((rec && rec.auch_in) || []).forEach(x => parts.push(one(x.strecke, x.region)));
  return parts.join(', ');
}
// Verweise "Siehe Strecke N" / "Siehe auch Strecke N", deren Strecke noch nicht geladen ist: Texte für Hauptkarte und Details
function verweisTexte(p) {
  const have = new Set(((p && p.strecke) || []).map(x => streckeKennung(x.nummer, x.regionen)));
  const auch = {};   // Kennung -> true, wenn nur "siehe auch"
  ((p && p.verweise) || []).forEach(v => {
    const n = streckeKennung(v.nummer, [v.region]);   // der Verweis gilt in der Region des Buches, in dem er steht
    if (have.has(n)) return;
    auch[n] = auch[n] === undefined ? !!v.auch : auch[n] && !!v.auch;
  });
  const voll = Object.keys(auch).filter(n => !auch[n]), mehr = Object.keys(auch).filter(n => auch[n]);
  const out = [];
  if (voll.length) out.push('Daten in Strecke ' + voll.join(', ') + ': noch nicht geladen');
  if (mehr.length) out.push('Weitere Angaben in Strecke ' + mehr.join(', ') + ': noch nicht geladen');
  return out;
}
// ---------- Zs 2 ----------
// Angezeigt wird nur, was für genau diese Betriebsstelle gespeichert ist:
//  - zeilen: eindeutig gelesene Einträge (Feld zs2)
//  - tabellen: Zs-2-Tabellen aus dem Streckenbuch, die der Import nicht (vollständig) lesen konnte: wortgetreu
// Ist beides leer, steht "keine Angabe". Nichts wird ergänzt oder von Nachbarn übernommen.
const ZS2_TABELLE = /Buchstaben am Signal Zs\s?2/i;
const ZS2_KOPF = /^(Standort\b|Buchstabe\b|[\d ]+$|•$)/;
// Steht jede Zeile der Tabelle schon in den gelesenen Einträgen? (im Zweifel: nein, dann wird die Tabelle gezeigt)
function zsGelesen(zeile, rows) {
  const glatt = t => String(t || '').replace(/\s+/g, ' ').trim();
  const z = glatt(zeile);
  const paare = [...z.matchAll(/([A-Z])\s*=\s*/g)];
  if (paare.length) return paare.every((m, i) => {
    const r = glatt(z.slice(m.index + m[0].length, i + 1 < paare.length ? paare[i + 1].index : z.length));
    return rows.some(x => x.buchstabe === m[1] && glatt(x.richtung) === r);
  });
  return rows.some(x => {
    const ende = glatt(x.buchstabe + ' ' + x.richtung);
    if (z === ende) return true;
    return z.endsWith(' ' + ende) && glatt(x.standort).includes(z.slice(0, -ende.length).trim());
  });
}
function zsDaten(ril) {
  const p = state.personal.stations && state.personal.stations[ril];
  const zeilen = ((p && p.zs2) || []).filter(z => z.buchstabe || z.richtung);
  const tabellen = [];
  let imBuch = 0;
  ((p && p.angaben) || []).filter(a => ZS2_TABELLE.test(a.titel || '')).forEach(a => {
    imBuch++;
    const lines = String(a.text || '').split('\n').concat((a.tabelle || []).map(r => r.text || ''))
      .map(l => l.replace(/[ --]/g, ' ').trim()).filter(l => l && !ZS2_KOPF.test(l));
    if (!lines.length || lines.every(l => zsGelesen(l, zeilen))) return;
    const teil = (/^\[([^\]]+)\]/.exec(a.titel) || [])[1];
    tabellen.push({ quelle: [a.strecke ? 'Strecke ' + a.strecke : '', teil || ''].filter(Boolean).join(', '), text: lines.join(' · ') });
  });
  return { zeilen, tabellen, imBuch };
}
// Fahrtrichtung: Nur wenn die Ziele reine Ortsnamen sind und ein Teil davon eindeutig voraus auf der Route liegt,
// werden nur diese gezeigt. Sonst (auch bei "Schnellfahrstrecke", "Gleis", Klammerzusätzen) alle.
function zsRichtung(rows, voraus, zurueck) {
  const klein = t => String(t || '').trim().toLowerCase();
  const ort = r => r && !/[()/,]|gleis|strecke|bahn\b|gbf|rbf|sfs/i.test(r);
  if (!rows.length || !rows.every(z => ort(z.richtung))) return null;
  const trifft = (r, namen) => namen.some(n => n === r || n.startsWith(r + ' ') || n.startsWith(r + '-'));
  const v = voraus.map(klein), h = zurueck.map(klein);
  const passt = rows.filter(z => trifft(klein(z.richtung), v) && !trifft(klein(z.richtung), h));
  return passt.length && passt.length < rows.length ? passt : null;
}
// Alles für die Anzeige. idx: Platz der Betriebsstelle in der Route (ohne idx: keine Richtung bekannt)
function zsInfo(ril, idx) {
  const d = zsDaten(ril);
  let rows = d.zeilen, weitere = 0;
  const sts = state.route && state.route.stations;
  if (!d.tabellen.length && sts && idx >= 0) {
    const passt = zsRichtung(rows, sts.slice(idx + 1).map(s => s.name), sts.slice(0, idx).map(s => s.name));
    if (passt) { weitere = rows.length - passt.length; rows = passt; }
  }
  const groups = [];
  rows.forEach(z => {
    const standort = String(z.standort || '').replace(/[,;:\s]+$/, '');
    let g = groups.find(x => x.standort === standort);
    if (!g) { g = { standort, chips: [] }; groups.push(g); }
    g.chips.push({ b: z.buchstabe, r: z.richtung });
  });
  // Kurzmarke für "Danach" und "Zuletzt"
  const buchst = [...new Set(rows.map(z => z.buchstabe).filter(Boolean))];
  const kurz = d.tabellen.length ? 'Zs 2 Tab.' : !rows.length ? 'Zs 2 –'
    : buchst.length && buchst.length <= 2 ? 'Zs 2 ' + buchst.join(' ') : 'Zs 2 ✓';
  return { groups, tabellen: d.tabellen, weitere, kurz };
}
// Bei jedem Positionswert gebraucht: nur neu rechnen, wenn sich Betriebsstelle, Route oder Daten ändern
let zsCache = { daten: null, route: null, map: new Map() };
function zsFuer(stn, idx) {
  if (zsCache.daten !== state.personal || zsCache.route !== state.route) zsCache = { daten: state.personal, route: state.route, map: new Map() };
  const key = stn.ril100 + '|' + idx;
  let v = zsCache.map.get(key);
  if (!v) { v = zsInfo(stn.ril100, idx); v.sig = JSON.stringify(v); zsCache.map.set(key, v); }
  return v;
}

// Wie viele Betriebsstellen sind passiert? Gerechnet wird aus der Lage entlang der Strecke,
// nicht aus Ereignissen: bei Rückwärtsfahrt stellt sich alles von selbst zurück.
// Kleine Hysterese (HYST_M), damit die Anzeige an der Grenze nicht flackert.
const HYST_M = 50;
function updatePassed(s) {
  const st = state.route.stations, n = st.length;
  let p = Math.min(state.passed, n);
  const fwd = i => (i === n - 1 ? st[i].s : st[i].s + HYST_M); // Endstation: Ende der Strecke genügt
  while (p < n && s >= fwd(p)) p++;
  while (p > 0 && s < st[p - 1].s - HYST_M) p--;
  state.passed = p;
}
// Text nur ändern, wenn er sich wirklich ändert (sonst wird der Textknoten bei jedem Wert ersetzt)
function setText(e, text) { if (e.textContent !== text) e.textContent = text; }

// Kompakte Blöcke "Zuletzt" (Name) und "Danach" (Name, Entfernung).
// WICHTIG: Schaltflächen werden NICHT bei jedem Positionswert neu gebaut. Sonst verschwindet der Knopf zwischen
// Drücken und Loslassen, und der Klick geht verloren. Name und Klick werden nur gesetzt, wenn sich die
// Betriebsstelle ändert; bei jedem Wert ändert sich nur der Entfernungstext.
function setMini(prefix, stn, dist, zs) {
  const nm = $(prefix + 'Name');
  const key = stn ? stn.ril100 + '|' + stn.name : '';
  if (nm.dataset.key !== key) {
    nm.dataset.key = key;
    nm.textContent = stn ? stn.name : '—';
    nm.disabled = !stn;
    nm.onclick = stn ? () => openDetails(stn.ril100) : null;
  }
  setText($(prefix + 'Zs'), zs ? zs.kurz : '');
  const d = $(prefix + 'Dist');
  if (d) setText(d, stn && dist != null ? fmtDist(dist) : '');
}

// Hauptblock: Name der nächsten Betriebsstelle und darunter Zs 2
function buildMain(nx, zs) {
  const det = $('details'), nn = $('nextName');
  det.replaceChildren();
  nn.replaceChildren();
  if (nx) {
    const nb = el('button', 'namelink', rilText(nx.ril100) ? nx.name + ' – ' + nx.ril100 : nx.name);
    nb.type = 'button';
    nb.onclick = () => openDetails(nx.ril100);
    nn.append(nb);
  } else nn.textContent = 'Ziel erreicht';
  if (!zs) return;
  if (!zs.groups.length && !zs.tabellen.length) {
    det.append(el('div', 'zsleer', 'Zs 2: keine Angabe'));
    return;
  }
  det.append(el('span', 'lab zshead', 'Mögliche Zs 2'));
  zs.groups.forEach(g => {
    const zr = el('div', 'zsrow');
    if (g.standort) zr.append(el('span', 'zsst', g.standort + ':'));
    g.chips.forEach(ch => {
      const sp = el('span', 'zsc');
      if (ch.b) sp.append(el('span', 'chip', ch.b));
      if (ch.r) sp.append(' ' + ch.r);
      zr.append(sp);
    });
    det.append(zr);
  });
  if (zs.weitere) det.append(el('div', 'zsmehr', 'Andere Richtung: ' + zs.weitere + ' in Details'));
  zs.tabellen.forEach(t => {
    const d = el('div', 'zstab');
    d.append(el('span', 'zsst', 'Tabelle' + (t.quelle ? ' (' + t.quelle + ')' : '') + ': '), t.text);
    det.append(d);
  });
}

// Signatur des aufgebauten Hauptblocks: nur wenn sie sich ändert (andere Betriebsstelle, geänderte Daten), wird neu gebaut
let mainSig = null;

function render() {
  const r = state.route, pr = state.proj;
  if (!r || !pr) {
    if (mainSig !== null) { $('details').replaceChildren(); $('nextName').replaceChildren(); mainSig = null; }
    return;
  }
  const s = pr.s;
  const sts = r.stations;
  updatePassed(s);
  map.setFocus(state.passed);   // nächste Betriebsstelle: ihre Beschriftung hat auf der Karte Vorrang
  const last = state.passed > 0 ? sts[state.passed - 1] : null;      // Zuletzt: zuletzt passierte Betriebsstelle
  const nx = state.passed < sts.length ? sts[state.passed] : null;   // Hauptanzeige: nächste voraus
  const after = state.passed + 1 < sts.length ? sts[state.passed + 1] : null; // Danach
  setMini('last', last, null, last && zsFuer(last, state.passed - 1));
  setMini('after', after, after ? after.s - s : null, after && zsFuer(after, state.passed + 1));
  setText($('distNext'), nx ? fmtDist(nx.s - s) : fmtDist(0));
  const zs = nx ? zsFuer(nx, state.passed) : null;
  const sig = (nx ? nx.ril100 : 'ziel') + '|' + state.passed + '|' + (zs ? zs.sig : '');
  if (sig !== mainSig) { mainSig = sig; buildMain(nx, zs); }
  const zielSt = r.stations[r.stations.length - 1];
  // Entfernung bis Ziel nur zeigen, wenn die nächste Betriebsstelle nicht schon das Ziel ist
  $('goalBox').classList.toggle('invis', !nx || nx === zielSt); // Platz bleibt erhalten, damit nichts springt
  setText($('distGoal'), fmtDist(r.total - s));
  setText($('goalName'), zielSt.name);

  updateQuality(); // "Nicht auf der Strecke" und grau/aktuell je nach Signal

  if (!dragging) $('simPos').value = Math.round(sim.s);
  setText($('simPosVal'), (sim.s / 1000).toFixed(1).replace('.', ',') + ' km');
}

// ---------- Route wählen ----------
function showError(msg) {
  $('errbox').textContent = msg || '';
  $('errbox').classList.toggle('hide', !msg);
}

function applyRoute(sel) {
  const res = Route.build(state.net, sel.start, sel.ziel, sel.via);
  if (res.error) return res.error;
  state.sel = { start: sel.start, ziel: sel.ziel, via: res.via };
  state.route = res;
  state.proj = null; state.lastS = 0; state.pos = null; state.passed = 0; state.hasLock = false; state.cand = null;
  store.set('tf.route', JSON.stringify(state.sel));
  const nm = id => state.net.stations.find(s => s.ril100 === id).name;
  $('routeName').textContent = nm(res.startId) + ' → ' + nm(res.zielId) + (res.via.length ? '  (+' + res.via.length + ')' : '');
  $('simPos').max = Math.round(res.total);
  sim.reset();
  $('simPlay').textContent = 'Start';
  map.setRoute(res);
  map.setFollow();
  // Gibt es schon einen brauchbaren Wert der aktiven Quelle, gilt er sofort für die neue Route
  const f = state.fix;
  if (state.source === 'sim') sim.emit();
  else if (state.source === 'gps' && f && f.acc <= GPS_MAX_ACC_M) applyFix(f, null, clock.now());
  else showStart();
  return null;
}

// ---------- Bedienelemente ----------
// "Gesamte Strecke" steht im Menü; im Hochformat wird dazu die Karte geöffnet
$('zall').onclick = () => { $('menuDlg').close(); if (isPortrait()) openMap(); map.showAll(); };
$('zfollow').onclick = () => map.setFollow();
// "Folgen" zeigt an, ob die Karte der Position folgt (nach einer Geste oder "Gesamte Strecke" ist es aus)
map.onViewChange = () => $('zfollow').setAttribute('aria-pressed', String(map.isFollowing()));
themeBtns.forEach(b => { b.onclick = () => applyTheme(b.dataset.setTheme); });

// Schriftgröße (Klein / Mittel / Groß) über die CSS-Variable --fs
const fsBtns = document.querySelectorAll('[data-set-fs]');
function applyFs(v) {
  if (!['klein', 'mittel', 'gross'].includes(v)) v = 'mittel';
  if (v === 'mittel') delete document.documentElement.dataset.fs; else document.documentElement.dataset.fs = v;
  fsBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.setFs === v)));
  store.set('tf.fs', v);
}
fsBtns.forEach(b => { b.onclick = () => applyFs(b.dataset.setFs); });

// Hintergrundkarte (Natural Earth) an/aus, Standard an, Auswahl wird gemerkt
const bgBtns = document.querySelectorAll('[data-set-bg]');
function applyBg(v) {
  if (v !== 'aus') v = 'an';
  map.setBackgroundVisible(v === 'an');
  bgBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.setBg === v)));
  store.set('tf.bg', v);
}
bgBtns.forEach(b => { b.onclick = () => applyBg(b.dataset.setBg); });

// Testmodus: nur auf Wunsch (PC), standardmäßig aus, wird nicht gespeichert. Er schaltet das GPS aus (nur eine Quelle).
$('testMode').onchange = e => setSource(e.target.checked ? 'sim' : 'none');
// ---------- Menü ☰ ----------
$('menuBtn').onclick = () => { updateGpsUi(); $('menuDlg').showModal(); };
$('menuClose').onclick = () => $('menuDlg').close();
$('menuDlg').addEventListener('click', e => { if (e.target === $('menuDlg')) $('menuDlg').close(); }); // Tippen daneben schließt
$('menuGps').onclick = () => { $('gpsBtn').click(); if (state.source !== 'gps') return; $('menuDlg').close(); };
$('infoBtn').onclick = () => { $('menuDlg').close(); $('infoDlg').showModal(); };
$('menuDaten').onclick = () => { $('infoBtn').click(); $('datenSec').scrollIntoView(); };
$('infoClose').onclick = () => $('infoDlg').close();

// ---------- Karte im Hochformat ----------
// Standard: zugeklappt (die Anzeige hat den ganzen Schirm). "Karte öffnen" zeigt sie bildschirmfüllend. Die Wahl wird gemerkt.
// Im Querformat liegt die Karte immer links; die Regeln stehen in style.css (orientation).
function isPortrait() { return window.matchMedia('(orientation: portrait)').matches; }
// Die offene Karte verhält sich bei der Zurück-Taste wie ein Fenster (siehe Verlauf in details.js)
const mapLayer = {
  id: 'karte', open: false,
  close() { if (!this.open) return; this.open = false; document.body.classList.remove('mapopen'); store.set('tf.map', 'zu'); modalHistory.closed(this); }
};
function openMap() {
  if (mapLayer.open) return;
  mapLayer.open = true;
  document.body.classList.add('mapopen');
  store.set('tf.map', 'offen');
  modalHistory.opened(mapLayer);
}
$('mapOpen').onclick = openMap;
$('mapClose').onclick = () => mapLayer.close();

$('simPlay').onclick = () => {
  if (!state.route) return;
  if (!sim.playing && sim.s >= state.route.total) sim.s = 0;
  sim.playing = !sim.playing;
  sim.last = null;
  $('simPlay').textContent = sim.playing ? 'Pause' : 'Start';
};
let dragging = false;
const posEl = $('simPos');
['pointerdown', 'touchstart'].forEach(ev => posEl.addEventListener(ev, () => { dragging = true; }, { passive: true }));
['pointerup', 'pointercancel', 'touchend', 'change', 'blur'].forEach(ev => posEl.addEventListener(ev, () => { dragging = false; }));
posEl.oninput = () => { sim.s = +posEl.value; sim.emit(); };
$('simSpeed').onchange = e => { sim.speedKmh = +e.target.value; };
$('simFactor').onchange = e => { sim.factor = +e.target.value; };
$('simOff').oninput = e => {
  sim.offset = +e.target.value;
  $('simOffVal').textContent = fmtDist(Math.abs(sim.offset));
  sim.emit();
};

// ---------- Start ----------
async function loadJson(url, required) {
  try {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error(url + ' ' + r.status);
    return await r.json();
  } catch (e) {
    if (required) throw e;
    return null;
  }
}

async function init() {
  applyTheme(store.get('tf.theme') || 'auto');
  applyFs(store.get('tf.fs') || 'mittel');
  applyBg(store.get('tf.bg') || 'an');
  // Hintergrundkarte: optional, die App läuft auch ohne sie
  loadJson('hintergrund.json', false).then(d => { if (d && d.format_version === 1) map.setBackground(d); });
  state.personal = (await Store.loadPersonal()) || {};   // ohne persönliche Daten läuft die App trotzdem
  try {
    state.net = await loadJson(DATA.network, true);
  } catch (e) {
    showError('Streckendaten (network.json) konnten nicht geladen werden. Bitte die App einmal mit Internet öffnen oder über App-starten.bat starten.');
    if (typeof datenInit === 'function') datenInit();
    return;
  }
  const ids = state.net.stations.map(s => s.ril100);
  let sel = null;
  try { sel = JSON.parse(store.get('tf.route')); } catch (e) { sel = null; }
  // Standardroute, wenn keine gemerkte gültig ist: vom ersten Eintrag zur am weitesten entfernten Betriebsstelle, die verbunden ist
  // (die Daten können aus mehreren getrennten Strecken bestehen, dann gibt es zwischen erster und letzter keinen Weg)
  const standard = () => {
    for (const a of ids) {
      for (let k = ids.length - 1; k >= 0; k--) {
        if (ids[k] !== a && !Route.build(state.net, a, ids[k], []).error) return { start: a, ziel: ids[k], via: [] };
      }
    }
    return null;
  };
  if (!sel || !ids.includes(sel.start) || !ids.includes(sel.ziel) || sel.start === sel.ziel) sel = standard();
  if (sel) sel.via = (sel.via || []).filter(v => ids.includes(v));
  if (!sel || applyRoute(sel)) { const d = standard(); if (d) applyRoute(d); }
  setInterval(() => { sim.tick(performance.now()); }, 50);
  // Jede Sekunde: Signalzustand und Anzeige in Info prüfen. Die Simulation im Stand meldet sich weiter (wie ein GPS im Stand).
  setInterval(() => {
    if (state.source === 'sim' && !sim.playing) sim.emit();
    updateQuality();
    updateGpsUi();
  }, 1000);
  updateGpsUi();
  if (typeof datenInit === 'function') datenInit();
  gpsAutostart();
  if (store.get('tf.map') === 'offen' && isPortrait()) openMap();
}
window.tf = { state, sim, gps, map, clock, onFix, setSource, applyRoute, fmtDist, updateQuality }; // zum Testen in der Konsole
init();
