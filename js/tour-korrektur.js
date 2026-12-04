'use strict';
// Handeinträge, Vorschläge und Lücken für "Tour planen". Reine Rechenfunktionen ohne Oberfläche.
// Die Handeinträge sind persönlich, liegen getrennt von tour.json und werden NICHT über Kantennummern gemerkt,
// sondern über die Betriebsstellen an den Enden jedes Abschnitts (Ril 100, Name, Lage). So gelten sie auch nach einem
// Neubau der tour.json. Passt etwas nicht mehr, wird nichts gelöscht, sondern angezeigt.

const KORREKTUR_FORMAT = 'tf-helfer-korrekturen';
const VORSCHLAG_MAX_KM = 10;     // längere Lücken bekommen keinen Vorschlag
const VORSCHLAG_MIN_KM = 0.15;   // winzige Stücke zeigt die Liste ohnehin nicht (siehe TourNetz.zeilen)
const REGIONEN = ['Nord', 'Ost', 'Südost', 'Süd', 'Südwest', 'West', 'Mitte'];

const TourKorrektur = (() => {
  const leer = () => ({ format: KORREKTUR_FORMAT, format_version: 1, eintraege: [] });
  const istKorrekturen = o => !!o && o.format === KORREKTUR_FORMAT && o.format_version === 1 && Array.isArray(o.eintraege) &&
    o.eintraege.every(e => e && typeof e.id === 'string' && typeof e.nr === 'string' && Array.isArray(e.abschnitte) &&
      e.abschnitte.every(x => x && x.a && x.b));

  const abstandKm = (a, b) => Math.hypot((a[0] - b[0]) * 111.2, (a[1] - b[1]) * 111.2 * Math.cos(a[0] * Math.PI / 180));
  const stelle = (daten, i) => { const s = daten.tour_stationen[i]; return { ril: s[0], name: s[1], lat: s[2], lon: s[3] }; };
  const abschnitt = (daten, i) => { const k = daten.tour_kanten[i]; return { a: stelle(daten, k[0]), b: stelle(daten, k[1]), km: k[2] }; };

  // Nachschlagen: Betriebsstelle zu den gemerkten Merkmalen. Nichts wird geraten: Ril 100 in der Nähe, sonst
  // derselbe Name höchstens 1 km entfernt, sonst ein Punkt an genau derselben Stelle (50 m).
  function finder(daten) {
    const nachRil = new Map(), nachName = new Map(), raster = new Map(), kante = new Map();
    const dazu = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
    daten.tour_stationen.forEach((s, i) => {
      if (s[0]) dazu(nachRil, s[0], i);
      dazu(nachName, s[1], i);
      dazu(raster, Math.round(s[2] * 100) + ':' + Math.round(s[3] * 100), i);
    });
    daten.tour_kanten.forEach((k, i) => kante.set(Math.min(k[0], k[1]) + '-' + Math.max(k[0], k[1]), i));
    const naechste = (liste, r, grenze) => {
      let best = null, d = grenze;
      (liste || []).forEach(i => { const s = daten.tour_stationen[i]; const x = abstandKm([r.lat, r.lon], [s[2], s[3]]); if (x <= d) { d = x; best = i; } });
      return best;
    };
    return {
      station(r) {
        let i = r.ril ? naechste(nachRil.get(r.ril), r, 3) : null;
        if (i === null) i = naechste(nachName.get(r.name), r, 1);
        if (i === null) i = naechste(raster.get(Math.round(r.lat * 100) + ':' + Math.round(r.lon * 100)), r, 0.05);
        return i;
      },
      kante: (a, b) => { const i = kante.get(Math.min(a, b) + '-' + Math.max(a, b)); return i === undefined ? null : i; }
    };
  }

  // Welche Kanten meint ein gemerkter Abschnitt heute? -> Liste oder null
  function zuKanten(netz, f, x) {
    const a = f.station(x.a), b = f.station(x.b);
    if (a === null || b === null || a === b) return null;
    const direkt = f.kante(a, b);
    if (direkt !== null) return [direkt];
    // Dazwischen ist z. B. eine neue Betriebsstelle: nur ein Weg mit fast derselben Länge zählt
    const w = TourNetz.weg(netz, [a, b]);
    if (!w.kanten || Math.abs(TourNetz.km(netz, w.kanten) - x.km) > Math.max(0.5, x.km * 0.2)) return null;
    return w.kanten.map(d => d >> 1);
  }

  // Streckenindex zu Nummer und Region: eine vorhandene Strecke, sonst eine neue (nur im Speicher)
  function streckeIndex(strecken, nr, region) {
    let i = strecken.findIndex(s => s[1] === nr && s[0].split('/').includes(region));
    if (i < 0) { strecken.push([region, nr, 0, '']); i = strecken.length - 1; }
    return i;
  }

  // Handeinträge auf die Daten legen. Die Grunddaten bleiben unverändert.
  // -> { daten, netz, manuell: Map Kante -> Eintrag, abgelehnt: Map Kante -> Set Streckenindex,
  //      stand: Map id -> { art: 'ok' | 'teil' | 'weg', kanten: [] } }
  function anwenden(basis, korrekturen) {
    const grund = TourNetz.bauen(basis), f = finder(basis);
    const strecken = basis.tour_strecken.slice(), kanten = basis.tour_kanten.slice();
    const manuell = new Map(), abgelehnt = new Map(), stand = new Map();
    for (const e of (korrekturen ? korrekturen.eintraege : [])) {
      const gefunden = [];
      let fehlt = 0;
      e.abschnitte.forEach(x => {
        const k = zuKanten(grund, f, x);
        if (k) gefunden.push(...k); else fehlt++;
      });
      stand.set(e.id, { art: !gefunden.length ? 'weg' : fehlt ? 'teil' : 'ok', fehlt, kanten: gefunden });
      if (!gefunden.length) continue;
      const idx = streckeIndex(strecken, e.nr, e.region);
      gefunden.forEach(i => {
        if (e.art === 'ablehnung') {
          if (!abgelehnt.has(i)) abgelehnt.set(i, new Set());
          abgelehnt.get(i).add(idx);
        } else manuell.set(i, e);
      });
    }
    manuell.forEach((e, i) => {      // Handeintrag geht vor der automatischen Nummer
      const k = basis.tour_kanten[i].slice();
      const idx = streckeIndex(strecken, e.nr, e.region);
      if (e.verbergen) {
        // Alle anderen Nummern des Abschnitts bleiben als "auch", außer den ausdrücklich ausgeblendeten
        const weg = new Set(e.verbergen.map(v => strecken.findIndex(s => s[1] === v.nr && s[0].split('/').includes(v.region))));
        k[6] = [...new Set(k[3].concat(k[6] || []))].filter(x => x !== idx && !weg.has(x));
      } else k[6] = (k[6] || []).filter(x => x !== idx);
      k[3] = [idx];
      if (e.sfs === true || e.sfs === false) k[9] = e.sfs ? 1 : 0;
      kanten[i] = k;
    });
    const daten = Object.assign({}, basis, { tour_strecken: strecken, tour_kanten: kanten });
    const netz = TourNetz.bauen(daten);
    netz.art = d => (manuell.has(d >> 1) ? 'manuell' : '');
    return { daten, netz, manuell, abgelehnt, stand };
  }

  const ohneNummer = (daten, i) => daten.tour_kanten[i][3].length === 0;

  // Vorschläge auf einem Weg: eine zusammenhängende Kette ohne Nummer (in geladenen Regionen, höchstens VORSCHLAG_MAX_KM),
  // vor und hinter der auf dem Weg dieselbe Strecke liegt. Liefert nur Vorschläge, übernimmt nichts.
  // -> [{ von, bis (Positionen im Weg, bis ausschließlich), kanten, nr (Streckenindex), km }]
  function vorschlaege(stand, weg) {
    const daten = stand.daten, k = d => daten.tour_kanten[d >> 1], out = [];
    for (let i = 0; i < weg.length;) {
      if (!ohneNummer(daten, weg[i] >> 1)) { i++; continue; }
      let j = i;
      while (j < weg.length && ohneNummer(daten, weg[j] >> 1)) j++;
      const teil = weg.slice(i, j);
      const km = teil.reduce((s, d) => s + k(d)[2], 0);
      if (i > 0 && j < weg.length && km >= VORSCHLAG_MIN_KM && km <= VORSCHLAG_MAX_KM && teil.every(d => k(d)[7] !== 0)) {
        const gemeinsam = k(weg[i - 1])[3].filter(x => k(weg[j])[3].includes(x))
          .filter(x => !teil.some(d => stand.abgelehnt.has(d >> 1) && stand.abgelehnt.get(d >> 1).has(x)));
        if (gemeinsam.length) {
          const nr = gemeinsam.reduce((best, x) => (daten.tour_strecken[x][2] > daten.tour_strecken[best][2] ? x : best));
          out.push({ von: i, bis: j, kanten: teil, nr, km });
        }
      }
      i = j;
    }
    return out;
  }

  // Netz für einen Weg, in dem die Vorschläge wie eine Nummer wirken (nur für die Anzeige dieses Wegs)
  function mitVorschlaegen(stand, liste) {
    if (!liste.length) return stand.netz;
    const kanten = stand.daten.tour_kanten.slice(), vor = new Set();
    liste.forEach(v => v.kanten.forEach(d => {
      const k = kanten[d >> 1].slice();
      k[3] = [v.nr];
      k[6] = (k[6] || []).filter(x => x !== v.nr);
      kanten[d >> 1] = k;
      vor.add(d >> 1);
    }));
    const netz = TourNetz.bauen(Object.assign({}, stand.daten, { tour_kanten: kanten }));
    netz.art = d => (vor.has(d >> 1) ? 'vorschlag' : stand.netz.art(d));
    return netz;
  }

  // Lücken: Ketten von Abschnitten ohne Nummer in geladenen Regionen (dieselbe Aufteilung wie tools/tour_luecken.py)
  function luecken(stand) {
    const daten = stand.daten, K = daten.tour_kanten;
    const an = new Map(), nummernAn = new Map(), offen = [];
    K.forEach((k, i) => {
      if (k[3].length) {
        [k[0], k[1]].forEach(v => { if (!nummernAn.has(v)) nummernAn.set(v, new Set()); k[3].forEach(x => nummernAn.get(v).add(x)); });
      } else if (k[7] !== 0) {
        offen.push(i);
        [k[0], k[1]].forEach(v => { if (!an.has(v)) an.set(v, []); an.get(v).push(i); });
      }
    });
    const ende = v => an.get(v).length !== 2 || nummernAn.has(v);
    const benutzt = new Set(), out = [];
    const lauf = (start, erste) => {
      let v = start, i = erste;
      const gerichtet = [];
      for (;;) {
        benutzt.add(i);
        const vor = K[i][0] === v ? 0 : 1;
        gerichtet.push(2 * i + vor);
        v = K[i][vor ? 0 : 1];
        if (ende(v)) break;
        const weiter = an.get(v).find(x => !benutzt.has(x));
        if (weiter === undefined) break;
        i = weiter;
      }
      const km = gerichtet.reduce((s, d) => s + K[d >> 1][2], 0);
      const haupt = gerichtet.reduce((s, d) => s + (K[d >> 1][8] === 1 ? K[d >> 1][2] : 0), 0);
      const angrenzend = new Set([...(nummernAn.get(start) || []), ...(nummernAn.get(v) || [])]);
      out.push({ kanten: gerichtet, von: start, nach: v, km, haupt: haupt >= 0.5 * km, angrenzend: [...angrenzend] });
    };
    [...an.keys()].sort((a, b) => a - b).forEach(v => {
      if (ende(v)) an.get(v).forEach(i => { if (!benutzt.has(i)) lauf(v, i); });
    });
    offen.forEach(i => { if (!benutzt.has(i)) lauf(K[i][0], i); });      // Ringe ohne Endpunkt
    return out.sort((a, b) => b.km - a.km);
  }
  const hatHauptbahnAngabe = daten => daten.tour_kanten.length > 0 && daten.tour_kanten[0].length > 8;

  // ---------- Bereich eines Handeintrags ----------
  // Stationen eines zusammenhängenden Wegs in Reihenfolge (eine mehr als Kanten)
  const wegStationen = (daten, weg) => weg.map(d => daten.tour_kanten[d >> 1][d & 1 ? 1 : 0]).concat(weg.length ? [daten.tour_kanten[weg[weg.length - 1] >> 1][weg[weg.length - 1] & 1 ? 0 : 1]] : []);

  // art 'abschnitt': nur die Kante an Position pos; 'luecke': alle zusammenhängenden ohne Nummer um pos
  // (bis zur nächsten Betriebsstelle, an der wieder eine Nummer liegt); 'zwischen': von Station s1 bis s2 (Positionen)
  // frei(i): darf diese Kante ohne Weiteres geändert werden (ohne automatische Nummer)?
  function bereich(weg, art, opt, frei) {
    if (art === 'abschnitt') return [weg[opt.pos] >> 1];
    if (art === 'luecke') {
      let a = opt.pos, b = opt.pos;
      while (a > 0 && frei(weg[a - 1] >> 1)) a--;
      while (b + 1 < weg.length && frei(weg[b + 1] >> 1)) b++;
      return weg.slice(a, b + 1).map(d => d >> 1);
    }
    const von = Math.min(opt.s1, opt.s2), bis = Math.max(opt.s1, opt.s2);
    return weg.slice(von, bis).map(d => d >> 1).filter(i => opt.alles || frei(i));
  }

  const neueId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);

  // Neuen oder geänderten Eintrag aufnehmen. Ältere Handeinträge verlieren die Abschnitte, die der neue übernimmt;
  // bleibt ihnen nichts, fallen sie weg. standJetzt: Ergebnis von anwenden() für die bisherige Liste.
  function aufnehmen(korrekturen, standJetzt, basis, eintrag, kanten) {
    const neu = new Set(kanten), f = finder(basis), grund = TourNetz.bauen(basis);
    const rest = [];
    for (const e of korrekturen.eintraege) {
      if (e.id === eintrag.id) continue;
      if (e.art === eintrag.art && standJetzt.stand.get(e.id)) {
        const abschnitte = [];
        let geaendert = false;
        e.abschnitte.forEach(x => {
          const k = zuKanten(grund, f, x);
          if (!k || !k.some(i => neu.has(i))) { abschnitte.push(x); return; }
          geaendert = true;
          k.filter(i => !neu.has(i)).forEach(i => abschnitte.push(abschnitt(basis, i)));
        });
        if (geaendert && !abschnitte.length) continue;
        rest.push(geaendert ? Object.assign({}, e, { abschnitte }) : e);
      } else rest.push(e);
    }
    rest.push(eintrag);
    return Object.assign({}, korrekturen, { eintraege: rest });
  }

  // Enden eines Eintrags (für die Liste "Korrekturen"): Betriebsstellen, die nur einmal vorkommen
  function enden(e) {
    const zahl = new Map(), namen = new Map();
    e.abschnitte.forEach(x => [x.a, x.b].forEach(s => { const k = s.ril || s.name; zahl.set(k, (zahl.get(k) || 0) + 1); namen.set(k, s.name); }));
    const einzeln = [...zahl].filter(([, n]) => n === 1).map(([k]) => namen.get(k));
    const km = e.abschnitte.reduce((s, x) => s + (x.km || 0), 0);
    if (einzeln.length >= 2) return { von: einzeln[0], nach: einzeln[einzeln.length - 1], km };
    return { von: e.abschnitte[0] ? e.abschnitte[0].a.name : '', nach: e.abschnitte[0] ? e.abschnitte[e.abschnitte.length - 1].b.name : '', km };
  }

  return { stelle, leer, istKorrekturen, anwenden, vorschlaege, mitVorschlaegen, luecken, hatHauptbahnAngabe, wegStationen, bereich, aufnehmen, abschnitt, neueId, enden, finder };
})();
