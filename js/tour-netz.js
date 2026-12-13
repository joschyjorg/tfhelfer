'use strict';
// Gemeinsame Berechnung für "Tour planen": kürzester Weg zwischen Betriebsstellen und welche Streckennummern darauf liegen.
// Reine Rechenfunktionen ohne Oberfläche (Seite tour/index.html und Prüfungen).

const TOUR_KNICK = 100;          // größere Richtungsänderung an einer Betriebsstelle = Richtungswechsel
const TOUR_STRAFE = 5;           // km: Richtungswechsel nur in Bahnhöfen und nur, wenn es sonst keinen sinnvollen Weg gibt
const TOUR_SFS_FAKTOR = 4;       // "Schnellfahrstrecken meiden": ein km Schnellfahrstrecke zählt bei der Wegsuche wie so viele km
const TOUR_AUCH_KM = 2;          // eine nebenher laufende Nummer wird ab dieser Länge genannt (kürzer: nur Bahnhofsbereich)
const TOUR_AUCH_LUECKE = 0.5;    // km: kürzere Lücken unterbrechen ein solches Stück nicht

const TourNetz = (() => {
  const OHNE = -1, OHNE_REGION = -2;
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
  function weg(g, punkte, strafe, opt) {
    const alle = [];
    // opt.vorKante: man ist schon auf diesem gerichteten Abschnitt und darf am Anfang nicht wenden ("Route neu berechnen")
    let vorher = opt && opt.vorKante !== undefined ? opt.vorKante : -1;     // letzte Kante des vorigen Abschnitts (auch am Via-Punkt gilt die Fahrtrichtung)
    for (let t = 0; t + 1 < punkte.length; t++) {
      const start = punkte[t], ziel = punkte[t + 1];
      if (start === ziel) continue;
      const kosten = new Map(), woher = new Map(), q = haufen();
      const setze = (d, w, p) => { if (!(kosten.get(d) <= w)) { kosten.set(d, w); woher.set(d, p); q.push(w, d); } };
      const laenge = d => { const k = g.daten.tour_kanten[d >> 1]; return k[2] * ((strafe && strafe.get(d >> 1)) || 1) * (g.meiden && k[9] === 1 ? TOUR_SFS_FAKTOR : 1); };
      const wende = (v, richt, d) => (winkel(richt, ab(g, d)) > TOUR_KNICK || (d ^ 1) === -1);
      for (const d of g.aus[start]) {
        let extra = 0;
        if (vorher >= 0 && wende(start, an(g, vorher), d)) {
          if (t === 0 && opt && opt.vorKante !== undefined) continue;
          extra = TOUR_STRAFE;   // Wenden am Via ist erlaubt, aber nicht bevorzugt
        }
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

  const km = (g, kanten) => kanten.reduce((s, d) => s + g.daten.tour_kanten[d >> 1][2], 0);    // nur die Abschnitte, für die Wahl des Wegs

  // ---------- Länge eines Wegs ----------
  // Ein Abschnitt reicht vom Gleispunkt der einen Betriebsstelle bis zum Gleispunkt der nächsten. Das Stück, das
  // man innerhalb der Betriebsstelle bis zum Anfang des nächsten Abschnitts fährt, steckt in keiner Abschnittslänge.
  // Es wird hier als gerade Verbindung der beiden Linienenden dazugerechnet (nur Kilometer, die Wegwahl bleibt).
  const endenCache = new WeakMap();      // tour_linien -> Map Kante -> [erster Punkt, letzter Punkt]
  function enden(g, i) {
    const linien = g.daten.tour_linien;
    if (!linien || !linien[i]) return null;
    let m = endenCache.get(linien);
    if (!m) { m = new Map(); endenCache.set(linien, m); }
    let e = m.get(i);
    if (e === undefined) {
      const s = linien[i];
      let j = 0, lat = 0, lon = 0, erst = null;
      const zahl = () => {
        let wert = 0, schub = 0, b;
        do { b = s.charCodeAt(j++) - 63; wert |= (b & 31) << schub; schub += 5; } while (b >= 32);
        return wert & 1 ? ~(wert >> 1) : wert >> 1;
      };
      while (j < s.length) { lat += zahl(); lon += zahl(); if (!erst) erst = [lat / 1e5, lon / 1e5]; }
      e = erst ? [erst, [lat / 1e5, lon / 1e5]] : null;
      m.set(i, e);
    }
    return e;
  }
  // km zwischen dem Ende des gerichteten Abschnitts d1 und dem Anfang von d2
  function luecke(g, d1, d2) {
    const a = enden(g, d1 >> 1), b = enden(g, d2 >> 1);
    return a && b ? Geo.dist(a[d1 & 1 ? 0 : 1], b[d2 & 1 ? 1 : 0]) / 1000 : 0;
  }
  // Länge je Abschnitt eines Wegs: eigene Länge und je die Hälfte der Stücke in den Betriebsstellen davor und danach
  function teillaengen(g, kanten) {
    const out = kanten.map(d => g.daten.tour_kanten[d >> 1][2]);
    for (let i = 1; i < kanten.length; i++) {
      const halb = luecke(g, kanten[i - 1], kanten[i]) / 2;
      out[i - 1] += halb;
      out[i] += halb;
    }
    return out;
  }
  const laenge = (g, kanten) => teillaengen(g, kanten).reduce((s, x) => s + x, 0);

  // Kilometer der Zeilen auf die volle Länge setzen. Gerundet wird fortlaufend auf 0,1 km, damit die
  // angezeigten Zeilen zusammen genau die angezeigte Gesamtlänge ergeben.
  function messen(g, liste) {
    const teile = teillaengen(g, liste.reduce((a, r) => a.concat(r.kanten), []));
    let pos = 0, bisher = 0, gerundet = 0;
    liste.forEach(r => {
      bisher += teile.slice(pos, pos + r.kanten.length).reduce((s, x) => s + x, 0);
      const bis = Math.round(bisher * 10) / 10;
      r.km = Math.round((bis - gerundet) * 10) / 10;
      gerundet = bis;
      pos += r.kanten.length;
    });
    auchMessen(g, liste);
    return liste;
  }
  // Kilometer der "auch"-Stücke (nur Anzeige; welche genannt werden, ändert sich nicht)
  function auchMessen(g, liste) {
    const teile = teillaengen(g, liste.reduce((a, r) => a.concat(r.kanten), []));
    let pos = 0;
    liste.forEach(r => {
      (r.auch || []).forEach(a => { a.km = teile.slice(pos + a.ab, pos + a.ab + a.n).reduce((s, x) => s + x, 0); });
      pos += r.kanten.length;
    });
  }

  // Weg in Zeilen "Strecke N: A → B" zerlegen. Trägt ein Abschnitt mehrere Nummern, gilt die, die am längsten weiterläuft
  // (bei Gleichstand die bisherige, dann die längere Strecke). Ohne Nummer: nr < 0, nichts wird erfunden:
  // OHNE = in einer geladenen Region, OHNE_REGION = für diese Gegend ist kein Verzeichnis geladen.
  // Hin- und Rückfahrt sollen dieselben Zeilen ergeben (nur gespiegelt). Deshalb wird immer in derselben Richtung
  // zerlegt (vom südlicheren Ende aus) und das Ergebnis bei Bedarf umgedreht.
  function zeilen(g, kanten) {
    if (kanten.length) {
      const lage = i => g.daten.tour_stationen[i];
      const a = lage(von(g, kanten[0])), b = lage(nach(g, kanten[kanten.length - 1]));
      if (a && b && (a[2] > b[2] || (a[2] === b[2] && a[3] > b[3]))) {
        const zurueck = kanten.slice().reverse().map(d => d ^ 1);
        const gedreht = messen(g, zerlegen(g, zurueck)).reverse().map(r => {
          const k = r.kanten.slice().reverse().map(d => d ^ 1);
          const z = Object.assign({}, r, { von: r.nach, nach: r.von, kanten: k });
          z.auch = nebenher(g, z);
          return z;
        });
        auchMessen(g, gedreht);
        return gedreht;
      }
    }
    return messen(g, zerlegen(g, kanten));
  }

  function zerlegen(g, kanten) {
    const nummern = d => g.daten.tour_kanten[d >> 1][3];
    const ohneArt = d => (g.daten.tour_kanten[d >> 1][7] === 0 ? OHNE_REGION : OHNE);
    const gesamt = i => g.daten.tour_strecken[i][2];
    const out = [];
    let i = 0, vorher = -1;
    while (i < kanten.length) {
      const hier = nummern(kanten[i]);
      let nr = ohneArt(kanten[i]), bis = i + 1;
      if (!hier.length) {
        while (bis < kanten.length && !nummern(kanten[bis]).length && ohneArt(kanten[bis]) === nr) bis++;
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
    const fertig = g.art ? trennen(g, out) : out;
    fertig.forEach(r => { if (r.art === undefined) r.art = ''; r.auch = nebenher(g, r); });
    return fertig;
  }

  // Handeinträge und Vorschläge bekommen eigene Zeilen (g.art(d): '' | 'manuell' | 'vorschlag')
  function trennen(g, liste) {
    const aus = [];
    for (const r of liste) {
      let a = 0;
      for (let i = 1; i <= r.kanten.length; i++) {
        if (i < r.kanten.length && g.art(r.kanten[i]) === g.art(r.kanten[a])) continue;
        const stueck = r.kanten.slice(a, i);
        aus.push({ nr: r.nr, art: g.art(stueck[0]), von: von(g, stueck[0]), nach: nach(g, stueck[stueck.length - 1]), km: km(g, stueck), kanten: stueck });
        a = i;
      }
    }
    return aus;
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
          out.push({ nr: x, von: von(g, lauf[0]), nach: nach(g, lauf[lauf.length - 1]), km: km(g, lauf), ganz: lauf.length === zeile.kanten.length, ab: zeile.kanten.indexOf(lauf[0]), n: lauf.length });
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

  return { bauen, weg, zeilen, andereWege, km, laenge, luecke, OHNE, OHNE_REGION };
})();
