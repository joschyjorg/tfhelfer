'use strict';
// Fenster "Details" (nur Ansicht) und die Zurück-Taste für alle Fenster. Suche und Auswahl: js/auswahl.js.
// Wird nach app.js geladen und benutzt dessen Hilfen ($, el, state, store).

// ---------- Zurück-Taste (Android) schließt das oberste Fenster ----------
// Jedes showModal() (und die offene Karte im Hochformat) legt einen Verlaufseintrag an. "Zurück" nimmt ihn wieder weg
// und schließt das oberste Fenster. Die Verlaufsbefehle laufen streng nacheinander: history.back() wirkt erst später,
// deshalb wartet alles Weitere auf das zugehörige popstate (sonst geraten Menü -> Fenster durcheinander).
const modalHistory = (function () {
  const stack = [];          // offene Ebenen, oberste zuletzt
  const queue = [];          // wartende Verlaufsbefehle: { type: 'push'|'back', layer }
  let waiting = null;        // läuft gerade ein eigenes history.back()?
  const fertig = [];         // warten, bis alle Verlaufsbefehle ausgeführt sind
  function run() {
    while (!waiting && queue.length) {
      const op = queue.shift();
      try {
        if (op.type === 'push') history.pushState({ tfModal: op.layer.id }, '');
        else {
          waiting = setTimeout(() => { waiting = null; run(); }, 600); // falls popstate ausbleibt
          history.back();
        }
      } catch (e) { clearTimeout(waiting); waiting = null; /* ohne Verlauf weiterarbeiten */ }
    }
    if (!waiting && !queue.length) fertig.splice(0).forEach(f => f());
  }
  window.addEventListener('popstate', () => {
    if (waiting) { clearTimeout(waiting); waiting = null; run(); return; }
    const layer = stack.pop();
    if (layer && layer.open) layer.close();
  });
  return {
    stack,
    // erst ausführen, wenn der Verlauf aufgeräumt ist (z. B. vor dem Wechsel auf eine andere Seite)
    whenIdle(f) { fertig.push(f); run(); },
    opened(layer) { stack.push(layer); queue.push({ type: 'push', layer }); run(); },
    // Ebene wurde auf anderem Weg geschlossen (Kreuz, Schließen, Esc)
    closed(layer) {
      const i = stack.indexOf(layer);
      if (i < 0) return;     // schon durch "Zurück" geschlossen oder schon aufgeräumt
      stack.splice(i, 1);
      const p = queue.findIndex(o => o.type === 'push' && o.layer === layer);
      if (p >= 0) queue.splice(p, 1); else queue.push({ type: 'back', layer });
      run();
    }
  };
})();
(function () {
  const origShow = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function () {
    if (this.open) return;
    origShow.call(this);
    modalHistory.opened(this);
  };
  const origClose = HTMLDialogElement.prototype.close;
  HTMLDialogElement.prototype.close = function (rv) {
    const was = this.open;
    origClose.call(this, rv);
    if (was) modalHistory.closed(this);
  };
  // Esc und Formular-Schließen gehen am close() vorbei: dafür das close-Ereignis
  document.querySelectorAll('dialog').forEach(d => d.addEventListener('close', () => { if (!d.open) modalHistory.closed(d); }));
})();

// ---------- Hilfen ----------
const KATEGORIEN = [
  ['geschwindigkeit', 'Geschwindigkeit'], ['neigung', 'Neigung'], ['meldung', 'Meldung'],
  ['bahnuebergang', 'Bahnübergang'], ['signal', 'Signal'], ['rangieren', 'Rangieren'], ['sonstiges', 'Sonstiges']
];

function fmtDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? m[3] + '.' + m[2] + '.' + m[1] : '';
}
function stationData(ril) {
  const net = (state.net.stations || []).find(s => s.ril100 === ril);
  const p = (state.personal.stations && state.personal.stations[ril]) || null;
  return { net, p };
}
function personalName(net, p) {
  return (p && p.ident && p.ident.name && p.ident.name.value) || (net && net.name) || '';
}
function stationTyp(net, p) {
  const t = p && p.typ && p.typ.value;
  if (t) return t + (p.typ.typ_roh && p.typ.typ_roh !== t ? ' (' + p.typ.typ_roh + ')' : '');
  return net && net.typ ? net.typ + ' (OSM)' : '';
}

// ---------- Fenster Details ----------
function infoRow(label, value) {
  const r = el('div', 'irow');
  r.append(el('span', 'lab', label), el('span', 'ival', value));
  return r;
}
function section(title) {
  const s = el('section', 'dsec');
  s.append(el('h3', '', title));
  return s;
}
function angabeBlock(a) {
  const b = el('div', 'abox');
  if (a.titel) b.append(el('b', 'atitle', a.titel));
  if (a.text) b.append(el('div', 'atext', a.text));
  if (a.tabelle && a.tabelle.length) {
    const wrap = el('div', 'twrap');
    const tb = el('table', 'atab');
    const hd = el('tr');
    ['Gleisangabe', '‰', 'Richtung'].forEach(h => hd.append(el('th', '', h)));
    tb.append(hd);
    a.tabelle.forEach(row => {
      const tr = el('tr');
      if (row.text != null && row.gleisangabe == null) {
        const td = el('td', '', row.text);
        td.colSpan = 3;
        tr.append(td);
      } else {
        tr.append(el('td', '', row.gleisangabe || ''), el('td', 'num', Number(row.promille).toFixed(1).replace('.', ',')), el('td', '', row.richtung || ''));
      }
      tb.append(tr);
    });
    wrap.append(tb);
    b.append(wrap);
  }
  if (a.ril) b.append(el('div', 'ril', 'Ril ' + a.ril));
  const hk = herkunftText(a);
  if (hk) b.append(el('div', 'herk', hk));
  return b;
}

function openDetails(ril, behalten) {
  const { net, p } = stationData(ril);
  if (!net) return;
  if (FahrtNetz.istKunstId(ril)) {   // nur aus dem großen Netz, ohne Ril 100: hier kann nichts stehen
    detailRil = null;
    $('detailTitle').textContent = net.name;
    $('detailBody').replaceChildren(el('p', 'mut keine', 'keine Daten'), el('p', 'dfoot', 'Auszug, nicht verbindlich. Maßgebend sind Streckenbuch und La.'));
    $('detailDlg').showModal();
    return;
  }
  detailRil = ril;
  const name = personalName(net, p);
  $('detailTitle').textContent = name;
  const body = $('detailBody');
  const rollen = behalten ? body.scrollTop : 0;
  const offen = behalten ? [...body.querySelectorAll('details[open] > summary')].map(s => s.textContent.replace(/ \(\d+\)$/, '')) : [];
  body.replaceChildren();

  // Kopf
  const head = el('div', 'dhead2');
  head.append(infoRow('Ril 100', rilText(ril) || 'noch unbekannt'));
  if (net.ungefaehr) head.append(infoRow('Lage', 'Position ungefähr'));
  const typ = stationTyp(net, p);
  const typSatz = p && p.typ && p.typ.value ? p.typ : null;
  const typZeile = infoRow('Typ', typ || '—');
  typZeile.append(typSatz ? eintragKnoepfe(ril, 'typ', typSatz) : plusKnopf(ril, 'typ'));
  head.append(typZeile);
  const phones = ((p && p.phones) || []).filter(x => x.kurzwahl || x.langwahl || x.nummer);
  const main = phones.find(x => x.haupt);
  if (main && main.bezeichnung) head.append(infoRow('Zuständig', main.bezeichnung));
  body.append(head);
  // Verweise "Siehe Strecke N": Daten dieser Betriebsstelle stehen in einer anderen Strecke, die noch nicht geladen ist
  verweisTexte(p).forEach(t => body.append(el('p', 'verweis', t)));
  const offenHier = state.korr.eintraege.filter(e => e.ril === ril && state.korrOffen.has(e.id)).length;
  if (offenHier) body.append(el('p', 'verweis', offenHier + ' Korrektur(en) nicht mehr zuordenbar: Menü ☰ → Korrekturen.'));

  const angaben = (p && p.angaben) || [];
  const istZsTabelle = a => Zs2.TITEL.test(a.titel || '');
  let any = false;

  // Zs 2: nur Buchstabe und Richtung; der Text aus dem Buch steht zugeklappt darunter
  const zsAb = section('Mögliche Zs 2');
  const paare = (p && p.zsPaare) || [];
  if (paare.length) { any = true; paare.forEach(x => zsAb.append(zsZeile(ril, x))); }
  else zsAb.append(el('div', 'dval', p && p.zsUnlesbar ? 'Zs 2: Tabelle nicht lesbar (siehe Quelltext)' : 'Zs 2: keine Angabe'));
  if (paare.length && p.zsUnlesbar) zsAb.append(el('div', 'dval', 'Eine Tabelle ist nicht lesbar (siehe Quelltext)'));
  ((p && p.zsNotizen) || []).forEach(n => zsAb.append(el('div', 'zsnotiz', n)));
  zsAb.append(plusKnopf(ril, 'zs2', 'Zs 2'));
  const quellen = (p && p.zsQuellen) || [];
  const rohZeilen = (p && p.zs2) || [];
  if (quellen.length || rohZeilen.length) {
    any = true;
    const q = el('details', 'quelle');
    q.append(el('summary', '', 'Quelltext (Streckenbuch)'));
    quellen.forEach(a => { const b = angabeBlock(a); b.append(eintragKnoepfe(ril, 'angabe', a)); q.append(b); });
    if (!quellen.length) {
      rohZeilen.forEach(z => q.append(el('div', 'atext', [z.standort, z.buchstabe, z.richtung].filter(Boolean).join(' ') + (herkunftText(z) ? ' (' + herkunftText(z) + ')' : ''))));
    }
    zsAb.append(q);
  }
  body.append(zsAb);

  // Rufnummern
  const tel = section('Rufnummern');
  if (phones.length) any = true;
  phones.forEach(ph => {
    const d = el('div', 'prow');
    d.append(el('b', '', (ph.bezeichnung || 'Rufnummer') + (ph.haupt ? ' ★' : '')));
    [['Kurzwahl', ph.kurzwahl], ['Langwahl', ph.langwahl], ['Nummer', ph.nummer], ['Zuständigkeit', ph.zustaendigkeit]]
      .forEach(([l, v]) => { if (v) { const r = el('div', 'pline'); r.append(el('span', 'mut', l), el('span', '', v)); d.append(r); } });
    const hk = herkunftText(ph);
    if (hk) d.append(el('div', 'herk', hk));
    d.append(eintragKnoepfe(ril, 'phone', ph));
    tel.append(d);
  });
  tel.append(plusKnopf(ril, 'phone'));
  body.append(tel);

  // Angaben nach Kategorie (alle, auch die auf der Hauptkarte versteckten); die Zs-2-Tabellen stehen oben im Quelltext
  for (const [key, label] of KATEGORIEN) {
    const items = angaben.filter(a => !istZsTabelle(a) && (KATEGORIEN.some(k => k[0] === a.kategorie) ? a.kategorie : 'sonstiges') === key);
    if (!items.length) continue;
    any = true;
    const s = section(label);
    items.forEach(a => { const b = angabeBlock(a); b.append(eintragKnoepfe(ril, 'angabe', a)); s.append(b); });
    body.append(s);
  }
  if (!any) body.append(el('p', 'mut keine', 'Keine Angaben'));
  body.append(plusKnopf(ril, 'angabe', 'Angabe'));

  // Strecke und Verweise
  const str = section('Strecke');
  ((p && p.strecke) || []).filter(x => x.nummer).forEach(x => {
    const r = el('div', 'dval');
    r.append(el('span', 'etext', x.nummer + (x.regionen && x.regionen.length ? ' (BZ ' + x.regionen.join(', BZ ') + ')' : '')), eintragKnoepfe(ril, 'strecke', x));
    str.append(r);
  });
  ((p && p.verweise) || []).forEach(x => {
    const r = el('div', 'dval');
    r.append(el('span', 'etext', DatenKorrektur.kurz('verweis', x)), eintragKnoepfe(ril, 'verweis', x));
    str.append(r);
  });
  str.append(plusKnopf(ril, 'strecke'), plusKnopf(ril, 'verweis'));
  body.append(str);
  const aus = ausgeblendetBlock(ril);
  if (aus) body.append(aus);

  // Fuß: Hinweis und Importdatum
  const dates = [];
  if (p) {
    if (p.typ && p.typ.importiert) dates.push(p.typ.importiert);
    (p.phones || []).forEach(x => x.importiert && dates.push(x.importiert));
    angaben.forEach(x => x.importiert && dates.push(x.importiert));
  }
  const foot = el('p', 'dfoot', 'Auszug, nicht verbindlich. Maßgebend sind Streckenbuch und La.');
  if (dates.length) foot.append(el('br'), 'Importiert am ' + fmtDate(dates.sort().pop()));
  body.append(foot);

  body.querySelectorAll('details').forEach(d => { if (offen.includes(d.firstChild.textContent.replace(/ \(\d+\)$/, ''))) d.open = true; });
  $('detailDlg').showModal();
  body.scrollTop = rollen;
}

$('detailClose').onclick = () => $('detailDlg').close();
