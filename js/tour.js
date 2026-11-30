'use strict';
// "Tour planen": Welche Streckennummern liegen auf dem Weg zwischen zwei Betriebsstellen?
// Die Daten (Datei "tour.json", persönlich) kommen nur per "Laden" auf das Gerät und werden erst beim Öffnen
// dieses Fensters gelesen. Wird nach auswahl.js geladen.

const TOUR_KNICK = 100;          // größere Richtungsänderung an einer Betriebsstelle = Richtungswechsel
const TOUR_STRAFE = 5;           // km: Richtungswechsel nur in Bahnhöfen und nur, wenn es sonst keinen sinnvollen Weg gibt
const TOUR_AUCH_KM = 2;          // eine nebenher laufende Nummer wird ab dieser Länge genannt (kürzer: nur Bahnhofsbereich)
const TOUR_AUCH_LUECKE = 0.5;    // km: kürzere Lücken unterbrechen ein solches Stück nicht

const TourNetz = (() => {
  const winkel = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

  function bauen(daten) {
    const n = daten.tour_stationen.length;
    const aus = Array.from({ length: n }, () => []);   // gerichtete Kanten: 2*i = a->b, 2*i+1 = b->a
    daten.tour_kanten.forEach((k, i) => { aus[k[0]].push(2 * i); aus[k[1]].push(2 * i + 1); });
    return { daten, aus };
  }
  const von = (g, d) => g.daten.tour_kanten[d >> 1][d & 1 ? 1 : 0];
  const nach = (g, d) => g.daten.tour_kanten[d >> 1][d & 1 ? 0 : 1];
  const ab = (g, d) => { const k = g.daten.tour_kanten[d >> 1]; return d & 1 ? (k[5] + 180) % 360 : k[4]; };
  const an = (g, d) => { const k = g.daten.tour_kanten[d >> 1]; return d & 1 ? (k[4] + 180) % 360 : k[5]; };

  function haufen() {
    const h = [];
    return {
      get size() { return h.length; },
      push(w, x) {
        h.push([w, x]);
        for (let i = h.length - 1; i > 0;) { const p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; }
      },
      pop() {
        const top = h[0], letzt = h.pop();
        if (h.length) {
          h[0] = letzt;
          for (let i = 0; ;) {
            let m = i; const l = 2 * i + 1, r = l + 1;
            if (l < h.length && h[l][0] < h[m][0]) m = l;
            if (r < h.length && h[r][0] < h[m][0]) m = r;
            if (m === i) break;
            [h[m], h[i]] = [h[i], h[m]]; i = m;
          }
        }
        return top;
      }
    };
  }

  // Kürzester fahrbarer Weg über die Punkte (Start, Via..., Ziel). strafe: Map Kante -> Faktor (für die Suche nach Alternativen).
  // Ergebnis: Liste gerichteter Kanten oder null (und welcher Abschnitt nicht geht).
  function weg(g, punkte, strafe) {
    const alle = [];
    let vorher = -1;     // letzte Kante des vorigen Abschnitts (auch am Via-Punkt gilt die Fahrtrichtung)
    for (let t = 0; t + 1 < punkte.length; t++) {
      const start = punkte[t], ziel = punkte[t + 1];
      if (start === ziel) continue;
      const kosten = new Map(), woher = new Map(), q = haufen();
      const setze = (d, w, p) => { if (!(kosten.get(d) <= w)) { kosten.set(d, w); woher.set(d, p); q.push(w, d); } };
      const laenge = d => g.daten.tour_kanten[d >> 1][2] * ((strafe && strafe.get(d >> 1)) || 1);
      const wende = (v, richt, d) => (winkel(richt, ab(g, d)) > TOUR_KNICK || (d ^ 1) === -1);
      for (const d of g.aus[start]) {
        let extra = 0;
        if (vorher >= 0 && wende(start, an(g, vorher), d)) extra = TOUR_STRAFE;   // Wenden am Via ist erlaubt, aber nicht bevorzugt
        setze(d, laenge(d) + extra, -1);
      }
      let ende = -1;
      while (q.size) {
        const [w, d] = q.pop();
        if (w > kosten.get(d)) continue;
        const v = nach(g, d);
        if (v === ziel) { ende = d; break; }
        const richt = an(g, d), bahnhof = g.daten.tour_stationen[v][4] === 1;
        for (const e of g.aus[v]) {
          const dreht = e === (d ^ 1) || winkel(richt, ab(g, e)) > TOUR_KNICK;
          if (dreht && !bahnhof) continue;
          setze(e, w + laenge(e) + (dreht ? TOUR_STRAFE : 0), d);
        }
      }
      if (ende < 0) return { fehlt: [start, ziel] };
      const teil = [];
      for (let d = ende; d >= 0; d = woher.get(d)) teil.push(d);
      teil.reverse();
      alle.push(...teil);
      vorher = ende;
    }
    return { kanten: alle };
  }

  const km = (g, kanten) => kanten.reduce((s, d) => s + g.daten.tour_kanten[d >> 1][2], 0);

  // Weg in Zeilen "Strecke N: A → B" zerlegen. Trägt ein Abschnitt mehrere Nummern, gilt die, die am längsten weiterläuft
  // (bei Gleichstand die bisherige, dann die längere Strecke). Ohne Nummer: nr = -1, nichts wird erfunden.
  function zeilen(g, kanten) {
    const nummern = d => g.daten.tour_kanten[d >> 1][3];
    const gesamt = i => g.daten.tour_strecken[i][2];
    const out = [];
    let i = 0, vorher = -1;
    while (i < kanten.length) {
      const hier = nummern(kanten[i]);
      let nr = -1, bis = i + 1;
      if (!hier.length) {
        while (bis < kanten.length && !nummern(kanten[bis]).length) bis++;
      } else {
        let best = null;
        for (const x of hier) {
          let j = i, weit = 0;
          while (j < kanten.length && nummern(kanten[j]).includes(x)) { weit += g.daten.tour_kanten[kanten[j] >> 1][2]; j++; }
          const wert = [weit, x === vorher ? 1 : 0, gesamt(x)];
          if (!best || wert[0] > best.wert[0] + 0.001 || (Math.abs(wert[0] - best.wert[0]) <= 0.001 && (wert[1] > best.wert[1] || (wert[1] === best.wert[1] && wert[2] > best.wert[2])))) best = { x, j, wert };
        }
        nr = best.x; bis = best.j;
      }
      const stueck = kanten.slice(i, bis);
      const letzte = out[out.length - 1];
      if (letzte && letzte.nr === nr) { letzte.nach = nach(g, stueck[stueck.length - 1]); letzte.km += km(g, stueck); letzte.kanten.push(...stueck); }
      else out.push({ nr, von: von(g, stueck[0]), nach: nach(g, stueck[stueck.length - 1]), km: km(g, stueck), kanten: stueck });
      vorher = nr;
      i = bis;
    }
    // Winzige Stücke (unter 150 m, z. B. zwischen zwei Punkten desselben Bahnhofs) zur Nachbarzeile nehmen
    for (let j = 0; j < out.length && out.length > 1; j++) {
      if (out[j].km >= 0.15) continue;
      if (j > 0) { out[j - 1].nach = out[j].nach; out[j - 1].km += out[j].km; out[j - 1].kanten.push(...out[j].kanten); }
      else { out[1].von = out[0].von; out[1].km += out[0].km; out[1].kanten.unshift(...out[0].kanten); }
      out.splice(j, 1);
      if (j > 0 && j < out.length && out[j - 1].nr === out[j].nr) { out[j - 1].nach = out[j].nach; out[j - 1].km += out[j].km; out[j - 1].kanten.push(...out[j].kanten); out.splice(j, 1); }
      j--;
    }
    out.forEach(r => { r.auch = nebenher(g, r); });
    return out;
  }

  // Weitere Nummern, die auf Teilen der Zeile liegen oder direkt nebenher laufen ("auch: N"). Keine wird bevorzugt:
  // die Hauptnummer der Zeile ist die, die auf dem Weg am längsten weiterläuft. Je zusammenhängendem Stück ein Eintrag.
  function nebenher(g, zeile) {
    const daneben = d => { const k = g.daten.tour_kanten[d >> 1]; return k[3].concat(k[6] || []); };
    const alle = new Set();
    zeile.kanten.forEach(d => daneben(d).forEach(x => { if (x !== zeile.nr) alle.add(x); }));
    const out = [];
    for (const x of alle) {
      let lauf = [];
      let luecke = [];
      const fertig = () => {
        if (lauf.length && (km(g, lauf) >= TOUR_AUCH_KM || lauf.length === zeile.kanten.length)) {
          out.push({ nr: x, von: von(g, lauf[0]), nach: nach(g, lauf[lauf.length - 1]), km: km(g, lauf), ganz: lauf.length === zeile.kanten.length, ab: zeile.kanten.indexOf(lauf[0]) });
        }
        lauf = [];
        luecke = [];
      };
      zeile.kanten.forEach(d => {
        if (daneben(d).includes(x)) { lauf.push(...luecke, d); luecke = []; } else if (lauf.length) {
          luecke.push(d);
          if (km(g, luecke) > TOUR_AUCH_LUECKE) fertig();
        }
      });
      fertig();
    }
    return out.sort((a, b) => a.ab - b.ab || b.km - a.km);
  }

  // Gibt es einen anderen, nicht viel längeren Weg? (Suche noch einmal, die Kanten des ersten Wegs "teurer")
  function andereWege(g, punkte, kanten) {
    const strafe = new Map(kanten.map(d => [d >> 1, 1.6]));
    const zweit = weg(g, punkte, strafe);
    if (!zweit.kanten) return false;
    const eins = new Set(kanten.map(d => d >> 1));
    const fremd = zweit.kanten.filter(d => !eins.has(d >> 1));
    return km(g, fremd) > 8 && km(g, zweit.kanten) < km(g, kanten) * 1.25 + 5;
  }

  return { bauen, weg, zeilen, andereWege, km };
})();

// ---------- Oberfläche ----------
const tourUi = { netz: null, entries: [], punkte: { start: null, ziel: null, via: [] }, text: '' };

const tourStreckeName = i => {
  const s = tourUi.netz.daten.tour_strecken[i];
  return s[1] + ' (' + s[0] + ')';
};
const tourStationName = i => tourUi.netz.daten.tour_stationen[i][1];
// "170 (Nord, G-Bahn)": Nummer, Bücher und - nur wenn im Verzeichnis vermerkt - G-Bahn bzw. P-Bahn
const tourNebenName = i => {
  const s = tourUi.netz.daten.tour_strecken[i];
  return s[1] + ' (' + s[0] + (s[3] ? ', ' + s[3] : '') + ')';
};
// Auswahl und letzte Wahl werden über Ril 100 + Name gemerkt (die Nummern in der Datei ändern sich beim Neubauen)
const tourSchluessel = i => tourUi.netz.daten.tour_stationen[i][0] || tourStationName(i);
const tourFinde = key => tourUi.netz.daten.tour_stationen.findIndex((s, i) => tourSchluessel(i) === key);

function tourEntries(netz) {
  const nrJe = netz.daten.tour_stationen.map(() => new Set());
  netz.daten.tour_kanten.forEach(k => k[3].forEach(x => { nrJe[k[0]].add(x); nrJe[k[1]].add(x); }));
  return netz.daten.tour_stationen.map((s, i) => {
    const kurz = s[1].replace('Hauptbahnhof', 'Hbf');
    return {
      ril: String(i), rilText: s[0], name: s[1], alt: kurz === s[1] ? '' : kurz, typ: '',
      strecken: [...nrJe[i]].map(x => netz.daten.tour_strecken[x][1]).filter((v, j, a) => a.indexOf(v) === j)
        .sort((a, b) => a.localeCompare(b, 'de', { numeric: true }))
    };
  });
}

function tourFelder() {
  const box = $('tourFields');
  box.replaceChildren();
  const p = tourUi.punkte;
  const feld = (label, wert, setze, extra) => {
    const row = el('div', 'rfield');
    const b = el('button', 'rpick' + (wert === null ? ' empty' : ''));
    b.type = 'button';
    b.append(el('span', 'lab', label), el('span', 'rval', wert === null ? 'Betriebsstelle wählen …' : tourStationName(wert)));
    b.onclick = () => openPicker({
      title: label + ' wählen', entries: tourUi.entries, recentKey: 'tf.recentTour',
      onPick: id => { setze(Number(id)); tourErgebnisLeeren(); tourFelder(); }
    });
    row.append(b);
    if (extra) row.append(extra);
    box.append(row);
  };
  feld('Start', p.start, v => { p.start = v; });
  p.via.forEach((v, i) => {
    const del = el('button', 'rside', '✕');
    del.type = 'button';
    del.setAttribute('aria-label', 'Via entfernen');
    del.onclick = () => { p.via.splice(i, 1); tourErgebnisLeeren(); tourFelder(); };
    feld('Via ' + (i + 1), v, x => { p.via[i] = x; }, del);
  });
  feld('Ziel', p.ziel, v => { p.ziel = v; });
}

function tourErgebnisLeeren() {
  $('tourResult').replaceChildren();
  $('tourCopy').classList.add('hide');
  $('tourErr').textContent = '';
  tourUi.text = '';
}

function tourBerechnen() {
  tourErgebnisLeeren();
  const p = tourUi.punkte;
  if (p.start === null || p.ziel === null) { $('tourErr').textContent = 'Bitte Start und Ziel wählen.'; return; }
  const punkte = [p.start, ...p.via.filter(v => v !== null), p.ziel];
  if (p.start === p.ziel && punkte.length === 2) { $('tourErr').textContent = 'Start und Ziel dürfen nicht gleich sein.'; return; }
  const g = tourUi.netz;
  const w = TourNetz.weg(g, punkte);
  if (!w.kanten) {
    $('tourErr').textContent = 'Kein Weg zwischen ' + tourStationName(w.fehlt[0]) + ' und ' + tourStationName(w.fehlt[1]) + ' in den Daten.';
    return;
  }
  const rows = TourNetz.zeilen(g, w.kanten);
  const gesamt = TourNetz.km(g, w.kanten);
  const box = $('tourResult');
  const zahl = k => k.toFixed(1).replace('.', ',') + ' km';
  const liste = el('ol', 'tourlist');
  const text = [];
  rows.forEach(r => {
    const li = el('li', r.nr < 0 ? 'ohne' : '');
    const kopf = r.nr < 0 ? 'keine Nummer' : 'Strecke ' + tourStreckeName(r.nr);
    li.append(el('b', 'tournr', kopf), el('span', 'tourab', tourStationName(r.von) + ' → ' + tourStationName(r.nach)), el('span', 'tourkm', zahl(r.km)));
    text.push(kopf + ': ' + tourStationName(r.von) + ' → ' + tourStationName(r.nach) + ' (' + zahl(r.km) + ')');
    r.auch.forEach(a => {
      const t = 'auch: ' + tourNebenName(a.nr) + (a.ganz ? '' : ': ' + tourStationName(a.von) + ' → ' + tourStationName(a.nach) + ' (' + zahl(a.km) + ')');
      li.append(el('span', 'tourauch', t));
      text.push('    ' + t);
    });
    liste.append(li);
  });
  const summe = el('p', 'toursum', 'Gesamt: ' + zahl(gesamt));
  box.append(summe, liste);
  if (TourNetz.andereWege(g, punkte, w.kanten)) box.append(el('p', 'verweis', 'Kürzester Weg. Via setzen für andere Wege.'));
  tourUi.text = 'Tour: ' + punkte.map(tourStationName).join(' – ') + '\n' + text.join('\n') + '\nGesamt: ' + zahl(gesamt) +
    '\nHilfe zum Finden der Streckennummern, ohne Gewähr — nicht zum Fahren.';
  $('tourCopy').classList.remove('hide');
  setText($('tourCopy'), 'Kopieren');
}

async function tourKopieren() {
  let ok = false;
  try { await navigator.clipboard.writeText(tourUi.text); ok = true; } catch (e) {
    const t = el('textarea');
    t.value = tourUi.text;
    $('tourDlg').append(t);
    t.select();
    try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
    t.remove();
  }
  setText($('tourCopy'), ok ? 'Kopiert ✓' : 'Kopieren nicht möglich');
}

// Daten erst jetzt lesen; beim nächsten Öffnen nur neu aufbauen, wenn inzwischen neue geladen wurden
async function tourOeffnen() {
  $('menuDlg').close();
  tourErgebnisLeeren();
  $('tourBody').classList.add('hide');
  setText($('tourStatus'), 'Daten werden geladen …');
  $('tourDlg').showModal();
  const daten = await Store.loadTour();
  if (!daten) {
    setText($('tourStatus'), 'Keine Daten für „Tour planen“ auf dem Gerät. Im Menü unter „Sichern / Laden“ die Datei tour.json (oder eine Sicherung mit diesen Daten) laden.');
    tourUi.netz = null;
    return;
  }
  if (!tourUi.netz || tourUi.netz.daten.erstellt !== daten.erstellt || tourUi.netz.daten.tour_kanten.length !== daten.tour_kanten.length) {
    tourUi.netz = TourNetz.bauen(daten);
    tourUi.entries = tourEntries(tourUi.netz);
    let alt = null;
    try { alt = JSON.parse(store.get('tf.tour')); } catch (e) { alt = null; }
    const f = k => { const i = k ? tourFinde(k) : -1; return i < 0 ? null : i; };
    tourUi.punkte = alt ? { start: f(alt.start), ziel: f(alt.ziel), via: (alt.via || []).map(f).filter(v => v !== null) } : { start: null, ziel: null, via: [] };
  }
  setText($('tourStatus'), 'Regionen: ' + daten.regionen.join(', ') + ' · Stand ' + fmtDate(daten.erstellt));
  $('tourBody').classList.remove('hide');
  tourFelder();
}

$('tourBtn').onclick = tourOeffnen;
$('tourClose').onclick = () => $('tourDlg').close();
$('tourAddVia').onclick = () => {
  tourUi.punkte.via.push(null);
  tourErgebnisLeeren();
  tourFelder();
  $('tourFields').querySelectorAll('.rpick')[tourUi.punkte.via.length].click();
};
$('tourSwap').onclick = () => {
  const p = tourUi.punkte;
  const a = p.start; p.start = p.ziel; p.ziel = a;
  p.via.reverse();
  tourErgebnisLeeren();
  tourFelder();
};
$('tourOk').onclick = () => {
  const p = tourUi.punkte;
  p.via = p.via.filter(v => v !== null);
  tourFelder();
  tourBerechnen();
  const k = i => (i === null ? null : tourSchluessel(i));
  store.set('tf.tour', JSON.stringify({ start: k(p.start), ziel: k(p.ziel), via: p.via.map(k) }));
};
$('tourCopy').onclick = tourKopieren;
$('pickDlg').addEventListener('close', () => {
  if ($('tourDlg').open && tourUi.punkte.via.some(v => v === null)) setTimeout(() => {
    if (!$('pickDlg').open) { tourUi.punkte.via = tourUi.punkte.via.filter(v => v !== null); tourFelder(); }
  }, 0);
});

window.tfTour = { TourNetz, ui: tourUi, berechnen: tourBerechnen, oeffnen: tourOeffnen };
