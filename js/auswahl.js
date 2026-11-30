'use strict';
// Fenster "Route wählen" und die Auswahl einer Betriebsstelle (auch für das Menü "Betriebsstellen").
// Wird nach app.js und details.js geladen.

const RECENT_STATIONS = 8;    // "Zuletzt verwendet"
const RECENT_ROUTES = 10;     // "Letzte Routen"
const PAGE = 120;             // so viele Zeilen werden auf einmal gebaut, weitere beim Scrollen

function loadList(key) {
  try { const v = JSON.parse(store.get(key)); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
function netStation(ril) { return state.net.stations.find(s => s.ril100 === ril); }
function stationName(ril) {
  const net = netStation(ril);
  return net ? personalName(net, state.personal.stations && state.personal.stations[ril]) : ril;
}
// Kurzer Typ für die Listenzeile (Streckenbuch, sonst OpenStreetMap)
function shortTyp(net, p) { return (p && p.typ && p.typ.value) || net.typ || ''; }

function stationEntries() {
  return state.net.stations.map(net => {
    const p = state.personal.stations && state.personal.stations[net.ril100];
    return { ril: net.ril100, name: personalName(net, p), typ: shortTyp(net, p), strecken: streckeKennungen(net.ril100), ungefaehr: !!net.ungefaehr };
  });
}

// ---------- Auswahl einer Betriebsstelle ----------
const pick = { opts: null, idx: [], byRil: new Map(), tab: 'suche', strecke: null, rows: [], shown: 0 };

// Eigene Liste (Tour planen): eigener Merker für "Zuletzt verwendet"
const recentKey = () => (pick.opts && pick.opts.recentKey) || 'tf.recentSt';
// Gemerkt wird ein Schlüssel, der auch nach neu geladenen Daten gilt (bei eigenen Listen Ril 100 oder Name)
const merkWert = e => (pick.opts && pick.opts.entries ? e.rilText || e.name : e.ril);
function remember(ril) {
  const e = pick.byRil.get(ril);
  if (!e) return;
  const w = merkWert(e);
  store.set(recentKey(), JSON.stringify([w].concat(loadList(recentKey()).filter(x => x !== w)).slice(0, RECENT_STATIONS)));
}

function pickRow(e, onRoute) {
  const b = el('button', 'bsrow' + (onRoute.has(e.ril) ? ' onroute' : ''));
  b.type = 'button';
  b.dataset.ril = e.ril;
  b.append(el('span', 'bsname', e.name));
  const meta = [e.typ, e.strecken.length ? 'Strecke ' + e.strecken.join(', ') : '', pick.opts && pick.opts.entries ? e.rilText : rilText(e.ril), e.ungefaehr ? 'Position ungefähr' : ''].filter(Boolean).join(' · ');
  b.append(el('span', 'bsmeta', meta));
  return b;
}

// Zeilen sind Texte (Überschriften) oder Einträge. Gebaut wird in Häppchen.
function appendRows() {
  const list = $('pickList');
  const onRoute = routeRils();
  const end = Math.min(pick.rows.length, pick.shown + PAGE);
  const frag = document.createDocumentFragment();
  for (let i = pick.shown; i < end; i++) {
    const r = pick.rows[i];
    frag.append(typeof r === 'string' ? el('h3', 'bshead', r) : pickRow(r, onRoute));
  }
  pick.shown = end;
  list.append(frag);
}
function setRows(rows, emptyText) {
  const list = $('pickList');
  list.replaceChildren();
  pick.rows = rows;
  pick.shown = 0;
  appendRows();
  if (!rows.length) list.append(el('p', 'mut keine', emptyText));
  list.scrollTop = 0;
}

function renderSearch() {
  const q = $('pickSearch').value.trim();
  if (q) { setRows(Suche.search(pick.idx, q), 'Keine Betriebsstelle gefunden'); return; }
  const byMerk = new Map(pick.idx.map(e => [merkWert(e), e]));
  const recent = loadList(recentKey()).map(r => byMerk.get(r)).filter(Boolean);
  const rows = [];
  if (recent.length) rows.push('Zuletzt verwendet', ...recent, 'Alle Betriebsstellen');
  setRows(rows.concat(pick.idx), 'Keine Betriebsstellen in den Daten');
}

// Alle Strecken-Nummern der persönlichen Daten mit ihren Stationen (Reihenfolge wie in den Daten)
function streckenMap() {
  const m = new Map();
  const st = (state.personal && state.personal.stations) || {};
  for (const ril of Object.keys(st)) {
    if (!pick.byRil.has(ril)) continue;
    for (const nr of streckeKennungen(ril)) {
      if (!m.has(nr)) m.set(nr, []);
      m.get(nr).push(ril);
    }
  }
  return new Map([...m].sort((a, b) => a[0].localeCompare(b[0], 'de', { numeric: true })));
}

function renderStrecke() {
  const m = streckenMap();
  const box = $('pickStrecken');
  box.replaceChildren();
  if (!m.size) {
    setRows([], 'Keine Strecken in den Daten. Bitte im Menü unter „Sichern / Laden“ die persönlichen Daten laden.');
    return;
  }
  if (!m.has(pick.strecke)) {
    const saved = store.get('tf.pickStrecke');
    pick.strecke = m.has(saved) ? saved : m.keys().next().value;
  }
  for (const nr of m.keys()) {
    const b = el('button', 'schip', 'Strecke ' + nr);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(nr === pick.strecke));
    b.onclick = () => { pick.strecke = nr; store.set('tf.pickStrecke', nr); renderStrecke(); };
    box.append(b);
  }
  setRows(Suche.lineOrder(state.net, m.get(pick.strecke)).map(r => pick.byRil.get(r)), 'Keine Betriebsstellen');
}

function setTab(tab) {
  pick.tab = tab;
  const suche = tab === 'suche';
  $('tabSuche').setAttribute('aria-selected', String(suche));
  $('tabStrecke').setAttribute('aria-selected', String(!suche));
  $('pickSearch').classList.toggle('hide', !suche);
  $('pickStrecken').classList.toggle('hide', suche);
  if (suche) renderSearch(); else renderStrecke();
}

// opts: { title, onPick(ril), keepOpen (Betriebsstellen: Fenster bleibt offen, darüber öffnet sich Details) }
function openPicker(opts) {
  if (!state.net && !opts.entries) return;
  pick.opts = opts;
  pick.idx = Suche.index(opts.entries || stationEntries());
  $('pickDlg').querySelector('.tabs').classList.toggle('hide', !!opts.entries);   // "Nach Strecke" gilt nur für die geladenen Streckenbuch-Daten
  pick.byRil = new Map(pick.idx.map(e => [e.ril, e]));
  $('pickTitle').textContent = opts.title;
  $('pickSearch').value = '';
  $('pickDlg').showModal();
  fitToKeyboard();
  setTab('suche');
  $('pickSearch').focus();    // direkt im Klick: auf dem Telefon öffnet sich die Tastatur
}

$('pickList').addEventListener('click', e => {
  const b = e.target.closest('.bsrow');
  if (!b || !pick.opts) return;
  const ril = b.dataset.ril, opts = pick.opts;
  remember(ril);
  if (!opts.keepOpen) $('pickDlg').close();
  opts.onPick(ril);
});
$('pickList').addEventListener('scroll', () => {
  const l = $('pickList');
  if (pick.shown < pick.rows.length && l.scrollTop + l.clientHeight > l.scrollHeight - 600) appendRows();
}, { passive: true });
$('pickSearch').oninput = renderSearch;
$('pickSearch').onkeydown = e => { if (e.key === 'Enter') $('pickSearch').blur(); }; // Tastatur schließen, Liste bleibt
$('tabSuche').onclick = () => { setTab('suche'); $('pickSearch').focus(); };
$('tabStrecke').onclick = () => setTab('strecke');
$('pickClose').onclick = () => $('pickDlg').close();

// Bildschirmtastatur: Das Fenster nimmt nur die sichtbare Höhe ein, damit die Liste nicht hinter der Tastatur liegt
function fitToKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  const d = $('pickDlg');
  d.style.setProperty('--vvh', Math.round(vv.height) + 'px');
  d.style.setProperty('--vvt', Math.round(vv.offsetTop) + 'px');
}
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', fitToKeyboard);
  window.visualViewport.addEventListener('scroll', fitToKeyboard);
}

// ---------- Menü Betriebsstellen ----------
function routeRils() {
  return new Set(state.route ? state.route.stations.map(s => s.ril100) : []);
}
$('bsBtn').onclick = () => {
  $('menuDlg').close();
  openPicker({ title: 'Betriebsstellen', keepOpen: true, onPick: ril => openDetails(ril) });
};

// ---------- Route wählen ----------
// Entwurf: { start, ziel, via: [] } (Ril 100 oder null)
let draft = null;

function routeError(lines) {
  const box = $('routeErr');
  box.replaceChildren();
  (lines || []).forEach((t, i) => box.append(el(i ? 'div' : 'b', i ? 'errline' : '', t)));
}

function fieldRow(label, value, onPick, extra) {
  const row = el('div', 'rfield');
  const b = el('button', 'rpick' + (value ? '' : ' empty'));
  b.type = 'button';
  b.append(el('span', 'lab', label), el('span', 'rval', value ? stationName(value) : 'Betriebsstelle wählen …'));
  b.onclick = () => openPicker({ title: label + ' wählen', onPick: ril => { onPick(ril); routeError(); drawFields(); } });
  row.append(b);
  if (extra) row.append(extra);
  return row;
}

function drawFields() {
  const box = $('routeFields');
  box.replaceChildren();
  const near = el('button', 'rside', 'Nächste Station');
  near.type = 'button';
  near.id = 'nearBtn';
  near.onclick = useNearest;
  box.append(fieldRow('Start', draft.start, r => { draft.start = r; }, near));
  draft.via.forEach((v, i) => {
    const del = el('button', 'rside', '✕');
    del.type = 'button';
    del.setAttribute('aria-label', 'Zwischenpunkt entfernen');
    del.onclick = () => { draft.via.splice(i, 1); routeError(); drawFields(); };
    box.append(fieldRow('Zwischenpunkt ' + (i + 1), v, r => { draft.via[i] = r; }, del));
  });
  box.append(fieldRow('Ziel', draft.ziel, r => { draft.ziel = r; }));
}

// "Nächste Station" nach dem aktuellen GPS-Wert (nur lesen, die GPS-Verarbeitung bleibt unverändert)
function useNearest() {
  const f = state.fix;
  if (state.source === 'none' || !f || clock.now() - f.at > STALE_MS) {
    routeError(['Keine aktuelle Position.', 'Bitte im Menü ☰ das GPS einschalten und auf ein Signal warten.']);
    return;
  }
  if (f.acc > GPS_MAX_ACC_M) { routeError(['GPS ungenau.', 'Bitte kurz warten und noch einmal drücken.']); return; }
  let best = null;
  for (const s of state.net.stations) {
    const d = Geo.dist([f.lat, f.lon], [s.lat, s.lon]);
    if (!best || d < best.d) best = { s, d };
  }
  draft.start = best.s.ril100;
  routeError();
  drawFields();
  $('routeFields').querySelector('.rpick .lab').textContent = 'Start · nächste Station, ' + fmtDist(best.d) + ' entfernt';
}

// Prüft den Entwurf und übernimmt ihn. Gibt es keine Verbindung, wird genau gesagt, wo sie unterbrochen ist.
function takeRoute(sel) {
  if (!sel.start || !sel.ziel) { routeError(['Bitte Start und Ziel wählen.']); return false; }
  if (sel.start === sel.ziel) { routeError(['Start und Ziel dürfen nicht gleich sein.']); return false; }
  const via = sel.via.filter(Boolean);
  const points = [sel.start, ...via, sel.ziel];
  const missing = points.find(r => !netStation(r));
  if (missing) { routeError(['Betriebsstelle ' + missing + ' ist nicht mehr in den Daten.']); return false; }
  for (let i = 0; i + 1 < points.length; i++) {
    const chain = Suche.gapChain(state.net, points[i], points[i + 1]);
    if (!chain.length) continue;
    const lines = ['Keine Verbindung zwischen ' + stationName(points[i]) + ' und ' + stationName(points[i + 1]) + '.',
      'Das Netz in den Daten ist hier unterbrochen:'];
    chain.forEach(g => lines.push('Nicht verbunden: ' + stationName(g.a) + ' ↔ ' + stationName(g.b) + ' (Luftlinie ' + fmtDist(g.d) + ')'));
    routeError(lines);
    return false;
  }
  const err = applyRoute({ start: sel.start, ziel: sel.ziel, via });
  if (err) { routeError(['Diese Route konnte nicht gebaut werden.']); return false; }
  const entry = { start: sel.start, ziel: sel.ziel, via };
  const same = x => JSON.stringify([x.start, x.via, x.ziel]) === JSON.stringify([entry.start, entry.via, entry.ziel]);
  store.set('tf.recentRoutes', JSON.stringify([entry].concat(loadList('tf.recentRoutes').filter(x => !same(x))).slice(0, RECENT_ROUTES)));
  $('routeDlg').close();
  return true;
}

function drawRecentRoutes() {
  const box = $('recentRoutes');
  box.replaceChildren();
  const list = loadList('tf.recentRoutes').filter(r => r && netStation(r.start) && netStation(r.ziel));
  $('recentRoutesSec').classList.toggle('hide', !list.length);
  list.forEach(r => {
    const b = el('button', 'bsrow recent');
    b.type = 'button';
    b.append(el('span', 'bsname', stationName(r.start) + ' → ' + stationName(r.ziel)));
    const via = (r.via || []).filter(netStation);
    if (via.length) b.append(el('span', 'bsmeta', 'über ' + via.map(stationName).join(', ')));
    b.onclick = () => {
      draft = { start: r.start, ziel: r.ziel, via: via.slice() };
      drawFields();
      takeRoute(draft);
    };
    box.append(b);
  });
}

$('routeBtn').onclick = () => {
  if (!state.net) return;
  draft = state.sel ? { start: state.sel.start, ziel: state.sel.ziel, via: (state.sel.via || []).slice() } : { start: null, ziel: null, via: [] };
  routeError();
  drawFields();
  drawRecentRoutes();
  $('routeDlg').showModal();
  $('routeDlg').querySelector('.dbody').scrollTop = 0;
};
$('addVia').onclick = () => {
  draft.via.push(null);
  drawFields();
  const f = $('routeFields').querySelectorAll('.rpick');
  f[draft.via.length].click();    // gleich die Auswahl öffnen
};
$('swapBtn').onclick = () => {
  const a = draft.start; draft.start = draft.ziel; draft.ziel = a;
  draft.via.reverse();
  routeError();
  drawFields();
};
$('routeCancel').onclick = () => $('routeDlg').close();
$('routeOk').onclick = () => takeRoute(draft);
// Leere Zwischenpunkte (Auswahl abgebrochen) wieder entfernen
$('pickDlg').addEventListener('close', () => {
  if (draft && $('routeDlg').open && draft.via.some(v => !v)) setTimeout(() => {
    if (!$('pickDlg').open) { draft.via = draft.via.filter(Boolean); drawFields(); }
  }, 0);
});

window.tfAuswahl = { openPicker, takeRoute, pick };
