'use strict';
// Oberfläche der Seite "Tour planen": Punkte wählen (Karte oder Suche), Weg rechnen, Abschnitte mit Streckennummern zeigen.
// Die Daten (tour.json) sind persönlich und liegen nur im Speicher des Geräts, gemeinsam mit Tf-Helfer.

const $ = id => document.getElementById(id);
const speicher = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignorieren */ } }
};
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

const seite = { netz: null, suchIndex: [], punkte: [], zeilen: [], aktiv: -1, text: '', meiden: speicher.get('tf.sfsMeiden') !== '0' };
const zahl = k => k.toFixed(1).replace('.', ',') + ' km';
const station = i => seite.netz.daten.tour_stationen[i];
const name = i => station(i)[1];
const kurzName = i => name(i).replace('Hauptbahnhof', 'Hbf');
// Gemerkt wird ein Schlüssel, der auch nach neu geladenen Daten gilt (die Nummern in der Datei ändern sich beim Neubauen)
const schluessel = i => station(i)[0] || station(i)[2] + ',' + station(i)[3];

// ---------- Thema und Schrift (gemeinsam mit Tf-Helfer) ----------
function dunkel() {
  const t = document.documentElement.dataset.theme;
  return t ? t === 'dunkel' : window.matchMedia('(prefers-color-scheme: dark)').matches;
}
function themaSetzen(t) {
  const root = document.documentElement;
  if (t === 'hell' || t === 'dunkel') root.dataset.theme = t; else delete root.dataset.theme;
  $('themeBtn').textContent = dunkel() ? '☀' : '☾';
  karte.neu();
}

const karte = TourKarte.create($('tkarte'), { tipp: tippAufKarte, bewegt: popZu });

$('themeBtn').onclick = () => { const t = dunkel() ? 'hell' : 'dunkel'; speicher.set('tf.theme', t); themaSetzen(t); };
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => themaSetzen(speicher.get('tf.theme')));
const schrift = speicher.get('tf.fs');
if (schrift) document.documentElement.dataset.fs = schrift;
themaSetzen(speicher.get('tf.theme'));
// "Zurück zu Tf-Helfer" nur, wenn die Seite von dort geöffnet wurde (als eigene App "Tf-Tour" gibt es kein Zurück dorthin)
if (new URLSearchParams(location.search).get('von') === 'helfer') $('zurueck').classList.remove('hide');

// ---------- Namen der Strecken ----------
const streckeName = i => { const s = seite.netz.daten.tour_strecken[i]; return s[1] + ' (' + s[0] + ')'; };
const nebenName = i => { const s = seite.netz.daten.tour_strecken[i]; return s[1] + ' (' + s[0] + (s[3] ? ', ' + s[3] : '') + ')'; };
const zeilenKopf = nr => (nr === TourNetz.OHNE_REGION ? 'keine Nummer (Region nicht geladen)' : nr < 0 ? 'keine Nummer' : 'Strecke ' + streckeName(nr));

// Nächster großer Bahnhof, damit gleichnamige Orte unterscheidbar sind
function gegend(i) {
  const a = station(i);
  let best = null, d = Infinity;
  for (const j of seite.grosse) {
    const b = station(j);
    const q = (a[2] - b[2]) ** 2 + ((a[3] - b[3]) * 0.63) ** 2;
    if (q < d) { d = q; best = j; }
  }
  if (best === null || best === i) return '';
  return 'bei ' + kurzName(best) + ' (' + Math.round(Math.sqrt(d) * 111.2) + ' km)';
}
function meta(i) {
  const nummern = [...seite.nummernJe[i]].map(x => seite.netz.daten.tour_strecken[x][1])
    .filter((v, j, a) => a.indexOf(v) === j).sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
  return [nummern.length ? 'Strecke ' + nummern.join(', ') : '', station(i)[0], gegend(i)].filter(Boolean).join(' · ');
}

// ---------- Punkte der Tour ----------
const rolle = (j, n) => (j === 0 ? 'Start' : j === n - 1 ? 'Ziel' : 'Via ' + j);
const kurzRolle = (j, n) => (j === 0 ? 'S' : j === n - 1 ? 'Z' : String(j));

function punkteSpeichern() { speicher.set('tf.tourPunkte', JSON.stringify(seite.punkte.map(schluessel))); }

function punkteAendern(neu, zeigen) {
  seite.punkte = neu.filter((p, j) => j === 0 || p !== neu[j - 1]);    // zweimal derselbe Punkt hintereinander ergibt keinen Weg
  punkteSpeichern();
  punkteZeichnen();
  rechnen();
  if (zeigen !== undefined) karte.zeigeStation(zeigen);
}

function punkteZeichnen() {
  const liste = $('tpunkte');
  liste.replaceChildren();
  const n = seite.punkte.length;
  seite.punkte.forEach((p, j) => {
    const li = el('li', 'tppunkt');
    const griff = el('button', 'tpzieh', '≡');
    griff.type = 'button';
    griff.setAttribute('aria-label', 'Reihenfolge ändern: ' + name(p) + ' (ziehen)');
    ziehbar(griff, li);
    const mitte = el('button', 'tpwahl');
    mitte.type = 'button';
    mitte.append(el('span', 'lab', rolle(j, n)), el('span', 'tpname', kurzName(p)));
    mitte.onclick = () => karte.zeigeStation(p);
    const weg = el('button', 'tpweg', '✕');
    weg.type = 'button';
    weg.setAttribute('aria-label', name(p) + ' entfernen');
    weg.onclick = () => punkteAendern(seite.punkte.filter((_, k) => k !== j));
    li.append(griff, mitte, weg);
    liste.append(li);
  });
  $('tanleitung').classList.toggle('hide', n >= 2);
  $('tumkehren').disabled = n < 2;
  $('tspeichern').disabled = n < 2;
  $('trueck').disabled = n < 2;
  $('tleeren').disabled = n === 0;
}

// Ziehen am Griff "≡": die Zeile wandert mit dem Finger, beim Loslassen gilt die neue Reihenfolge
function ziehbar(griff, li) {
  griff.addEventListener('pointerdown', e => {
    e.preventDefault();
    const liste = $('tpunkte');
    const zeilen = [...liste.children];
    const von = zeilen.indexOf(li);
    const mitten = zeilen.map(z => { const r = z.getBoundingClientRect(); return r.top + r.height / 2; });
    const hoehe = li.getBoundingClientRect().height + 5;
    let nach = von;
    try { griff.setPointerCapture(e.pointerId); } catch (err) { /* weiter */ }
    li.classList.add('zieht');
    const beweg = ev => {
      const dy = ev.clientY - e.clientY;
      li.style.transform = 'translateY(' + dy + 'px)';
      const hier = mitten[von] + dy;
      nach = mitten.reduce((best, m, k) => (Math.abs(m - hier) < Math.abs(mitten[best] - hier) ? k : best), von);
      zeilen.forEach((z, k) => {
        if (z === li) return;
        const s = von < nach && k > von && k <= nach ? -hoehe : nach < von && k >= nach && k < von ? hoehe : 0;
        z.style.transform = s ? 'translateY(' + s + 'px)' : '';
      });
    };
    const ende = ev => {
      griff.removeEventListener('pointermove', beweg);
      griff.removeEventListener('pointerup', ende);
      griff.removeEventListener('pointercancel', ende);
      const neu = seite.punkte.slice();
      if (ev.type === 'pointerup' && nach !== von) neu.splice(nach, 0, neu.splice(von, 1)[0]);
      punkteAendern(neu);
    };
    griff.addEventListener('pointermove', beweg);
    griff.addEventListener('pointerup', ende);
    griff.addEventListener('pointercancel', ende);
  });
}

$('tumkehren').onclick = () => punkteAendern(seite.punkte.slice().reverse());
$('trueck').onclick = () => punkteAendern(seite.punkte.slice().reverse());
function meidenSetzen(an) {
  seite.meiden = !!an;
  $('tsfs').checked = seite.meiden;
  speicher.set('tf.sfsMeiden', seite.meiden ? '1' : '0');
}
$('tsfs').onchange = () => { meidenSetzen($('tsfs').checked); rechnen(); if (seite.zeilen.length) karte.zeigeKanten(seite.kanten); };
$('tleeren').onclick = () => { popZu(); punkteAendern([]); karte.deutschland(); };

// ---------- Weg rechnen ----------
function rechnen() {
  seite.zeilen = [];
  seite.aktiv = -1;
  seite.text = '';
  $('tfehler').textContent = '';
  const box = $('tergebnis');
  box.replaceChildren();
  $('tkopieren').disabled = true;
  $('tkopieren').textContent = 'Kopieren';
  const marken = seite.punkte.map((p, j) => ({ station: p, kurz: kurzRolle(j, seite.punkte.length) }));
  if (seite.punkte.length < 2) {
    karte.setzeRoute(null, marken);
    griffText(seite.punkte.length ? 'Route: ' + kurzName(seite.punkte[0]) + ' …' : 'Route');
    return;
  }
  const g = seite.netz;
  const t0 = performance.now();
  const suchNetz = Object.assign({}, g, { meiden: seite.meiden });
  const w = TourNetz.weg(suchNetz, seite.punkte);
  if (!w.kanten) {
    $('tfehler').textContent = 'Kein Weg zwischen ' + name(w.fehlt[0]) + ' und ' + name(w.fehlt[1]) + ' in den Daten.';
    karte.setzeRoute(null, marken);
    griffText('Kein Weg');
    return;
  }
  // Vorschläge für Lücken auf diesem Weg (nur Anzeige, nichts wird übernommen)
  const vorschlaege = TourKorrektur.vorschlaege(seite.stand, w.kanten);
  const anzeige = TourKorrektur.mitVorschlaegen(seite.stand, vorschlaege);
  seite.vorschlaege = vorschlaege;
  const zeilen = TourNetz.zeilen(anzeige, w.kanten);
  const andere = TourNetz.andereWege(suchNetz, seite.punkte, w.kanten);
  seite.rechenzeit = performance.now() - t0;
  seite.zeilen = zeilen;
  seite.kanten = w.kanten;
  const gesamt = TourNetz.laenge(g, w.kanten);
  const liste = el('ol', 'tourlist');
  const auchText = a => 'auch: ' + nebenName(a.nr) + (a.ganz ? '' : ': ' + name(a.von) + ' → ' + name(a.nach) + ' (' + zahl(a.km) + ')');
  const kopfText = r => zeilenKopf(r.nr) + (r.art === 'vorschlag' ? ', Vorschlag' : '');
  zeilen.forEach((r, zi) => {
    const li = el('li', [r.nr < 0 ? 'ohne' : '', r.art].filter(Boolean).join(' '));
    const b = el('button', 'tpabschnitt');
    b.type = 'button';
    b.setAttribute('aria-pressed', 'false');
    b.append(el('b', 'tournr', kopfText(r)), el('span', 'tourkm', zahl(r.km)), el('span', 'tourab', name(r.von) + ' → ' + name(r.nach)));
    if (r.art === 'manuell') {
      const notizen = [...new Set(r.kanten.map(d => (seite.stand.manuell.get(d >> 1) || {}).notiz).filter(Boolean))];
      b.append(el('span', 'tourmarke', '✎ manuell' + (notizen.length ? ' · ' + notizen.join(' · ') : '')));
    }
    r.auch.forEach(a => b.append(el('span', 'tourauch', auchText(a))));
    // Ohne Nummer, Vorschlag oder Handeintrag: Antippen öffnet auch den Handeintrag
    const bearbeitbar = r.nr < 0 || r.art !== '';
    b.onclick = () => { abschnittWaehlen(zi, true); if (bearbeitbar) Bearbeiten.ausZeile(zi); };
    const zeile = el('div', 'tpzeile');
    const stift = el('button', 'tpaendern', '✎');
    stift.type = 'button';
    stift.setAttribute('aria-label', 'Nummer dieses Abschnitts ändern');
    stift.onclick = () => { abschnittWaehlen(zi, true); Bearbeiten.ausZeile(zi); };
    zeile.append(b, stift);
    li.append(zeile);
    if (r.art === 'vorschlag') {
      const knoepfe = el('div', 'vorknoepfe');
      const ja = el('button', 'primary vorja', '✓ Übernehmen'), nein = el('button', 'vornein', '✕ Ablehnen');
      ja.type = nein.type = 'button';
      ja.onclick = () => Bearbeiten.vorschlag(zi, true);
      nein.onclick = () => Bearbeiten.vorschlag(zi, false);
      knoepfe.append(ja, nein);
      li.append(knoepfe);
    }
    liste.append(li);
  });
  // Zum Kopieren: Handeinträge sehen aus wie andere Nummern, nur Vorschläge sind gekennzeichnet
  const nurVorschlag = Object.assign({}, anzeige, { art: d => (anzeige.art && anzeige.art(d) === 'vorschlag' ? 'vorschlag' : '') });
  const text = [];
  TourNetz.zeilen(nurVorschlag, w.kanten).forEach(r => {
    text.push(kopfText(r) + ': ' + name(r.von) + ' → ' + name(r.nach) + ' (' + zahl(r.km) + ')');
    r.auch.forEach(a => text.push('    ' + auchText(a)));
  });
  box.append(el('p', 'toursum', 'Gesamt: ' + zahl(gesamt)), liste);
  if (andere) box.append(el('p', 'verweis', 'Kürzester Weg. Via setzen für andere Wege.'));
  seite.text = 'Tour: ' + seite.punkte.map(name).join(' – ') + '\n' + text.join('\n') + '\nGesamt: ' + zahl(gesamt) +
    '\nHilfe zum Finden der Streckennummern, ohne Gewähr — nicht zum Fahren.';
  $('tkopieren').disabled = false;
  karte.setzeRoute({
    zeilen: zeilen.map(r => ({ kanten: r.kanten, nr: r.nr, art: r.art,
      schild: r.nr >= 0 ? (r.art === 'manuell' ? '✎ ' : r.art === 'vorschlag' ? 'Vorschlag ' : '') + streckeName(r.nr) : r.km >= 3 ? 'keine Nummer' : '' })),
    punkte: marken
  });
  griffText(zahl(gesamt) + ' · ' + zeilen.length + (zeilen.length === 1 ? ' Abschnitt' : ' Abschnitte'));
}

function abschnittWaehlen(zi, vonListe) {
  seite.aktiv = zi;
  const knoepfe = [...document.querySelectorAll('.tpabschnitt')];
  knoepfe.forEach((b, k) => b.setAttribute('aria-pressed', String(k === zi)));
  karte.waehle(zi);
  if (vonListe) {
    if (hochkantSchmal()) panelOffen(false);        // auf dem Telefon: Karte freigeben, damit man den Abschnitt sieht
    requestAnimationFrame(() => requestAnimationFrame(() => karte.zeigeKanten(seite.zeilen[zi].kanten)));
  } else {
    panelOffen(true);
    if (knoepfe[zi]) knoepfe[zi].scrollIntoView({ block: 'nearest' });
  }
}

$('tkopieren').onclick = async () => {
  let ok = false;
  try { await navigator.clipboard.writeText(seite.text); ok = true; } catch (e) {
    const t = el('textarea');
    t.value = seite.text;
    document.body.append(t);
    t.select();
    try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
    t.remove();
  }
  $('tkopieren').textContent = ok ? 'Kopiert ✓' : 'Kopieren nicht möglich';
};

// ---------- Antippen auf der Karte ----------
function popZu() { $('tpop').classList.add('hide'); }
$('tpopZu').onclick = popZu;

function tippAufKarte(t) {
  if (!seite.netz) return;
  $('tvorschlaege').classList.add('hide');
  // Linie ohne Nummer, Vorschlag oder Handeintrag (auf der Tour oder im Netz): Handeintrag öffnen
  if (t.station === null && Bearbeiten.ausKarte(t)) { popZu(); return; }
  // Ein Tipp auf die Linie der Tour (nicht auf eine Betriebsstelle in Fingerweite) wählt den Abschnitt
  if (t.station === null) {
    popZu();
    if (t.zeile >= 0) abschnittWaehlen(t.zeile, false);
    return;
  }
  popAuf(t.station, t.x, t.y, t.zeile, t);
}

function popAuf(i, x, y, zeile, tipp) {
  const pop = $('tpop');
  $('tpopName').textContent = name(i);
  $('tpopMeta').textContent = meta(i);
  const box = $('tpopKnoepfe');
  box.replaceChildren();
  const p = seite.punkte, n = p.length;
  const knopf = (text, fn, haupt) => {
    const b = el('button', haupt ? 'primary' : '', text);
    b.type = 'button';
    b.onclick = () => { popZu(); fn(); };
    box.append(b);
  };
  const drin = p.indexOf(i);
  if (drin >= 0) knopf('Entfernen (' + rolle(drin, n) + ')', () => punkteAendern(p.filter((_, k) => k !== drin)), true);
  if (n === 0) knopf('Als Start', () => punkteAendern([i]), true);
  else if (n === 1 && drin < 0) {
    knopf('Als Ziel', () => punkteAendern([p[0], i]), true);
    knopf('Als Start', () => punkteAendern([i, p[0]]));
  } else if (drin < 0) {
    knopf('Als Via', () => punkteAendern(p.slice(0, -1).concat(i, p[n - 1])), true);
    knopf('Neues Ziel', () => punkteAendern(p.concat(i)));
    knopf('Neuer Start', () => punkteAendern([i].concat(p)));
  }
  if (zeile >= 0) knopf('Abschnitt zeigen', () => abschnittWaehlen(zeile, false));
  if (tipp && Bearbeiten.passt(tipp)) knopf('Strecke eintragen', () => Bearbeiten.ausKarte(tipp));
  pop.classList.remove('hide');
  // neben den Finger, aber ganz im Bild
  const w = pop.parentElement.clientWidth, h = pop.parentElement.clientHeight;
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(w - pw - 8, x - pw / 2)) + 'px';
  pop.style.top = Math.max(8, y + 24 + ph < h ? y + 24 : Math.min(h - ph - 8, y - ph - 24)) + 'px';
}

// ---------- Suche ----------
const TREFFER_MAX = 30;
function vorschlaege() {
  const q = $('tsuche').value.trim();
  const box = $('tvorschlaege');
  box.replaceChildren();
  if (!q) { box.classList.add('hide'); return; }
  // Innerhalb der Treffer kommen große Betriebsstellen zuerst, wenn ihr Name mit der Eingabe beginnt
  const alle = Suche.search(seite.suchIndex, q);
  const qn = Suche.norm(q);
  // Ganz vorn: genau getroffene Ril 100 (z. B. "LH")
  const vorn = alle.filter(e => e.r === qn || e.n.startsWith(qn) || (e.a && e.a.startsWith(qn)));
  const genau = e => (e.r === qn ? 2 : e.n === qn || e.a === qn ? 1 : 0);
  vorn.sort((a, b) => genau(b) - genau(a) || b.rang - a.rang);
  const gesehen = new Set(vorn);
  const treffer = vorn.concat(alle.filter(e => !gesehen.has(e)));
  treffer.slice(0, TREFFER_MAX).forEach(e => {
    const i = Number(e.ril);
    const b = el('button', 'tptreffer');
    b.type = 'button';
    b.setAttribute('role', 'option');
    b.append(el('span', 'bsname', name(i)), el('span', 'bsmeta', meta(i)));
    b.onclick = () => waehleAusSuche(i);
    box.append(b);
  });
  if (!treffer.length) box.append(el('p', 'mut keine', 'Keine Betriebsstelle gefunden'));
  else if (treffer.length > TREFFER_MAX) box.append(el('p', 'mut keine', (treffer.length - TREFFER_MAX) + ' weitere: bitte genauer tippen'));
  box.classList.remove('hide');
  box.scrollTop = 0;
}
function waehleAusSuche(i) {
  $('tsuche').value = '';
  $('tvorschlaege').classList.add('hide');
  $('tsuche').blur();
  popZu();
  punkteAendern(seite.punkte.concat(i), i);
}
$('tsuche').addEventListener('input', vorschlaege);
$('tsuche').addEventListener('focus', () => { panelOffen(true); vorschlaege(); });
$('tsuche').addEventListener('keydown', e => {
  if (e.key === 'Escape') { $('tsuche').value = ''; vorschlaege(); }
  if (e.key === 'Enter') { e.preventDefault(); $('tsuche').blur(); }   // Tastatur schließen, Liste bleibt
});

// ---------- Fensterknöpfe ----------
$('zplus').onclick = () => { popZu(); karte.zoom(1.7); };
$('zminus').onclick = () => { popZu(); karte.zoom(1 / 1.7); };
$('zde').onclick = () => { popZu(); if (seite.zeilen.length) karte.zeigeKanten(seite.kanten); else karte.deutschland(); };

const hochkantSchmal = () => window.matchMedia('(orientation: portrait) and (max-width: 600px)').matches;
function panelOffen(offen) {
  $('panel').classList.toggle('zu', !offen);
  $('panelGriff').setAttribute('aria-expanded', String(offen));
}
function griffText(t) { $('griffText').textContent = t; }
$('panelGriff').onclick = () => panelOffen($('panel').classList.contains('zu'));

// ---------- Daten ----------
// Handeinträge auf die Grunddaten legen (nach dem Laden und nach jeder Änderung)
function standAnlegen() {
  seite.stand = TourKorrektur.anwenden(seite.basis, seite.korr);
  seite.netz = seite.stand.netz;
  seite.luecken = null;
  const daten = seite.stand.daten;
  seite.nummernJe = daten.tour_stationen.map(() => new Set());
  daten.tour_kanten.forEach(k => k[3].forEach(x => { seite.nummernJe[k[0]].add(x); seite.nummernJe[k[1]].add(x); }));
}

function datenUebernehmen(daten) {
  seite.basis = daten;
  standAnlegen();
  seite.grosse = daten.tour_stationen.map((s, i) => (s[5] === 3 ? i : -1)).filter(i => i >= 0);
  seite.suchIndex = Suche.index(daten.tour_stationen.map((s, i) => {
    const kurz = s[1].replace('Hauptbahnhof', 'Hbf');
    return { ril: String(i), rilText: s[0], name: s[1], alt: kurz === s[1] ? '' : kurz, rang: s[5] };
  }));
  $('tleer').classList.add('hide');
  $('tkoerper').classList.remove('hide');
  const stand = new Date(daten.erstellt);
  $('tstatus').textContent = 'Streckennummern: ' + daten.regionen.join(', ') + (isNaN(stand) ? '' : ' · Stand ' + stand.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }));
  karte.setzeDaten(daten);
  const kenntSfs = daten.tour_kanten.length > 0 && daten.tour_kanten[0].length > 9;
  $('tsfs').disabled = !kenntSfs;
  $('tsfs').checked = seite.meiden;
  $('tsfsHinweis').classList.toggle('hide', kenntSfs);
  karte.setzeAenderungen(seite.stand.daten, seite.stand.manuell.keys());
  Bearbeiten.nachDaten();
  let alt = [];
  try { alt = JSON.parse(speicher.get('tf.tourPunkte')) || []; } catch (e) { alt = []; }
  const nach = new Map(daten.tour_stationen.map((_, i) => [schluessel(i), i]));
  seite.punkte = alt.map(k => nach.get(k)).filter(i => i !== undefined);
  punkteZeichnen();
  rechnen();
  if (seite.zeilen.length) requestAnimationFrame(() => karte.zeigeKanten(seite.kanten));
}

function ohneDaten(grund) {
  $('tstatus').textContent = grund || '';
  $('tleer').classList.remove('hide');
  $('tkoerper').classList.add('hide');
}
$('tladen').onclick = () => $('tdatei').click();
$('tdatei').onchange = async e => {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!f) return;
  let r;
  try { r = parseDatei(await f.text()); } catch (err) { ohneDaten('Die Datei konnte nicht gelesen werden.'); return; }
  if (!r.ok) { ohneDaten(r.fehler); return; }
  if (!r.tour) { ohneDaten('Diese Datei enthält keine Daten für „Tour planen“. Andere Dateien bitte in Tf-Helfer unter „Sichern / Laden“ laden.'); return; }
  if (!r.nurTour) { ohneDaten('Das ist eine Sicherung: bitte in Tf-Helfer unter „Sichern / Laden“ laden, damit alle Daten übernommen werden.'); return; }
  if (!(await Store.saveTour(r.tour))) { ohneDaten('Die Daten konnten nicht gespeichert werden.'); return; }
  geladenStand = null;
  await datenLesen();
};

let geladenStand = null;
async function datenLesen() {
  const daten = await Store.loadTour();
  if (!daten) { ohneDaten(''); return; }
  if (!istTourDaten(daten)) { ohneDaten('Die gespeicherten Daten sind alt (ohne Karte). Bitte die neue tour.json laden.'); return; }
  const korr = (await Store.loadKorrekturen()) || TourKorrektur.leer();
  const korrText = JSON.stringify(korr);
  if (geladenStand === daten.erstellt) {
    if (korrText !== JSON.stringify(seite.korr)) { seite.korr = korr; Bearbeiten.neuAnwenden(); }
    return;
  }
  geladenStand = daten.erstellt;
  seite.korr = korr;
  datenUebernehmen(daten);
}
// Wurde inzwischen in Tf-Helfer neu geladen, gilt das beim Zurückkehren auch hier
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') datenLesen(); });

// Start erst, wenn auch tour-bearbeiten.js geladen ist
document.addEventListener('DOMContentLoaded', async () => {
  const hg = fetch('../hintergrund.json').then(r => (r.ok ? r.json() : null)).catch(() => null);
  await datenLesen();
  const d = await hg;
  if (d && d.format_version === 1) karte.setzeHintergrund(d);
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) { /* ignorieren */ }
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('../sw.js').catch(() => { /* ohne Offline-Cache weiterarbeiten */ }); });
}

// ---------- Im Hauptbildschirm geöffnet (?ein=1): die Tour lässt sich direkt fahren ----------
if (/[?&]ein=1\b/.test(location.search) && window.parent !== window) {
  document.body.classList.add('eingebettet');
  const b = document.createElement('button');
  b.type = 'button';
  b.id = 'tfahren';
  b.className = 'primary';
  b.textContent = 'Diese Route fahren';
  b.onclick = () => {
    if (seite.punkte.length < 2) { $('tfehler').textContent = 'Bitte mindestens Start und Ziel wählen.'; return; }
    window.parent.Fahrt.uebernehmen(seite.punkte.map(i => TourKorrektur.stelle(seite.basis, i)), seite.meiden);
  };
  $('tkoerper').prepend(b);
}

window.tfTourSeite = { seite, karte, punkteAendern, abschnittWaehlen, popAuf, panelOffen };
