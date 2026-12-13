'use strict';
// Unterwegs: Auf welcher Strecke bin ich? Weiche ich von der Planung ab? Wo etwa bin ich ohne Signal?
// Außerdem das Öffnen von "Tour planen" im Hauptbildschirm. Die App ist kein Navigator: Sie zeigt nur an,
// entschieden wird von Hand. Es wird nie von selbst neu geplant und nie vor einer "falschen Richtung" gewarnt.
// Wird nach app.js, details.js, daten.js und karte.js geladen.

const Fahrt = (() => {
  const AB_M = 80;               // weiter weg von der Planung = "außerhalb" (zum Zurückfinden reicht ZURUECK_M)
  const ZURUECK_M = 40;
  const AB_MS = 8000;            // so lange am Stück und mit mindestens AB_WERTE Werten
  const AB_WERTE = 3;
  const NAH_M = 45;              // Abschnitte so nah an der Position kommen als eigene Linie in Frage
  const RICHTUNG_GRAD = 35;      // und nur, wenn sie zur Fahrtrichtung passen
  const GLEICH_NAH_M = 15;       // liegt eine andere Nummer fast gleich nah, heißt es "im Bereich …"
  const WECHSEL_MS = 5000;       // eine neue Anzeige muss so lange gelten (die Nummer soll nicht springen)
  const LINIE_KM = 80;           // so weit wird der befahrenen Linie voraus gefolgt
  const GESCHAETZT_VOLL_S = 60;  // ohne Signal: so lange mit der letzten Geschwindigkeit,
  const GESCHAETZT_MAX_S = 240;  // dann langsamer werdend bis zum Stillstand nach dieser Zeit
  const GESCHAETZT_AB_MS = 3;    // nur, wenn man vorher wenigstens so schnell war (m/s)

  let modus = 'plan';            // 'plan' | 'linie' (nach "Ich fahre hier")
  let ab = null;                 // außerhalb der Planung: { x, nr, ignoriert, leaveS }
  let anwaerter = null;          // { seit, n }: Abweichung noch nicht bestätigt
  let zurueckSeit = 0, linieSeit = 0;
  let nah = [];                  // Abschnitte nahe der letzten Position, zur Fahrtrichtung passend
  let kurs = null, tempo = 0, planS = 0, lage = null, zeit = 0;
  let text = '', wunsch = '', wunschSeit = 0, letzteNr = -1;
  let schaetz = null;            // { pfad, s0, grenze, s, pos }
  let meldung = '';

  const gueltig = r => !!r && !!r.kanten && r.daten === FahrtNetz.daten();   // nach neuen Daten wird die Route neu gebaut
  const aktiv = () => FahrtNetz.bereit() && gueltig(state.plan);
  const gerade = x => FahrtNetz.winkel(x.richtung, kurs) < 90;
  const passt = x => kurs === null || Math.min(FahrtNetz.winkel(x.richtung, kurs), FahrtNetz.winkel(x.richtung + 180, kurs)) < RICHTUNG_GRAD;
  const gerichtet = x => 2 * x.i + (gerade(x) ? 0 : 1);

  function neu() {
    modus = 'plan'; ab = null; anwaerter = null; zurueckSeit = 0; linieSeit = 0;
    nah = []; kurs = null; tempo = 0; planS = 0; lage = null; schaetz = null;
    text = ''; wunsch = ''; letzteNr = -1; meldung = '';
    if (state.plan && state.route !== state.plan) routeZeigen(state.plan);
    if (typeof Karte !== 'undefined') { Karte.setZustand('', []); Karte.route(); }
    banner();
  }

  // Abstand zu einer Route, gesucht zuerst um die letzte Stelle herum
  function abstand(route, fix, s) {
    let pr = Route.project(route, fix.lat, fix.lon, s, { from: s - 5000, to: s + 5000 });
    if (!pr || pr.off > AB_M) pr = Route.project(route, fix.lat, fix.lon, s);
    return pr;
  }

  // Die beste Linie unter den nahen Abschnitten; die bisherige Nummer wird bevorzugt
  function besterAbschnitt(acc) {
    const grenze = Math.max(NAH_M, Math.min(acc || 0, GPS_MAX_ACC_M));
    const liste = nah.filter(c => c.d <= grenze);
    if (!liste.length) return null;
    const gleich = liste.find(c => c.d <= liste[0].d + GLEICH_NAH_M && FahrtNetz.nummernAuf(c.i).includes(letzteNr));
    return gleich || liste[0];
  }
  const nummerVon = c => {
    const n = FahrtNetz.nummernAuf(c.i);
    return n.includes(letzteNr) ? letzteNr : n.length ? n[0] : -1;
  };

  // Der befahrenen Linie voraus folgen und sie als angezeigte Route setzen
  function linieFolgen(x) {
    const r = FahrtNetz.ausKanten(FahrtNetz.folgen(x, LINIE_KM, false), state.netEigen);
    routeZeigen(r);
    state.hasLock = false;
    Karte.route();
  }

  // ---------- Jeder Positionswert (vor der Anzeige) ----------
  function position(fix, prev, now) {
    schaetz = null;
    if (!aktiv()) return;
    if (state.fix && state.fix.acc > GPS_MAX_ACC_M) return;
    const spd = fixSpeed(fix, prev);
    if (spd > MIN_HEAD_SPEED) {
      if (Number.isFinite(fix.heading)) kurs = fix.heading;
      else if (prev && Geo.dist([prev.lat, prev.lon], [fix.lat, fix.lon]) > 3) kurs = Geo.bearing([prev.lat, prev.lon], [fix.lat, fix.lon]);
      tempo = spd;
    } else tempo = 0;
    lage = fix; zeit = now;
    const acc = Number.isFinite(fix.acc) ? fix.acc : 0;
    nah = FahrtNetz.nahe(fix.lat, fix.lon, Math.max(NAH_M, Math.min(acc, GPS_MAX_ACC_M)) + 40).filter(passt);

    const pr = abstand(state.plan, fix, planS);
    const planRichtung = kurs === null || Math.min(FahrtNetz.winkel(pr.bearing, kurs), FahrtNetz.winkel(pr.bearing + 180, kurs)) < 30;
    const aufPlan = pr.off <= ZURUECK_M && planRichtung;
    if (modus === 'plan' && !ab && pr.off <= AB_M) { planS = pr.s; anwaerter = null; }

    if (modus === 'plan' && !ab) {
      const c = pr.off > AB_M ? besterAbschnitt(acc) : null;
      if (c && kurs !== null) {
        if (!anwaerter) anwaerter = { seit: now, n: 0 };
        anwaerter.n++;
        if (now - anwaerter.seit >= AB_MS && anwaerter.n >= AB_WERTE) {
          ab = { x: gerichtet(c), nr: nummerVon(c), ignoriert: false, leaveS: planS };
          anwaerter = null;
          text = '';
        }
      } else if (pr.off <= AB_M) anwaerter = null;
      return;
    }

    // Außerhalb der Planung: zurück?
    if (aufPlan) {
      if (!zurueckSeit) zurueckSeit = now;
      if (now - zurueckSeit >= AB_MS) {
        const warLinie = modus === 'linie';
        modus = 'plan'; ab = null; zurueckSeit = 0; planS = pr.s; meldung = ''; text = '';
        if (warLinie) { routeZeigen(state.plan); state.hasLock = false; Karte.route(); }
      }
      return;
    }
    zurueckSeit = 0;
    const c = besterAbschnitt(acc);
    if (c && kurs !== null) {
      const nr = nummerVon(c);
      if (nr !== ab.nr) ab.ignoriert = false;      // andere Linie: die Meldung darf wiederkommen
      ab.nr = nr;
      ab.x = gerichtet(c);
    }
    // Nach "Ich fahre hier": verlässt man auch diese Linie, der neuen folgen
    if (modus === 'linie' && c && kurs !== null) {
      const a = abstand(state.route, fix, state.lastS);
      const fastZuEnde = a.off <= AB_M && state.route.total - a.s < 5000 && FahrtNetz.weiter(state.route.kanten[state.route.kanten.length - 1]).length;
      if (a.off > AB_M) { if (!linieSeit) linieSeit = now; } else linieSeit = 0;
      if (fastZuEnde || (linieSeit && now - linieSeit >= AB_MS)) { linieSeit = 0; linieFolgen(ab.x); }
    }
  }

  // ---------- Streckennummer im Hauptblock ----------
  // Wunsch = was jetzt gälte; gezeigt wird es erst, wenn es eine Weile gleich bleibt
  function wunschText() {
    const r = state.route;
    if (!aktiv() || !gueltig(r)) return '';
    if (state.source !== 'none' && ab) {
      const c = nah.length ? besterAbschnitt(lage && lage.acc) : null;
      if (!c) return lage ? 'im Bereich ' + FahrtNetz.ortBei(lage.lat, lage.lon) : 'ohne Nummer';
      const nr = nummerVon(c);
      const fremd = nah.some(o => o.i !== c.i && o.d <= c.d + GLEICH_NAH_M && FahrtNetz.nummernAuf(o.i).length && !FahrtNetz.nummernAuf(o.i).includes(nr));
      if (fremd) return 'im Bereich ' + FahrtNetz.ortBei(lage.lat, lage.lon);
      letzteNr = nr;
      return FahrtNetz.streckeText(nr);
    }
    const s = state.proj ? state.proj.s : 0;
    let k = 0;
    while (k + 1 < r.ab.length && r.ab[k + 1] <= s) k++;
    const nr = r.nr[k];
    if (state.source !== 'none' && lage && nah.length) {
      const eigene = new Set(r.kanten.map(d => d >> 1));
      const hier = nah.find(c => eigene.has(c.i));
      if (hier && nr >= 0 && nah.some(o => !eigene.has(o.i) && o.d <= hier.d + GLEICH_NAH_M && FahrtNetz.nummernAuf(o.i).length && !FahrtNetz.nummernAuf(o.i).includes(nr))) {
        return 'im Bereich ' + FahrtNetz.ortBei(lage.lat, lage.lon);
      }
    }
    letzteNr = nr;
    return FahrtNetz.streckeText(nr);
  }
  function zeigen() {
    const neuText = wunschText(), jetzt = clock.now();
    if (!text || state.source === 'none' || neuText === text) { text = neuText; wunsch = neuText; }
    else if (neuText !== wunsch) { wunsch = neuText; wunschSeit = jetzt; }
    else if (jetzt - wunschSeit >= WECHSEL_MS) text = neuText;
    const el_ = $('streckeJetzt');
    el_.classList.toggle('hide', !text);
    setText(el_, text);
    banner();
  }

  // ---------- Plakette über der Anzeige ----------
  function banner() {
    const box = $('abweichung');
    if (!box) return;
    const zeigt = !!meldung || (!!ab && !ab.ignoriert);
    box.classList.toggle('hide', !zeigt);
    let t = '';
    if (ab && !ab.ignoriert) t = (modus === 'linie' ? 'Außerhalb der Planung, Anzeige folgt: ' : 'Außerhalb der geplanten Strecke: ') + FahrtNetz.streckeText(ab.nr);
    setText($('abwText'), t);
    setText($('abwMeldung'), meldung);
    $('abwFahren').classList.toggle('hide', !(ab && !ab.ignoriert && modus === 'plan'));
    $('abwNeu').classList.toggle('hide', !(ab && !ab.ignoriert && modus === 'linie'));
    $('abwIgnor').classList.toggle('hide', !(ab && !ab.ignoriert));
    $('abwOk').classList.toggle('hide', !meldung);
    Karte.setZustand(schaetz ? 'geschaetzt' : ab ? 'ab' : '', ab ? FahrtNetz.bereit() ? FahrtNetz.folgen(ab.x, 3, true).map(d => d >> 1) : [] : []);
  }
  const abweichend = () => !!ab;

  // "Ich fahre hier": die Blöcke zeigen ab jetzt die Betriebsstellen der befahrenen Linie
  function fahren() {
    if (!ab) return;
    modus = 'linie';
    linieFolgen(ab.x);
    nochmal();
  }
  function nochmal() {
    if (state.fix && state.source !== 'none') applyFix(state.fix, null, clock.now());
    else render();
  }

  // ---------- "Route neu berechnen": ab hier zum selben Ziel, ohne zu wenden ----------
  function neuBerechnen() {
    if (!ab) return;
    const plan = state.plan, punkte = plan.punkte || [];
    if (punkte.length < 2) return;
    const x = ab.x, start = FahrtNetz.nach(x), ziel = punkte[punkte.length - 1], zi = FahrtNetz.index(ziel);
    // Ist man schon auf einer Schnellfahrstrecke, wird sie jetzt nicht gemieden (sonst "Abfahrt" bei erster Gelegenheit)
    const meiden = plan.meiden && !FahrtNetz.kante(x >> 1)[9];
    const versuch = via => {
      const idx = [start, ...via.map(p => FahrtNetz.index(p)), zi].filter((v, j, a) => v !== null && (!j || v !== a[j - 1]));
      if (idx.length < 2) return { kanten: [], km: 0 };
      const w = FahrtNetz.weg(idx, meiden, x);
      if (!w.kanten) return null;
      // am Zwischenpunkt darf nicht gewendet werden
      for (let i = 1; i < w.kanten.length; i++) {
        if (w.kanten[i] === (w.kanten[i - 1] ^ 1) || FahrtNetz.winkel(FahrtNetz.ende(w.kanten[i - 1]), FahrtNetz.anfang(w.kanten[i])) > 90) return null;
      }
      return { kanten: w.kanten, km: TourNetz.km(FahrtNetz.netz(), w.kanten) };
    };
    let beste = versuch([]);
    const behalten = [], entfernt = [];
    punkte.slice(1, -1).forEach(p => {
      // schon vor der Abzweigung durchfahren: nicht mehr nötig
      if (Route.project(plan, p.lat, p.lon, 0).s <= ab.leaveS) return;
      const v = versuch(behalten.concat(p));
      if (v && (!beste || v.km <= beste.km * 1.25 + 10)) { behalten.push(p); beste = v; } else entfernt.push(p.name);
    });
    if (!beste) { meldung = 'Von hier ohne Wenden kein Weg zum Ziel gefunden. Die Planung bleibt.'; banner(); return; }
    const r = FahrtNetz.ausKanten([x, ...beste.kanten], state.netEigen);
    r.punkte = [FahrtNetz.punkt(FahrtNetz.von(x)), ...behalten, ziel];
    r.meiden = meiden;
    r.via = behalten.map(p => FahrtNetz.idVon(FahrtNetz.index(p)));
    state.plan = r;
    state.sel = { start: r.startId, ziel: r.zielId, via: r.via, punkte: r.punkte, meiden: r.meiden };
    store.set('tf.route', JSON.stringify(state.sel));
    $('routeName').textContent = r.stations[0].name + ' → ' + r.stations[r.stations.length - 1].name + (r.via.length ? '  (+' + r.via.length + ')' : '');
    $('simPos').max = Math.round(r.total);
    modus = 'plan'; ab = null; planS = 0; text = '';
    meldung = 'Route neu berechnet.' + (entfernt.length ? ' Entfernte Zwischenpunkte: ' + entfernt.join(', ') + '.' : '');
    routeZeigen(r);
    Karte.route();
    nochmal();
    banner();
  }
  function ignorieren() { if (ab) { ab.ignoriert = true; banner(); } }

  // ---------- Ohne Signal weiterschätzen ----------
  // Wird bei jeder Prüfung der Signalqualität aufgerufen. true = die Position ist gerade nur geschätzt.
  function signal(q) {
    const tunnel = state.source === 'gps' || (state.source === 'sim' && sim.tunnel);
    if (q !== 'lost' || !tunnel || !aktiv() || !lage || tempo < GESCHAETZT_AB_MS || !state.proj) {
      if (schaetz && q === 'ok') { schaetz = null; banner(); }
      return false;
    }
    if (!schaetz) schaetz = schaetzAnlegen();
    if (!schaetz) return false;
    const dt = Math.min(GESCHAETZT_MAX_S, (clock.now() - state.fix.at) / 1000);
    const brems = GESCHAETZT_MAX_S - GESCHAETZT_VOLL_S, u = Math.max(0, dt - GESCHAETZT_VOLL_S);
    const meter = tempo * (Math.min(dt, GESCHAETZT_VOLL_S) + u - u * u / (2 * brems));
    const s = Math.min(schaetz.grenze, schaetz.s0 + meter);
    const p = Route.pointAt(schaetz.pfad, s);
    schaetz.s = s;
    schaetz.pos = { lat: p.lat, lon: p.lon };
    state.hasLock = false;                 // nach dem Tunnel wird auf der ganzen Route neu gesucht
    Karte.setZustand('geschaetzt', []);
    state.pos = schaetz.pos;
    map.setPosition(schaetz.pos, p.bearing, s);
    Karte.position(schaetz.pos, p.bearing);
    return true;
  }
  // Weg fürs Weiterschätzen: auf der Route bis zur ersten unklaren Verzweigung, sonst der Linie bis dorthin
  function schaetzAnlegen() {
    const r = state.route;
    if (!ab && gueltig(r) && state.proj.off <= AB_M) {
      const s0 = state.proj.s;
      let k = 0;
      while (k + 1 < r.ab.length && r.ab[k + 1] <= s0) k++;
      while (k + 1 < r.kanten.length && !(r.nr[k + 1] !== r.nr[k] && FahrtNetz.weiter(r.kanten[k]).length > 1)) k++;
      return { pfad: r, s0, grenze: k + 1 < r.ab.length ? r.ab[k + 1] : r.total };
    }
    const c = besterAbschnitt(lage.acc);
    if (!c || kurs === null) return null;
    const pfad = FahrtNetz.ausKanten(FahrtNetz.folgen(gerichtet(c), 30, true), state.netEigen);
    return { pfad, s0: Route.project(pfad, lage.lat, lage.lon, 0).s, grenze: pfad.total };
  }

  // ---------- "Tour planen" im Hauptbildschirm ----------
  let korrVorher = '', meidenVorher = null;
  async function planen() {
    if (!FahrtNetz.bereit()) korrVorher = '';
    else {
      korrVorher = JSON.stringify(await Store.loadKorrekturen());
      // die jetzige Planung steht beim Öffnen in der Liste
      const punkte = state.plan && state.plan.punkte;
      if (punkte) {
        // mit derselben Einstellung wie die laufende Route rechnen (sonst zeigte die Liste einen anderen Weg)
        meidenVorher = store.get('tf.sfsMeiden');
        store.set('tf.sfsMeiden', state.plan.meiden ? '1' : '0');
        const basis = FahrtNetz.basis();
        const schluessel = punkte.map(p => { const i = FahrtNetz.index(p), s = i === null ? null : basis.tour_stationen[i]; return s ? s[0] || s[2] + ',' + s[3] : null; }).filter(Boolean);
        store.set('tf.tourPunkte', JSON.stringify(schluessel));
      }
    }
    const rahmen = document.createElement('iframe');
    rahmen.title = 'Tour planen';
    rahmen.id = 'planRahmen';
    rahmen.src = 'tour/index.html?ein=1';
    $('planInhalt').replaceChildren(rahmen);
    $('planDlg').showModal();
  }
  async function planZu() {
    $('planInhalt').replaceChildren();
    if (meidenVorher !== null) { store.set('tf.sfsMeiden', meidenVorher); meidenVorher = null; }
    // Wurden Nummern geändert oder Daten geladen, gilt das auch hier
    const d = await Store.loadTour();
    const neuDaten = (d ? d.erstellt : '') !== (FahrtNetz.bereit() ? FahrtNetz.basis().erstellt : '');
    if (neuDaten || JSON.stringify(await Store.loadKorrekturen()) !== korrVorher) await orteLaden();
    if (typeof updateDataUi === 'function') updateDataUi();
  }
  // Knopf "Diese Route fahren" in "Tour planen"
  function uebernehmen(punkte, meiden) {
    meidenVorher = null;      // die Einstellung aus "Tour planen" gilt ab jetzt
    store.set('tf.sfsMeiden', meiden ? '1' : '0');
    const fertig = async () => {
      if (JSON.stringify(await Store.loadKorrekturen()) !== korrVorher || !FahrtNetz.bereit()) { await netzDatenLaden(); korrVorher = JSON.stringify(await Store.loadKorrekturen()); }
      const fehler = applyRoute({ punkte, meiden });
      $('planDlg').close();
      if (fehler) confirmAsk('Route', 'Diese Route konnte nicht übernommen werden.', 'OK');
    };
    return fertig();
  }

  // Zusätze im Fenster "Route wählen"
  function dialogZeigen() {
    $('sfsFeld').classList.toggle('hide', !FahrtNetz.bereit());
    $('sfsMeiden').checked = store.get('tf.sfsMeiden') !== '0';
  }

  $('abwFahren').onclick = fahren;
  $('abwNeu').onclick = neuBerechnen;
  $('abwIgnor').onclick = ignorieren;
  $('abwOk').onclick = () => { meldung = ''; banner(); };
  $('tourBtn').onclick = () => { $('menuDlg').close(); planen(); };
  $('planBtn').onclick = () => { $('routeDlg').close(); planen(); };
  $('planClose').onclick = () => $('planDlg').close();
  $('planDlg').addEventListener('close', () => { planZu(); });
  $('sfsMeiden').onchange = () => store.set('tf.sfsMeiden', $('sfsMeiden').checked ? '1' : '0');

  return {
    neu, position, zeigen, signal, abweichend, uebernehmen, planen, dialogZeigen, fahren, neuBerechnen, ignorieren,
    // für Prüfungen
    zustand: () => ({ modus, ab: ab && Object.assign({}, ab), text, meldung, schaetz: schaetz && { s: schaetz.s, grenze: schaetz.grenze, pos: schaetz.pos } }),
    GRENZEN: { AB_M, ZURUECK_M, AB_MS, GESCHAETZT_VOLL_S, GESCHAETZT_MAX_S }
  };
})();
