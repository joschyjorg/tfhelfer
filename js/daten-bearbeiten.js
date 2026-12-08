'use strict';
// Oberfläche zum Ändern der Daten aus dem Streckenbuch: Eingabefenster, Zs-2-Liste, Fenster "Korrekturen".
// Wird nach app.js und details.js geladen. Gespeichert werden nur die Korrekturen, nie personal.json.

// ---------- Speichern und neu anzeigen ----------
let detailRil = null;     // im Fenster "Details" gezeigte Betriebsstelle
let zsRil = null;         // im Zs-2-Fenster gezeigte Betriebsstelle

async function korrGeaendert() {
  datenNeuAufbauen();
  await Store.saveDatenKorr(state.korr);
  try { await Store.markDirty(); } catch (e) { /* nur die Erinnerung */ }
  if (state.route) render();
  if ($('detailDlg').open && detailRil) openDetails(detailRil, true);
  if ($('zsDlg').open && zsRil) zsFensterFuellen();
  if ($('korrDlg').open) korrFensterFuellen();
  if (typeof datenInit === 'function') await datenInit();
}

const korrStation = ril => {
  const { net, p } = stationData(ril);
  return net ? personalName(net, p) : ril;
};

// ---------- Eingabefenster ----------
const FORMULARE = {
  zs2: [
    { n: 'b', l: 'Buchstabe', max: 3, pflicht: true },
    { n: 'r', l: 'Richtung', pflicht: true },
    { n: 'notiz', l: 'Bemerkung' }
  ],
  phone: [
    { n: 'bezeichnung', l: 'Bezeichnung' },
    { n: 'kurzwahl', l: 'Kurzwahl', art: 'tel' },
    { n: 'langwahl', l: 'Langwahl', art: 'tel' },
    { n: 'nummer', l: 'Nummer', art: 'tel' },
    { n: 'zustaendigkeit', l: 'Zuständigkeit' },
    { n: 'haupt', l: 'Hauptnummer ★', art: 'haken' }
  ],
  angabe: [
    { n: 'kategorie', l: 'Kategorie', art: 'wahl' },
    { n: 'titel', l: 'Titel' },
    { n: 'text', l: 'Text', art: 'lang' },
    { n: 'tabelle', l: 'Tabelle (Zeile: Gleis; ‰; steigt oder fällt)', art: 'tabelle' }
  ],
  strecke: [{ n: 'nummer', l: 'Streckennummer', pflicht: true }, { n: 'regionen', l: 'Region(en), mit Komma getrennt', art: 'liste' }],
  verweis: [{ n: 'nummer', l: 'Verweis auf Strecke', pflicht: true }, { n: 'auch', l: 'nur „siehe auch“', art: 'haken' }],
  typ: [{ n: 'value', l: 'Typ (Bf, Hp, Üst, Abzw, Anst, Dkst)', pflicht: true }]
};
const tabZuText = tab => (tab || []).map(r => (r.gleisangabe == null ? (r.text || '') : [r.gleisangabe, String(r.promille).replace('.', ','), r.richtung || ''].join('; '))).join('\n');
const textZuTab = text => String(text).split('\n').map(l => l.trim()).filter(Boolean).map(l => {
  const m = /^(.*?);\s*(\d+(?:[.,]\d+)?)\s*;\s*(.*)$/.exec(l);
  return m ? { gleisangabe: m[1].trim(), promille: Number(m[2].replace(',', '.')), richtung: m[3].trim() } : { text: l };
});

// satz = null: neuer Eintrag
function eintragBearbeiten(ril, feld, satz) {
  const dlg = $('editDlg'), body = $('editBody');
  $('editTitle').textContent = DatenKorrektur.NAMEN[feld] + (satz ? ' ändern' : ' hinzufügen');
  body.replaceChildren(el('p', 'mut', korrStation(ril)));
  $('editMsg').textContent = '';
  const eingaben = FORMULARE[feld].map(f => {
    const zeile = el('label', f.art === 'haken' ? 'efeld haken' : 'efeld');
    zeile.append(el('span', 'lab', f.l));
    let ein;
    if (f.art === 'lang' || f.art === 'tabelle') { ein = el('textarea'); ein.rows = f.art === 'lang' ? 6 : 4; }
    else if (f.art === 'wahl') {
      ein = el('select');
      KATEGORIEN.forEach(([k, l]) => { const o = el('option', '', l); o.value = k; ein.append(o); });
    } else {
      ein = el('input');
      ein.type = f.art === 'haken' ? 'checkbox' : 'text';
      if (f.art === 'tel') ein.inputMode = 'tel';
      if (f.max) ein.maxLength = f.max;
      ein.autocomplete = 'off';
    }
    ein.name = f.n;
    const v = satz ? satz[f.n] : (f.n === 'kategorie' ? 'sonstiges' : undefined);
    if (f.art === 'haken') ein.checked = !!v;
    else if (f.art === 'tabelle') ein.value = tabZuText(v);
    else if (f.art === 'liste') ein.value = (v || []).join(', ');
    else if (f.art === 'wahl') ein.value = KATEGORIEN.some(k => k[0] === v) ? v : 'sonstiges';
    else ein.value = v == null ? '' : v;
    zeile.append(ein);
    body.append(zeile);
    return { f, ein, vorher: f.art === 'haken' ? ein.checked : ein.value };
  });
  $('editSave').onclick = async () => {
    const neu = {};
    let fehlt = '';
    eingaben.forEach(({ f, ein, vorher }) => {
      if (satz && (f.art === 'haken' ? ein.checked : ein.value) === vorher) return;   // unverändert: Original behalten
      if (f.art === 'haken') neu[f.n] = ein.checked;
      else if (f.art === 'tabelle') { const tab = textZuTab(ein.value); if (tab.length || satz) neu[f.n] = tab; }
      else if (f.art === 'liste') neu[f.n] = ein.value.split(',').map(x => x.trim()).filter(Boolean);
      else neu[f.n] = f.art === 'lang' ? ein.value.replace(/\s+$/, '') : ein.value.trim();
      if (f.n === 'b') neu.b = neu.b.toUpperCase();
    });
    const voll = Object.assign({}, satz || {}, neu);
    FORMULARE[feld].forEach(f => { if (f.pflicht && !String(voll[f.n] || '').trim()) fehlt = fehlt || f.l; });
    if (feld === 'phone' && !(voll.kurzwahl || voll.langwahl || voll.nummer)) fehlt = 'Kurzwahl, Langwahl oder Nummer';
    if (feld === 'angabe' && !(String(voll.titel || '').trim() || String(voll.text || '').trim())) fehlt = 'Titel oder Text';
    if (fehlt) { $('editMsg').textContent = 'Bitte ausfüllen: ' + fehlt; return; }
    if (satz && !Object.keys(neu).length) { dlg.close(); return; }
    if (satz) {
      const alt = satz._korr && state.korr.eintraege.find(e => e.id === satz._korr.id);
      DatenKorrektur.aendern(state.korr, ril, feld, satz, Object.assign({}, alt ? alt.neu : {}, neu));
    } else DatenKorrektur.hinzufuegen(state.korr, ril, feld, neu);
    dlg.close();
    await korrGeaendert();
  };
  dlg.showModal();
  body.scrollTop = 0;
}

async function eintragAusblenden(ril, feld, satz) {
  const ok = await confirmAsk('Eintrag ausblenden', '„' + DatenKorrektur.kurz(feld, satz) + '“ wird nicht mehr angezeigt. Er bleibt gespeichert und lässt sich zurückholen.', 'Ausblenden');
  if (!ok) return;
  DatenKorrektur.ausblenden(state.korr, ril, feld, satz);
  await korrGeaendert();
}

// Knöpfe an einem Eintrag: Marke, ✎, 🗑, "Original wiederherstellen"
function eintragKnoepfe(ril, feld, satz) {
  const box = el('div', 'eknopf');
  const knopf = (text, titel, f, cls) => {
    const b = el('button', cls || 'ek', text);
    b.type = 'button';
    b.title = titel;
    b.setAttribute('aria-label', titel);
    b.onclick = f;
    box.append(b);
  };
  if (satz._korr) {
    box.append(el('span', 'emarke', satz._korr.art === 'neu' ? '✎ von Hand' : '✎ geändert'));
    if (satz._korr.art === 'geaendert') {
      knopf('Original wiederherstellen', 'Original wiederherstellen', async () => { DatenKorrektur.entfernen(state.korr, satz._korr.id); await korrGeaendert(); }, 'ek eorig');
    }
  }
  knopf('✎', DatenKorrektur.NAMEN[feld] + ' ändern', () => eintragBearbeiten(ril, feld, satz));
  knopf('🗑', DatenKorrektur.NAMEN[feld] + ' ausblenden', () => eintragAusblenden(ril, feld, satz));
  return box;
}
function plusKnopf(ril, feld, text) {
  const b = el('button', 'eplus', '+ ' + (text || DatenKorrektur.NAMEN[feld]));
  b.type = 'button';
  b.onclick = () => eintragBearbeiten(ril, feld, null);
  return b;
}
// Ausgeblendete Einträge einer Betriebsstelle (feld: nur dieses Feld)
function ausgeblendetBlock(ril, feld) {
  const p = state.personal.stations && state.personal.stations[ril];
  const liste = ((p && p.ausgeblendet) || []).filter(x => !feld || x.feld === feld);
  if (!liste.length) return null;
  const d = el('details', 'quelle');
  d.append(el('summary', '', 'Ausgeblendet (' + liste.length + ')'));
  liste.forEach(x => {
    const r = el('div', 'dval');
    r.append(el('span', 'etext', DatenKorrektur.NAMEN[x.feld] + ': ' + DatenKorrektur.kurz(x.feld, x.satz)));
    const b = el('button', 'ek eorig', 'Wiederherstellen');
    b.type = 'button';
    b.onclick = async () => { DatenKorrektur.einblenden(state.korr, x.id); await korrGeaendert(); };
    r.append(b);
    d.append(r);
  });
  return d;
}

// Zeile eines Zs-2-Eintrags (Zs-2-Fenster und Details)
function zsZeile(ril, x) {
  const d = el('div', 'dval zsz');
  const text = el('span', 'etext');
  text.append(el('span', 'chip', x.b), ' ' + x.r);
  if (x.notiz) text.append(el('span', 'zsnotiz', x.notiz));
  d.append(text, eintragKnoepfe(ril, 'zs2', x));
  return d;
}

// ---------- Fenster "Zs 2" (schnelles Ändern aus der Hauptanzeige) ----------
function zsFensterFuellen() {
  const body = $('zsBody');
  const p = state.personal.stations && state.personal.stations[zsRil];
  body.replaceChildren();
  const liste = (p && p.zsPaare) || [];
  if (!liste.length) body.append(el('p', 'mut', 'Keine Einträge.'));
  liste.forEach(x => body.append(zsZeile(zsRil, x)));
  body.append(plusKnopf(zsRil, 'zs2', 'Zs 2'));
  if (p && p.zsUnlesbar) body.append(el('p', 'verweis', 'Eine Tabelle aus dem Streckenbuch ist nicht lesbar. Der Text steht in Details unter „Quelltext“.'));
  const aus = ausgeblendetBlock(zsRil, 'zs2');
  if (aus) body.append(aus);
}
function zsFenster(ril) {
  zsRil = ril;
  $('zsTitle').textContent = 'Zs 2 · ' + korrStation(ril);
  zsFensterFuellen();
  $('zsDlg').showModal();
  $('zsBody').scrollTop = 0;
}

// ---------- Fenster "Korrekturen" ----------
function korrFensterFuellen() {
  const body = $('korrBody');
  body.replaceChildren();
  const alle = state.korr.eintraege.slice().sort((a, b) => String(b.geaendert).localeCompare(String(a.geaendert)));
  if (!alle.length) body.append(el('p', 'mut', 'Keine Korrekturen. Alle Daten sind wie importiert.'));
  alle.forEach(e => {
    const box = el('div', 'abox kzeile');
    box.append(el('b', 'atitle', korrStation(e.ril) + ' · ' + DatenKorrektur.NAMEN[e.feld]));
    const was = e.art === 'neu' ? '—' : DatenKorrektur.kurz(e.feld, e.original);
    const jetzt = e.art === 'geloescht' ? 'ausgeblendet' : DatenKorrektur.kurz(e.feld, Object.assign({}, e.original, e.neu)) + (e.aus ? ' (ausgeblendet)' : '');
    box.append(el('div', 'atext', was + '  →  ' + jetzt));
    box.append(el('div', 'herk', fmtDate(e.geaendert)));
    const offen = state.korrOffen.has(e.id);
    if (offen) box.append(el('div', 'koffen', 'nicht mehr zuordenbar'));
    const knoepfe = el('div', 'eknopf');
    const knopf = (text, f) => { const b = el('button', 'ek eorig', text); b.type = 'button'; b.onclick = f; knoepfe.append(b); };
    if (offen) knopf('Neu zuordnen', () => zuordnenZeigen(e, box));
    if (e.art !== 'geloescht') {
      knopf('✎ Ändern', () => eintragBearbeiten(e.ril, e.feld, Object.assign({}, e.original, e.neu, { _korr: { id: e.id, art: e.art } })));
    }
    knopf('🗑 Korrektur löschen', async () => {
      const ok = await confirmAsk('Korrektur löschen', e.art === 'neu' ? 'Der von Hand angelegte Eintrag wird gelöscht.' : 'Danach gilt wieder der importierte Eintrag.', 'Löschen');
      if (!ok) return;
      DatenKorrektur.entfernen(state.korr, e.id);
      await korrGeaendert();
    });
    box.append(knoepfe);
    body.append(box);
  });
  $('korrReset').classList.toggle('hide', !alle.length);
}
function zuordnenZeigen(e, box) {
  const alt = box.querySelector('.kwahl');
  if (alt) { alt.remove(); return; }
  const wahl = el('div', 'kwahl');
  const kandidaten = DatenKorrektur.originale(state.roh.stations && state.roh.stations[e.ril], e.feld);
  wahl.append(el('p', 'mut', kandidaten.length ? 'Zu welchem Eintrag gehört die Korrektur?' : 'Es gibt hier keinen passenden Eintrag mehr.'));
  kandidaten.forEach(k => {
    const b = el('button', 'bsrow', DatenKorrektur.kurz(e.feld, k));
    b.type = 'button';
    b.onclick = async () => { DatenKorrektur.neuZuordnen(state.korr, e.id, k); await korrGeaendert(); };
    wahl.append(b);
  });
  box.append(wahl);
}

$('korrBtn').onclick = () => { $('menuDlg').close(); korrFensterFuellen(); $('korrDlg').showModal(); $('korrBody').scrollTop = 0; };
$('korrReset').onclick = async () => {
  const ok = await confirmAsk('Alle zurücksetzen', 'Alle ' + state.korr.eintraege.length + ' Korrekturen werden gelöscht. Danach gelten wieder nur die importierten Daten.', 'Alle zurücksetzen');
  if (!ok) return;
  state.korr = DatenKorrektur.leer();
  await korrGeaendert();
};
$('korrClose').onclick = () => $('korrDlg').close();
$('zsClose').onclick = () => $('zsDlg').close();
$('editClose').onclick = () => $('editDlg').close();
$('editCancel').onclick = () => $('editDlg').close();
