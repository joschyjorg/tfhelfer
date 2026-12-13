'use strict';
// Fahrt auf der Netzkarte: dieselben Daten (tour.json) und dieselbe Wegsuche wie "Tour planen".
// Aus Punkten (Start, Via, Ziel) wird die Route des Hauptbildschirms; außerdem wird eine Position
// den Abschnitten des Netzes zugeordnet. Reine Rechenfunktionen ohne Oberfläche.
// Ein "gerichteter Abschnitt" d ist wie in tour-netz.js: 2*i = von a nach b, 2*i+1 = von b nach a.

const FahrtNetz = (() => {
  const EINSCHIEBEN_M = 150;   // Betriebsstelle mit Daten, die im großen Netz fehlt: so nah an der Route wird sie eingefügt
  const NAME_M = 1000;         // gleicher Name so nah = dieselbe Betriebsstelle
  let d = null;                // { basis, stand, netz, ids, kachelVon, fein, linien, nurEigene }

  // "Encoded Polyline" -> [[lat, lon], ...]
  function auspacken(s) {
    const out = [];
    let i = 0, lat = 0, lon = 0;
    const zahl = () => {
      let wert = 0, schub = 0, b;
      do { b = s.charCodeAt(i++) - 63; wert |= (b & 31) << schub; schub += 5; } while (b >= 32);
      return wert & 1 ? ~(wert >> 1) : wert >> 1;
    };
    while (i < s.length) { lat += zahl(); lon += zahl(); out.push([lat / 1e5, lon / 1e5]); }
    return out;
  }

  // tour: Inhalt von tour.json, korr: Handeinträge (oder null), eigene: Netz aus network.json
  function setzen(tour, korr, eigene) {
    if (!tour) { d = null; return false; }
    const stand = TourKorrektur.anwenden(tour, korr || TourKorrektur.leer());
    const kachelVon = new Map();
    Object.entries(tour.tour_kacheln).forEach(([n, t]) => t.k.forEach(([i]) => kachelVon.set(i, n)));
    d = { basis: tour, stand, netz: stand.netz, kachelVon, fein: new Map(), linien: new Map(), ids: [], nurEigene: [] };
    idsBestimmen(eigene);
    return true;
  }
  const bereit = () => !!d;

  // Kennung je Betriebsstelle: Ril 100; gibt es die in den eigenen Daten nicht, der gleichnamige Eintrag daneben;
  // ganz ohne Ril 100 eine vorläufige Kennung "N<Nummer>" (wird nie angezeigt und nicht gespeichert)
  function idsBestimmen(eigene) {
    const st = (eigene && eigene.stations) || [];
    const bekannt = new Set(st.map(s => s.ril100));
    const tourRil = new Set(d.basis.tour_stationen.map(s => s[0]).filter(Boolean));
    const nachName = new Map();
    st.forEach(s => { if (!tourRil.has(s.ril100)) { if (!nachName.has(s.name)) nachName.set(s.name, []); nachName.get(s.name).push(s); } });
    const vergeben = new Set();
    d.ids = d.basis.tour_stationen.map((s, i) => {
      let id = s[0];
      if (!id || !bekannt.has(id)) {
        const gleich = (nachName.get(s[1]) || []).find(e => Geo.dist([e.lat, e.lon], [s[2], s[3]]) <= NAME_M);
        if (gleich) id = gleich.ril100;
      }
      id = id || 'N' + i;
      vergeben.add(id);
      return id;
    });
    d.nurEigene = st.filter(s => !vergeben.has(s.ril100));
  }

  const kante = i => d.stand.daten.tour_kanten[i];
  const knoten = i => d.basis.tour_stationen[i];
  const von = x => kante(x >> 1)[x & 1 ? 1 : 0];
  const nach = x => kante(x >> 1)[x & 1 ? 0 : 1];
  const idVon = i => d.ids[i];
  const istKunstId = id => /^N\d+$/.test(id || '');

  // Alle Betriebsstellen des großen Netzes, die in den eigenen Daten fehlen (für Auswahl und Details)
  function zusatzStationen(eigene) {
    const bekannt = new Set((eigene.stations || []).map(s => s.ril100));
    const out = [];
    d.basis.tour_stationen.forEach((s, i) => {
      const id = d.ids[i];
      if (bekannt.has(id)) return;
      bekannt.add(id);
      out.push({ ril100: id, name: s[1], typ: s[4] === 1 ? 'Bf' : null, lat: s[2], lon: s[3], netz: i });
    });
    return out;
  }

  // Feine Linie eines Abschnitts in Richtung a -> b
  function linie(i) {
    let l = d.linien.get(i);
    if (l) return l;
    const name = d.kachelVon.get(i);
    if (name !== undefined) {
      let t = d.fein.get(name);
      if (!t) { t = new Map(d.basis.tour_kacheln[name].k); d.fein.set(name, t); }
      l = auspacken(t.get(i));
    } else l = auspacken(d.basis.tour_linien[i]);
    d.linien.set(i, l);
    return l;
  }
  const linieIn = x => (x & 1 ? linie(x >> 1).slice().reverse() : linie(x >> 1));

  // ---------- Punkte ----------
  const punkt = i => TourKorrektur.stelle(d.basis, i);
  let finderFuer = null, finderCache = null;
  function index(p) {
    if (finderFuer !== d.basis) { finderFuer = d.basis; finderCache = TourKorrektur.finder(d.basis); }
    return finderCache.station(p);
  }
  // Ril 100 -> Punkt (aus den eigenen Daten oder dem großen Netz)
  function punktZuId(id, stationen) {
    const i = d.ids.indexOf(id);
    if (i >= 0) return punkt(i);
    const s = stationen.find(x => x.ril100 === id);
    return s ? { ril: id, name: s.name, lat: s.lat, lon: s.lon } : null;
  }

  // ---------- Route ----------
  function weg(idx, meiden, vorKante) {
    return TourNetz.weg(Object.assign({}, d.netz, { meiden: !!meiden }), idx, null, vorKante === undefined ? null : { vorKante });
  }

  // Nummer je Abschnitt genau wie in der Liste von "Tour planen"
  function nummern(kanten) {
    const m = new Map();
    TourNetz.zeilen(d.netz, kanten).forEach(r => r.kanten.forEach(x => m.set(x >> 1, r.nr)));
    return kanten.map(x => { const n = m.get(x >> 1); return n === undefined ? TourNetz.OHNE : n; });
  }

  // Bezeichnung einer Strecke: "Strecke 23 (Mitte)"; ohne Nummer wird nichts erfunden
  function streckeText(nr) {
    if (nr === undefined || nr === null || nr < 0) return 'ohne Nummer';
    const s = d.stand.daten.tour_strecken[nr];
    if (!s) return 'ohne Nummer';
    return 'Strecke ' + s[1] + ' (' + s[0] + ')';
  }
  // Nummern eines Abschnitts (Indizes); leer = ohne Nummer
  const nummernAuf = i => kante(i)[3];

  // Gerichtete Abschnitte -> Route im Format von route.js, dazu kanten, ab (Meter je Abschnitt) und nr
  function ausKanten(kanten, eigene) {
    const pts = [], cum = [0], ab = [], stationen = [];
    const byId = new Map(((eigene && eigene.stations) || []).map(s => [s.ril100, s]));
    const station = (i, idx) => {
      const id = d.ids[i], e = byId.get(id), s = knoten(i);
      stationen.push({ ril100: id, name: e ? e.name : s[1], typ: e ? e.typ : (s[4] === 1 ? 'Bf' : null), idx, netz: i });
    };
    kanten.forEach((x, k) => {
      const l = linieIn(x);
      if (!k) { pts.push(l[0]); station(von(x), 0); }
      ab.push(cum[cum.length - 1]);
      // Die Linien enden am Gleispunkt der Betriebsstelle; das Stück bis zum Anfang des nächsten Abschnitts wird gerade verbunden
      const dazu = p => {
        const weit = Geo.dist(pts[pts.length - 1], p);
        if (weit < 0.5) return;
        cum.push(cum[cum.length - 1] + weit);
        pts.push(p);
      };
      if (k) dazu(l[0]);
      const anfang = cum.length - 1;
      for (let j = 1; j < l.length; j++) dazu(l[j]);
      // Meter innerhalb des Abschnitts so strecken, dass seine Länge genau die aus "Tour planen" ist
      // (die vereinfachte Linie ist minimal kürzer; die Punkte selbst bleiben, wo sie sind)
      const gezeichnet = cum[cum.length - 1] - cum[anfang];
      if (gezeichnet > 0) {
        const f = kante(x >> 1)[2] * 1000 / gezeichnet;
        for (let j = anfang + 1; j < cum.length; j++) cum[j] = cum[anfang] + (cum[j] - cum[anfang]) * f;
      }
      station(nach(x), pts.length - 1);
    });
    const route = { pts, cum, total: cum[cum.length - 1], stations: stationen, kanten: kanten.slice(), ab, nr: nummern(kanten), daten: d.stand.daten };   // daten: zu welchem Netz die Kantennummern gehören
    // Jede Betriebsstelle dorthin auf die Linie setzen, wo sie wirklich liegt (nicht ans Ende des Abschnitts)
    let zuletzt = 0;
    stationen.forEach((s, k) => {
      const o = knoten(s.netz), grob = cum[s.idx];
      const p = k && k < stationen.length - 1 ? Route.project(route, o[2], o[3], grob, { from: grob - 900, to: grob + 900 }) : null;
      s.s = Math.max(zuletzt, p && p.off < 500 ? p.s : grob);
      zuletzt = s.s;
      const q = Route.pointAt(route, s.s);
      s.lat = q.lat;
      s.lon = q.lon;
    });
    // Betriebsstellen mit eigenen Daten, die im großen Netz fehlen, an ihrer Stelle einfügen
    d.nurEigene.forEach(e => {
      const p = Route.project(route, e.lat, e.lon, 0);
      if (!p || p.off > EINSCHIEBEN_M) return;
      const k = route.stations.findIndex(s => s.s > p.s);
      if (k <= 0) return;
      route.stations.splice(k, 0, { ril100: e.ril100, name: e.name, typ: e.typ, idx: p.i, s: p.s, lat: p.lat, lon: p.lon });
    });
    route.startId = route.stations[0].ril100;
    route.zielId = route.stations[route.stations.length - 1].ril100;
    route.via = [];
    return route;
  }

  // Route über die Punkte. -> { route } oder { fehler, fehlt: [Namen] }
  function route(punkte, meiden, eigene) {
    const idx = punkte.map(index);
    const fehlt = punkte.filter((p, j) => idx[j] === null).map(p => p.name);
    if (fehlt.length) return { fehler: 'fehlt', fehlt };
    const ohneDoppel = idx.filter((v, j) => !j || v !== idx[j - 1]);
    if (ohneDoppel.length < 2) return { fehler: 'gleich', fehlt: [] };
    const w = weg(ohneDoppel, meiden);
    if (!w.kanten) return { fehler: 'weg', fehlt: w.fehlt.map(i => knoten(i)[1]) };
    const r = ausKanten(w.kanten, eigene);
    r.punkte = ohneDoppel.map(punkt);
    r.via = r.punkte.slice(1, -1).map(p => d.ids[index(p)]);
    return { route: r };
  }

  // ---------- Position im Netz ----------
  // Abschnitte im Umkreis: [{ i, d (Meter), richtung (Grad, a -> b), s (Meter ab a), lat, lon }], nächste zuerst
  function nahe(lat, lon, umkreis) {
    if (!d) return [];
    const rb = umkreis / 111000 + 0.002, rl = rb / Math.max(0.3, Math.cos(lat * Geo.D2R));
    const out = [], k = Math.cos(lat * Geo.D2R), M = Geo.M;
    for (const t of Object.values(d.basis.tour_kacheln)) {
      const b = t.box;          // [Breite min, Länge min, Breite max, Länge max]
      if (lat < b[0] - rb || lat > b[2] + rb || lon < b[1] - rl || lon > b[3] + rl) continue;
      for (const [i] of t.k) {
        const l = linie(i);
        let box = l.box;
        if (!box) {
          box = [Infinity, Infinity, -Infinity, -Infinity];
          l.forEach(p => { if (p[0] < box[0]) box[0] = p[0]; if (p[1] < box[1]) box[1] = p[1]; if (p[0] > box[2]) box[2] = p[0]; if (p[1] > box[3]) box[3] = p[1]; });
          l.box = box;
        }
        if (lat < box[0] - rb || lat > box[2] + rb || lon < box[1] - rl || lon > box[3] + rl) continue;
        let best = null, s = 0;
        for (let j = 1; j < l.length; j++) {
          const a = l[j - 1], c = l[j];
          const ax = (a[1] - lon) * M * k, ay = (a[0] - lat) * M, dx = (c[1] - a[1]) * M * k, dy = (c[0] - a[0]) * M;
          const L = dx * dx + dy * dy, seg = Math.sqrt(L);
          const u = L > 0 ? Math.max(0, Math.min(1, (-ax * dx - ay * dy) / L)) : 0;
          const abstand = Math.hypot(ax + u * dx, ay + u * dy);
          if (!best || abstand < best.d) best = { i, d: abstand, s: s + u * seg, richtung: Geo.bearing(a, c), lat: a[0] + u * (c[0] - a[0]), lon: a[1] + u * (c[1] - a[1]) };
          s += seg;
        }
        if (best && best.d <= umkreis) out.push(best);
      }
    }
    return out.sort((a, b) => a.d - b.d);
  }

  const winkel = (a, b) => { const x = Math.abs(a - b) % 360; return x > 180 ? 360 - x : x; };
  const anfang = x => { const k = kante(x >> 1); return x & 1 ? (k[5] + 180) % 360 : k[4]; };
  const ende = x => { const k = kante(x >> 1); return x & 1 ? (k[4] + 180) % 360 : k[5]; };

  // Fortsetzungen am Ende eines gerichteten Abschnitts, ohne Richtungswechsel
  function weiter(x) {
    const v = nach(x), r = ende(x);
    return d.netz.aus[v].filter(e => e !== (x ^ 1) && winkel(r, anfang(e)) < 60).map(e => ({ d: e, knick: winkel(r, anfang(e)) }));
  }
  // Die naheliegende Fortsetzung: gleiche Nummer, sonst der geradeste Weg. eindeutig = nur eine Wahl oder klar durch die Nummer
  function naechster(x, nr) {
    const alle = weiter(x);
    if (!alle.length) return null;
    const gleich = nr >= 0 ? alle.filter(c => kante(c.d >> 1)[3].includes(nr)) : [];
    const wahl = (gleich.length ? gleich : alle).slice().sort((a, b) => a.knick - b.knick)[0];
    return { d: wahl.d, eindeutig: alle.length === 1 || gleich.length === 1 };
  }

  // Der Linie in Fahrtrichtung folgen. nurEindeutig: an einer unklaren Verzweigung aufhören (für das Weiterschätzen)
  function folgen(x, maxKm, nurEindeutig) {
    const kanten = [x], gesehen = new Set([x >> 1]);
    let km = kante(x >> 1)[2], nr = kante(x >> 1)[3].length ? kante(x >> 1)[3][0] : -1;
    while (km < maxKm) {
      const n = naechster(kanten[kanten.length - 1], nr);
      if (!n || gesehen.has(n.d >> 1) || (nurEindeutig && !n.eindeutig)) break;
      kanten.push(n.d);
      gesehen.add(n.d >> 1);
      km += kante(n.d >> 1)[2];
      const hier = kante(n.d >> 1)[3];
      if (hier.length && !hier.includes(nr)) nr = hier[0];
    }
    return kanten;
  }

  // Nächste Betriebsstelle zu einer Position (für "im Bereich ...")
  function ortBei(lat, lon) {
    let best = null, q = Infinity;
    d.basis.tour_stationen.forEach((s, i) => {
      const x = (s[2] - lat) ** 2 + ((s[3] - lon) * 0.63) ** 2;
      const rang = x * (s[4] === 1 ? 0.25 : 1);    // Bahnhöfe sind als Ortsangabe besser
      if (rang < q) { q = rang; best = i; }
    });
    return best === null ? '' : knoten(best)[1];
  }

  return {
    setzen, bereit, auspacken, zusatzStationen, idVon, istKunstId, punkt, index, punktZuId, weg, route, ausKanten,
    nahe, folgen, weiter, naechster, ortBei, streckeText, nummernAuf, linie, linieIn, von, nach, anfang, ende, winkel,
    knoten, kante,
    daten: () => d && d.stand.daten,
    basis: () => d && d.basis,
    netz: () => d && d.netz,
    stand: () => d && d.stand
  };
})();
