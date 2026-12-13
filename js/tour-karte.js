'use strict';
// Karte der Seite "Tour planen": Gleisnetz von ganz Deutschland, Streckennummern, Betriebsstellen und die geplante Tour.
// Norden oben. Ein Finger (oder Maus) verschiebt, zwei Finger zoomen, Mausrad zoomt, Tasten + und −.
// Gezeichnet wird nur, was im Ausschnitt liegt: bei kleinem Maßstab die groben Linien, beim Heranzoomen die feinen
// Linien der sichtbaren Kacheln (sie werden erst dann ausgepackt).

const TourKarte = (() => {
  const KX = Math.cos(51 * Math.PI / 180);   // ein Grad Länge im Verhältnis zu einem Grad Breite
  const KM = 111.2;                          // km je Grad Breite
  const S_MAX = 330000;                      // stärkstes Heranzoomen (etwa 3 Pixel je Meter)
  const FEIN_AB = 3;                         // ab so vielen Pixeln je km die feinen Linien
  const NUMMERN_AB = 3;                      // ab hier Nummern an den Strecken
  const FARBEN_HELL = ['#c4122f', '#0b63ce', '#0f7a2e', '#7b27c9', '#b85200', '#007482', '#ab0077', '#7a5c00', '#3a3ab8', '#8a3b12', '#4d6b00', '#a0186a'];
  const FARBEN_DUNKEL = ['#ff6b7d', '#5db0ff', '#5fd383', '#c58bff', '#ffa04d', '#3fd0de', '#ff75c8', '#e6c34a', '#9a9bff', '#e8956a', '#b3d64a', '#ff8fb5'];

  // "Encoded Polyline" -> Float32Array [x0, y0, x1, y1, ...] in Weltkoordinaten (x = Länge * KX, y = -Breite)
  function auspacken(s) {
    const out = [];
    let i = 0, lat = 0, lon = 0;
    const zahl = () => {
      let wert = 0, schub = 0, b;
      do { b = s.charCodeAt(i++) - 63; wert |= (b & 31) << schub; schub += 5; } while (b >= 32);
      return wert & 1 ? ~(wert >> 1) : wert >> 1;
    };
    while (i < s.length) {
      lat += zahl();
      lon += zahl();
      out.push(lon / 1e5 * KX, -lat / 1e5);
    }
    return new Float32Array(out);
  }
  function linie(a) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < a.length; i += 2) {
      if (a[i] < x0) x0 = a[i]; if (a[i] > x1) x1 = a[i];
      if (a[i + 1] < y0) y0 = a[i + 1]; if (a[i + 1] > y1) y1 = a[i + 1];
    }
    return { a, x0, x1, y0, y1 };
  }
  // Feste Farbe je Strecke (aus Büchern und Nummer berechnet, bleibt auch nach einem Neubau der Datei gleich)
  function farbIndex(text) {
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
    return h % FARBEN_HELL.length;
  }

  function create(canvas, optionen) {
    const ctx = canvas.getContext('2d');
    const st = { w: 0, h: 0, dpr: 1, cx: 10.4 * KX, cy: -51.2, s: 90, daten: null, route: null, aktiv: -1, anfrage: 0, bewegt: false, ruheZeit: 0,
      manuell: new Set(), luecken: false, vorschau: [] };
    let kanten = [], extra = [], stationen = [], reihenfolge = [], hauptNr = [], kachelVon = new Map(), fein = new Map(), grenzen = [];
    let sichtbar = [];       // gezeichnete Betriebsstellen (für das Antippen): [x, y, Index]
    let routeBild = [];      // gezeichnete Tour: je Zeile Bildschirmpunkte (für das Antippen)
    let routeKante = [];     // und je Punkt die gerichtete Kante, zu der er gehört
    // Farbe einer Kante: von ihren Nummern die insgesamt längste Strecke
    const hauptNummern = daten => daten.tour_kanten.map(k => k[3].reduce((best, x) => (best < 0 || daten.tour_strecken[x][2] > daten.tour_strecken[best][2] ? x : best), -1));
    // Handeinträge geändert: gleiche Geometrie, andere Nummern (Ansicht bleibt)
    function setzeAenderungen(daten, manuell) {
      st.daten = daten;
      st.manuell = new Set(manuell);
      hauptNr = hauptNummern(daten);
      anfordern();
    }
    const letzteZeiten = [], schnellZeiten = [];
    // Während einer Geste wird nur das zuletzt gezeichnete Bild verschoben und gedehnt (sehr schnell). Neu gezeichnet wird,
    // wenn die Bewegung kurz ruht, und zwischendurch, wenn sich der Ausschnitt schon weit entfernt hat.
    const bildPuffer = document.createElement('canvas');
    let aufnahme = null;     // Ansicht, zu der der Puffer gehört
    let zuletztVoll = 0, vollDauer = 0;

    function setzeDaten(daten) {
      st.daten = daten;
      kanten = daten.tour_linien.map(s => linie(auspacken(s)));
      extra = (daten.tour_extra || []).map(s => linie(auspacken(s)));
      stationen = daten.tour_stationen.map(s => ({ x: s[3] * KX, y: -s[2], name: s[1], rang: s[5], grad: 0 }));
      daten.tour_kanten.forEach(k => { stationen[k[0]].grad++; stationen[k[1]].grad++; });
      reihenfolge = stationen.map((_, i) => i).sort((a, b) => stationen[b].rang - stationen[a].rang || stationen[b].grad - stationen[a].grad);
      hauptNr = hauptNummern(daten);
      st.manuell = new Set();
      st.vorschau = [];
      st.route = null;      // alte Kantennummern gelten nicht mehr
      st.punkte = [];
      st.aktiv = -1;
      aufnahme = null;
      kachelVon = new Map();
      fein = new Map();
      Object.entries(daten.tour_kacheln).forEach(([name, t]) => t.k.forEach(([i]) => kachelVon.set(i, name)));
      anfordern();
    }
    // Grenzen aus der Hintergrundkarte (nur zur Orientierung)
    function setzeHintergrund(d) {
      const E = d.einheit || 0.001;
      const linien = liste => (liste || []).map(flat => {
        const a = new Float32Array(flat.length);
        let lon = 0, lat = 0;
        for (let i = 0; i < flat.length; i += 2) {
          lon += flat[i]; lat += flat[i + 1];
          a[i] = lon * E * KX; a[i + 1] = -lat * E;
        }
        return linie(a);
      });
      grenzen = [{ l: linien(d.laender), a: 0.2, b: 1 }, { l: linien(d.kueste), a: 0.3, b: 1.2 }, { l: linien(d.deutschland), a: 0.34, b: 1.5 }];
      anfordern();
    }
    function kachel(name) {
      let t = fein.get(name);
      if (!t) {
        const roh = st.daten.tour_kacheln[name];
        t = { k: new Map(roh.k.map(([i, s]) => [i, linie(auspacken(s))])), x: roh.x.map(s => linie(auspacken(s))) };
        fein.set(name, t);
      }
      return t;
    }
    const feineKante = i => { const n = kachelVon.get(i); return n ? kachel(n).k.get(i) : kanten[i]; };

    // ---------- Ansicht ----------
    const pxJeKm = () => st.s / KM;
    const bild = (x, y) => [(x - st.cx) * st.s + st.w / 2, (y - st.cy) * st.s + st.h / 2];
    const welt = (px, py) => [(px - st.w / 2) / st.s + st.cx, (py - st.h / 2) / st.s + st.cy];
    function sMin() { return Math.max(20, Math.min(st.w / (10.5 * KX), st.h / 9) * 0.7); }
    const klemmen = s => Math.max(sMin(), Math.min(S_MAX, s));
    function zoom(faktor, px, py, geste) {
      if (px === undefined) { px = st.w / 2; py = st.h / 2; }
      const vorher = welt(px, py);
      st.s = klemmen(st.s * faktor);
      st.cx = vorher[0] - (px - st.w / 2) / st.s;
      st.cy = vorher[1] - (py - st.h / 2) / st.s;
      if (geste) inBewegung(); else anfordern();
    }
    function schieben(dx, dy, geste) { st.cx -= dx / st.s; st.cy -= dy / st.s; if (geste) inBewegung(); else anfordern(); }
    function inBewegung() {
      clearTimeout(st.ruheZeit);
      st.ruheZeit = setTimeout(() => { st.bewegt = false; anfordern(); }, 130);
      st.bewegt = true;
      anfordern();
    }
    // Reicht das verschobene Bild noch? Sonst (weit weg, stark gezoomt) während der Geste einmal neu zeichnen
    function bildReicht() {
      if (!aufnahme || aufnahme.w !== st.w || aufnahme.h !== st.h) return false;
      const k = st.s / aufnahme.s, dx = Math.abs(aufnahme.cx - st.cx) * st.s, dy = Math.abs(aufnahme.cy - st.cy) * st.s;
      const weit = k > 1.8 || k < 0.6 || dx > st.w * 0.45 || dy > st.h * 0.45;
      return !weit || performance.now() - zuletztVoll < Math.max(350, vollDauer * 6);
    }
    function schnellZeichnen() {
      const t0 = performance.now();
      const c = farben();
      ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
      ctx.fillStyle = c.mapbg;
      ctx.fillRect(0, 0, st.w, st.h);
      const k = st.s / aufnahme.s;
      ctx.drawImage(bildPuffer, st.w / 2 * (1 - k) + (aufnahme.cx - st.cx) * st.s, st.h / 2 * (1 - k) + (aufnahme.cy - st.cy) * st.s, st.w * k, st.h * k);
      massstab(c);
      if (optionen.gezeichnet) optionen.gezeichnet();
      schnellZeiten.push(performance.now() - t0);
      if (schnellZeiten.length > 200) schnellZeiten.shift();
    }
    function zeigeBox(x0, y0, x1, y1, mindestKm) {
      const mind = (mindestKm || 3) / KM;
      const bx = Math.max(x1 - x0, mind), by = Math.max(y1 - y0, mind);
      st.cx = (x0 + x1) / 2;
      st.cy = (y0 + y1) / 2;
      // Rand für die Beschriftungen an Start und Ziel
      st.s = klemmen(Math.min((st.w - Math.min(140, st.w * 0.28)) / bx, (st.h - 90) / by));
      anfordern();
    }
    function deutschland() { zeigeBox(5.9 * KX, -55.05, 15.05 * KX, -47.25); }
    function zeigeStation(i) {
      const p = stationen[i];
      st.cx = p.x; st.cy = p.y;
      if (pxJeKm() < 12) st.s = klemmen(14 * KM);
      anfordern();
    }
    function zeigeKanten(gerichtet) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      gerichtet.forEach(d => { const l = feineKante(d >> 1); x0 = Math.min(x0, l.x0); x1 = Math.max(x1, l.x1); y0 = Math.min(y0, l.y0); y1 = Math.max(y1, l.y1); });
      if (x0 < Infinity) zeigeBox(x0, y0, x1, y1);
    }

    // ---------- Zeichnen ----------
    function anfordern() {
      if (!st.anfrage) st.anfrage = requestAnimationFrame(() => { st.anfrage = 0; if (st.bewegt && bildReicht()) schnellZeichnen(); else zeichnen(); });
    }

    function farben() {
      const cs = getComputedStyle(document.documentElement);
      const g = n => cs.getPropertyValue(n).trim();
      const dunkel = g('--dunkel') === '1';
      return { mapbg: g('--mapbg'), tx: g('--tx'), mut: g('--mut'), panel: g('--panel'), netz: g('--netz'), route: g('--route'), dunkel, strecke: dunkel ? FARBEN_DUNKEL : FARBEN_HELL };
    }
    const streckenFarbe = (c, nr) => { const s = st.daten.tour_strecken[nr]; return c.strecke[farbIndex(s[0] + '|' + s[1])]; };
    function mischen(a, b, t) {
      const h = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16));
      const p = h(a), q = h(b);
      return 'rgb(' + p.map((v, i) => Math.round(v + (q[i] - v) * t)).join(',') + ')';
    }

    // Linie in den Pfad aufnehmen; Punkte, die näher als 1,2 Pixel am vorigen liegen, werden übersprungen
    function inPfad(pfad, l) {
      const a = l.a, s = st.s, ox = st.w / 2 - st.cx * s, oy = st.h / 2 - st.cy * s;
      let vx = a[0] * s + ox, vy = a[1] * s + oy;
      pfad.moveTo(vx, vy);
      const n = a.length;
      for (let i = 2; i < n; i += 2) {
        const x = a[i] * s + ox, y = a[i + 1] * s + oy;
        if (i < n - 2 && Math.abs(x - vx) < 1.2 && Math.abs(y - vy) < 1.2) continue;
        pfad.lineTo(x, y);
        vx = x; vy = y;
      }
    }

    // Viele kleine Pfade statt eines riesigen: so zeichnet der Browser deutlich schneller
    const JE_PFAD = 40;
    function sammler() {
      const pfade = [];
      let n = JE_PFAD;
      return {
        nimm(l) { if (n >= JE_PFAD) { pfade.push(new Path2D()); n = 0; } n++; inPfad(pfade[pfade.length - 1], l); },
        zeichne() { pfade.forEach(p => ctx.stroke(p)); }
      };
    }

    // Rahmen von Beschriftungen, damit sie sich nicht überdecken
    function platzSammler() {
      const raster = new Map();
      const zellen = r => {
        const out = [];
        for (let i = Math.floor(r[0] / 80); i <= Math.floor(r[2] / 80); i++) for (let j = Math.floor(r[1] / 40); j <= Math.floor(r[3] / 40); j++) out.push(i + ':' + j);
        return out;
      };
      return {
        frei(r) { return !zellen(r).some(z => (raster.get(z) || []).some(o => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1])); },
        belege(r) { zellen(r).forEach(z => { if (!raster.has(z)) raster.set(z, []); raster.get(z).push(r); }); }
      };
    }

    function schild(c, text, x, y, farbe, platz, fett) {
      ctx.font = (fett ? '700 14px ' : '700 12px ') + 'system-ui, sans-serif';
      const w = ctx.measureText(text).width + 10, h = fett ? 22 : 18;
      const r = [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
      if (platz && !platz.frei(r)) return false;
      if (platz) platz.belege(r);
      ctx.fillStyle = c.panel;
      ctx.fillRect(r[0], r[1], w, h);
      ctx.strokeStyle = farbe;
      ctx.lineWidth = fett ? 3 : 2;
      ctx.strokeRect(r[0], r[1], w, h);
      ctx.fillStyle = c.tx;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x, y + 0.5);
      return true;
    }

    function zeichnen() {
      if (!st.w || !st.h) return;
      const t0 = performance.now();
      const c = farben();
      ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
      ctx.setLineDash([]);
      ctx.fillStyle = c.mapbg;
      ctx.fillRect(0, 0, st.w, st.h);
      if (!st.daten) return;
      const ppk = pxJeKm();
      const [x0, y0] = welt(-30, -30), [x1, y1] = welt(st.w + 30, st.h + 30);
      const drin = l => l.x1 >= x0 && l.x0 <= x1 && l.y1 >= y0 && l.y0 <= y1;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      grenzen.forEach(g => {
        const p = new Path2D();
        g.l.forEach(l => { if (drin(l)) inPfad(p, l); });
        ctx.strokeStyle = mischen(c.mapbg, c.tx, g.a);
        ctx.lineWidth = g.b;
        ctx.stroke(p);
      });

      // Netz: grau (geladene Region), grau gestrichelt (Region nicht geladen), farbig (mit Streckennummer)
      const istFein = ppk >= FEIN_AB;
      const feineSicht = new Map();
      let zusatz = extra;
      if (istFein) {
        zusatz = [];
        for (const [name, t] of Object.entries(st.daten.tour_kacheln)) {
          const b = t.box;       // [Breite min, Länge min, Breite max, Länge max]
          if (b[3] * KX < x0 || b[1] * KX > x1 || -b[0] < y0 || -b[2] > y1) continue;
          const k = kachel(name);
          k.k.forEach((l, i) => feineSicht.set(i, l));
          k.x.forEach(l => zusatz.push(l));
        }
      }
      const grau = sammler(), offen = sammler(), rot = sammler(), jeFarbe = new Map();
      const nummerSicht = [], handSicht = [];
      zusatz.forEach(l => { if (drin(l)) grau.nimm(l); });
      const nimm = (i, l) => {
        if (!drin(l)) return;
        const nr = hauptNr[i];
        if (nr >= 0) {
          const f = streckenFarbe(c, nr);
          if (!jeFarbe.has(f)) jeFarbe.set(f, sammler());
          jeFarbe.get(f).nimm(l);
          if (st.manuell.has(i)) handSicht.push([nr, l, f]); else nummerSicht.push([nr, l, f]);
        } else if (st.daten.tour_kanten[i][7]) (st.luecken ? rot : grau).nimm(l);
        else offen.nimm(l);
      };
      if (istFein) feineSicht.forEach((l, i) => nimm(i, l));
      else for (let i = 0; i < kanten.length; i++) nimm(i, kanten[i]);
      const breit = ppk < 1.5 ? 1 : ppk < 6 ? 1.4 : 2;
      // runde Enden und Ecken kosten bei Tausenden Linien viel Zeit; beim dünnen Netz sieht man sie nicht
      ctx.lineJoin = 'bevel';
      ctx.lineCap = 'butt';
      ctx.strokeStyle = c.netz;
      ctx.lineWidth = breit;
      grau.zeichne();
      if (ppk >= 2) ctx.setLineDash([6, 5]);
      offen.zeichne();
      ctx.setLineDash([]);
      ctx.lineWidth = breit + 0.8;
      if (st.route) ctx.globalAlpha = 0.65;
      if (st.luecken) ctx.globalAlpha = 0.35;      // Nummern treten zurück, damit die roten Lücken auffallen
      jeFarbe.forEach((p, f) => { ctx.strokeStyle = f; p.zeichne(); });
      ctx.globalAlpha = 1;
      if (st.luecken) { ctx.strokeStyle = rotton(c); ctx.lineWidth = breit + 1.2; rot.zeichne(); }
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      const platz = platzSammler();
      // reservierte Ecken: Lücken-Tasten links oben, Zoomtasten rechts oben, Quellenangabe rechts unten, Maßstab links unten
      platz.belege([0, 0, st.luecken ? 190 : optionen.kopf || 110, 58]);
      platz.belege([st.w - 66, 0, st.w, 180]);
      platz.belege([st.w - 220, st.h - 24, st.w, st.h]);
      platz.belege([0, st.h - 40, 140, st.h]);

      // ---------- Tour ----------
      routeBild = [];
      routeKante = [];
      const routenSchilder = [];
      if (st.route) {
        st.route.zeilen.forEach((z, zi) => {
          const punkte = [], zu = [];
          z.kanten.forEach(d => {
            const a = feineKante(d >> 1).a, n = a.length / 2;
            for (let j = 0; j < n; j++) {
              const q = d & 1 ? n - 1 - j : j;
              punkte.push(bild(a[2 * q], a[2 * q + 1]));
              zu.push(d);
            }
          });
          routeBild[zi] = punkte;
          routeKante[zi] = zu;
        });
        const zug = pts => { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke(); };
        if (st.aktiv >= 0 && routeBild[st.aktiv]) {      // hervorgehobener Abschnitt: breiter Schein
          ctx.strokeStyle = c.dunkel ? '#ffe14d' : '#ffb800';
          ctx.lineWidth = 21;
          zug(routeBild[st.aktiv]);
        }
        ctx.strokeStyle = c.tx;
        ctx.lineWidth = 11;
        routeBild.forEach(zug);
        const strichel = (pts, farbe, muster, breite) => {
          ctx.strokeStyle = farbe;
          ctx.lineWidth = breite;
          ctx.setLineDash(muster);
          ctx.lineCap = 'butt';
          zug(pts);
          ctx.setLineDash([]);
          ctx.lineCap = 'round';
        };
        st.route.zeilen.forEach((z, zi) => {
          const vorschlag = z.art === 'vorschlag';
          ctx.strokeStyle = z.nr >= 0 && !vorschlag ? streckenFarbe(c, z.nr) : c.mapbg;
          ctx.lineWidth = 7;
          zug(routeBild[zi]);
          if (vorschlag) strichel(routeBild[zi], streckenFarbe(c, z.nr), [12, 8], 7);      // Vorschlag: gestrichelt in der Farbe der Nummer
          else if (z.nr < 0) {                             // ohne Nummer: grau gestrichelt, im Modus "Lücken" rot
            const geladen = z.kanten.some(d => st.daten.tour_kanten[d >> 1][7] !== 0);
            strichel(routeBild[zi], st.luecken && geladen ? rotton(c) : c.mut, [10, 8], 7);
          }
          if (z.art === 'manuell') strichel(routeBild[zi], c.tx, [3, 11], 3);              // Handeintrag: Punktreihe in der Mitte
        });
        // Beschriftung je Abschnitt in der Mitte seines sichtbaren Teils
        st.route.zeilen.forEach((z, zi) => {
          if (!z.schild) return;
          const innen = routeBild[zi].filter(p => p[0] > 20 && p[0] < st.w - 20 && p[1] > 20 && p[1] < st.h - 20);
          if (!innen.length) return;
          routenSchilder.push({ zi, innen, text: z.schild, farbe: z.nr >= 0 ? streckenFarbe(c, z.nr) : c.mut });
        });
      }

      // ---------- Vorschau: welche Abschnitte ein Handeintrag betrifft ----------
      if (st.vorschau.length) {
        ctx.save();
        ctx.globalAlpha = 0.6;
        ctx.strokeStyle = c.dunkel ? '#ff4df0' : '#e000c0';
        ctx.lineWidth = 15;
        st.vorschau.forEach(i => {
          const a = feineKante(i).a;
          ctx.beginPath();
          for (let j = 0; j < a.length; j += 2) { const q = bild(a[j], a[j + 1]); if (j) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); }
          ctx.stroke();
        });
        ctx.restore();
      }

      // ---------- Punkte der Tour (immer sichtbar) ----------
      const punktSchilder = [];
      const inTour = new Set();
      (st.route ? st.route.punkte : st.punkte || []).forEach(p => {
        inTour.add(p.station);
        const [x, y] = bild(stationen[p.station].x, stationen[p.station].y);
        punktSchilder.push({ x, y, kurz: p.kurz, name: stationen[p.station].name, station: p.station });
        platz.belege([x - 14, y - 14, x + 14, y + 14]);
      });

      // ---------- Betriebsstellen ----------
      sichtbar = [];
      const minRang = ppk < 1.6 ? 3 : ppk < 4 ? 2 : ppk < 9 ? 1 : 0;
      const sicht = [];
      for (const i of reihenfolge) {
        const s = stationen[i];
        if (s.rang < minRang) continue;
        if (s.x < x0 || s.x > x1 || s.y < y0 || s.y > y1) continue;
        const [x, y] = bild(s.x, s.y);
        sicht.push([i, x, y]);
        sichtbar.push([x, y, i]);
      }
      ctx.fillStyle = c.mapbg;
      ctx.strokeStyle = c.tx;
      ctx.lineWidth = 1.6;
      sicht.forEach(([i, x, y]) => {
        const r = stationen[i].rang >= 3 ? 4.5 : stationen[i].rang >= 1 ? 3.5 : 2.6;
        ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.stroke();
      });
      punktSchilder.forEach(p => {
        sichtbar.unshift([p.x, p.y, p.station]);
        ctx.fillStyle = c.route; ctx.strokeStyle = c.mapbg; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(p.x, p.y, 12, 0, 7); ctx.fill(); ctx.stroke();
        ctx.fillStyle = c.mapbg; ctx.font = '800 13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(p.kurz, p.x, p.y + 0.5);
      });

      const name = (text, x, y, fett, pflicht) => {
        ctx.font = (fett ? '700 14px ' : '600 12px ') + 'system-ui, sans-serif';
        const w = ctx.measureText(text).width, h = fett ? 18 : 15;
        const lagen = [[x + 9, y], [x - 9 - w, y], [x - w / 2, y - 18], [x - w / 2, y + 18], [x - w / 2, y + 34]];
        if (pflicht) lagen.push([x - w / 2, y - 36], [x - w / 2, y + 52]);
        for (const [lx, ly] of lagen) {
          const r = [lx - 2, ly - h / 2, lx + w + 2, ly + h / 2];
          const innen = r[0] >= 2 && r[2] <= st.w - 2 && r[1] >= 2 && r[3] <= st.h - 2;
          if (!innen || !platz.frei(r)) continue;
          platz.belege(r);
          ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
          ctx.lineWidth = 4; ctx.strokeStyle = c.mapbg; ctx.strokeText(text, lx, ly);
          ctx.fillStyle = c.tx; ctx.fillText(text, lx, ly);
          return true;
        }
        if (pflicht) schild(c, text, Math.min(st.w - 70, Math.max(70, x)), Math.min(st.h - 16, Math.max(16, y + 22)), c.route, { frei: () => true, belege: platz.belege }, false);
        return false;
      };
      const kurzName = t => t.replace('Hauptbahnhof', 'Hbf');
      punktSchilder.forEach(p => { if (p.x > 0 && p.x < st.w && p.y > 0 && p.y < st.h) name(kurzName(p.name), p.x + 5, p.y, true, true); });
      // danach die Schilder der Abschnitte: sie weichen den Namen von Start, Via und Ziel aus (auch unter die Linie)
      routenSchilder.forEach(s => {
        const n = s.innen.length;
        for (const [anteil, dy] of [[0.5, -17], [0.35, -17], [0.65, -17], [0.5, 17], [0.2, -17], [0.8, -17], [0.35, 17], [0.65, 17]]) {
          const p = s.innen[Math.floor((n - 1) * anteil)];
          if (schild(c, s.text, p[0], p[1] + dy, s.farbe, platz, true)) return;
        }
        // kein freier Platz: jeder Abschnitt bekommt trotzdem seine Beschriftung (außer er ist im Bild nur ein winziges Stück)
        const xs = s.innen.map(q => q[0]), ys = s.innen.map(q => q[1]);
        if (Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys) < 40) return;
        const p = s.innen[Math.floor((n - 1) * 0.5)];
        schild(c, s.text, p[0], p[1] - 17, s.farbe, { frei: () => true, belege: platz.belege }, true);
      });
      let zahl = 0;
      for (const [i, x, y] of sicht) {
        if (inTour.has(i) || x < 0 || x > st.w || y < 0 || y > st.h) continue;
        if (name(kurzName(stationen[i].name), x, y, stationen[i].rang >= 3, false) && ++zahl > 140) break;
      }

      // ---------- Nummern an den Strecken ----------
      if (ppk >= NUMMERN_AB) {
        const gesetzt = [];
        let n = 0;
        // Handeinträge zuerst und mit eigenem Zeichen
        for (const [nr, l, f] of handSicht) {
          const a = l.a, m = Math.floor(a.length / 4) * 2;
          const [x, y] = bild(a[m], a[m + 1]);
          if (x < 20 || x > st.w - 20 || y < 12 || y > st.h - 12) continue;
          if (gesetzt.some(g => g[0] === nr && Math.abs(g[1] - x) < 90 && Math.abs(g[2] - y) < 60)) continue;
          if (schild(c, '✎ ' + st.daten.tour_strecken[nr][1], x, y, f, platz, false)) gesetzt.push([nr, x, y]);
        }
        for (const [nr, l, f] of nummerSicht) {
          const a = l.a, m = Math.floor(a.length / 4) * 2;
          const [x, y] = bild(a[m], a[m + 1]);
          if (x < 20 || x > st.w - 20 || y < 12 || y > st.h - 12) continue;
          const text = st.daten.tour_strecken[nr][1];
          if (gesetzt.some(g => g[0] === nr && Math.abs(g[1] - x) < 230 && Math.abs(g[2] - y) < 160)) continue;
          if (schild(c, text, x, y, f, platz, false)) { gesetzt.push([nr, x, y]); if (++n > 70) break; }
        }
      }

      // Bild für die schnelle Darstellung während einer Geste aufheben (ohne Maßstab)
      if (bildPuffer.width !== canvas.width || bildPuffer.height !== canvas.height) { bildPuffer.width = canvas.width; bildPuffer.height = canvas.height; }
      const puffer = bildPuffer.getContext('2d');
      puffer.clearRect(0, 0, bildPuffer.width, bildPuffer.height);
      puffer.drawImage(canvas, 0, 0);
      aufnahme = { cx: st.cx, cy: st.cy, s: st.s, w: st.w, h: st.h };
      massstab(c);
      if (optionen.gezeichnet) optionen.gezeichnet();
      zuletztVoll = performance.now();
      vollDauer = zuletztVoll - t0;
      letzteZeiten.push(vollDauer);
      if (letzteZeiten.length > 200) letzteZeiten.shift();
    }

    function massstab(c) {
      const ppk = pxJeKm();
      const stufen = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200];
      let km = stufen[0];
      for (const s of stufen) if (s * ppk <= 120) km = s;
      const w = km * ppk, y = st.h - 12;
      ctx.strokeStyle = c.tx; ctx.lineWidth = 3; ctx.lineCap = 'butt';
      ctx.beginPath(); ctx.moveTo(12, y - 6); ctx.lineTo(12, y); ctx.lineTo(12 + w, y); ctx.lineTo(12 + w, y - 6); ctx.stroke();
      ctx.font = '700 13px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
      const text = String(km).replace('.', ',') + ' km';
      ctx.lineWidth = 4; ctx.strokeStyle = c.mapbg; ctx.strokeText(text, 12, y - 8);
      ctx.fillStyle = c.tx; ctx.fillText(text, 12, y - 8);
    }

    const rotton = c => (c.dunkel ? '#ff3b4e' : '#d0021b');

    // ---------- Antippen ----------
    // Nächste Kante des Netzes, die "passt" (rote Lücke oder Handeintrag), in Fingerweite
    function netzKante(px, py, toleranz) {
      const [wx, wy] = welt(px, py), r = toleranz / st.s, istFein = pxJeKm() >= FEIN_AB;
      let beste = null, d2 = toleranz * toleranz;
      st.daten.tour_kanten.forEach((k, i) => {
        if (!(st.manuell.has(i) || (st.luecken && !k[3].length && k[7] !== 0))) return;
        const g = kanten[i];
        if (g.x1 < wx - r - 0.02 || g.x0 > wx + r + 0.02 || g.y1 < wy - r - 0.02 || g.y0 > wy + r + 0.02) return;
        const a = (istFein ? feineKante(i) : g).a;
        let [ax, ay] = bild(a[0], a[1]);
        for (let j = 2; j < a.length; j += 2) {
          const [bx, by] = bild(a[j], a[j + 1]);
          const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
          const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
          const d = (ax + t * dx - px) ** 2 + (ay + t * dy - py) ** 2;
          if (d < d2) { d2 = d; beste = i; }
          ax = bx; ay = by;
        }
      });
      return beste;
    }
    function treffer(px, py, toleranz) {
      let beste = null, d2 = toleranz * toleranz;
      for (const [x, y, i] of sichtbar) {
        const d = (x - px) * (x - px) + (y - py) * (y - py);
        if (d < d2) { d2 = d; beste = i; }
      }
      let zeile = -1, kante = null, z2 = toleranz * toleranz;
      routeBild.forEach((pts, zi) => {
        for (let i = 1; i < pts.length; i++) {
          const ax = pts[i - 1][0], ay = pts[i - 1][1], dx = pts[i][0] - ax, dy = pts[i][1] - ay, l2 = dx * dx + dy * dy;
          const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
          const d = (ax + t * dx - px) ** 2 + (ay + t * dy - py) ** 2;
          if (d < z2) { z2 = d; zeile = zi; kante = routeKante[zi][t > 0.5 ? i : i - 1]; }
        }
      });
      return { station: beste, zeile, kante, netz: zeile < 0 ? netzKante(px, py, toleranz) : null };
    }

    // ---------- Gesten ----------
    const finger = new Map();
    let geste = null;        // { start: [x, y], zeit, tipp: noch ein Antippen möglich?, art: 'mouse'|'touch'|'pen' }
    const lage = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    canvas.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ohne Fangen weiter */ }
      finger.set(e.pointerId, lage(e));
      if (finger.size === 1) geste = { start: lage(e), zeit: performance.now(), tipp: true, art: e.pointerType };
      else if (geste) geste.tipp = false;
    });
    canvas.addEventListener('pointermove', e => {
      if (!finger.has(e.pointerId)) return;
      const neu = lage(e), alt = finger.get(e.pointerId);
      if (geste && geste.tipp && Math.hypot(neu[0] - geste.start[0], neu[1] - geste.start[1]) <= (geste.art === 'mouse' ? 4 : 10)) return;
      if (geste && geste.tipp) { geste.tipp = false; if (optionen.bewegt) optionen.bewegt(); }
      if (finger.size === 1) {
        schieben(neu[0] - alt[0], neu[1] - alt[1], true);
        finger.set(e.pointerId, neu);
      } else if (finger.size === 2) {
        const andere = [...finger.entries()].find(([id]) => id !== e.pointerId)[1];
        const dAlt = Math.hypot(alt[0] - andere[0], alt[1] - andere[1]), dNeu = Math.hypot(neu[0] - andere[0], neu[1] - andere[1]);
        const mAlt = [(alt[0] + andere[0]) / 2, (alt[1] + andere[1]) / 2], mNeu = [(neu[0] + andere[0]) / 2, (neu[1] + andere[1]) / 2];
        schieben(mNeu[0] - mAlt[0], mNeu[1] - mAlt[1], true);
        if (dAlt > 8 && dNeu > 8) zoom(dNeu / dAlt, mNeu[0], mNeu[1], true);
        finger.set(e.pointerId, neu);
        if (optionen.bewegt) optionen.bewegt();
      }
    });
    const ende = (e, abbruch) => {
      if (!finger.has(e.pointerId)) return;
      finger.delete(e.pointerId);
      if (finger.size) return;
      if (!abbruch && geste && geste.tipp && performance.now() - geste.zeit < 700) {
        const [px, py] = geste.start;
        optionen.tipp(Object.assign(treffer(px, py, geste.art === 'mouse' ? 14 : 28), { x: px, y: py }));
      }
      geste = null;
    };
    canvas.addEventListener('pointerup', e => ende(e, false));
    canvas.addEventListener('pointercancel', e => ende(e, true));
    canvas.addEventListener('lostpointercapture', e => ende(e, true));
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      const [px, py] = lage(e);
      const schritt = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      zoom(Math.pow(1.0016, -Math.max(-300, Math.min(300, schritt))), px, py, true);
      if (optionen.bewegt) optionen.bewegt();
    }, { passive: false });
    canvas.addEventListener('contextmenu', e => e.preventDefault());

    // ---------- Größe ----------
    let erstmals = true;
    function groesse() {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      st.w = w; st.h = h;
      st.dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * st.dpr);
      canvas.height = Math.round(h * st.dpr);
      if (erstmals && st.daten) { erstmals = false; if (optionen.anfang) setTimeout(optionen.anfang, 0); else deutschland(); }
      st.s = klemmen(st.s);
      zeichnen();
    }
    new ResizeObserver(groesse).observe(canvas);

    return {
      setzeDaten(d) { setzeDaten(d); erstmals = true; groesse(); },
      setzeHintergrund,
      // route: { zeilen: [{ kanten, nr, schild }], punkte: [{ station, kurz }] } oder null (dann nur punkte)
      setzeRoute(route, punkte) { st.route = route; st.punkte = punkte || []; st.aktiv = -1; anfordern(); },
      waehle(zi) { st.aktiv = zi; anfordern(); },
      setzeAenderungen,
      setzeLuecken(an) { st.luecken = !!an; anfordern(); },
      setzeVorschau(liste) { st.vorschau = liste || []; anfordern(); },
      treffer,
      zustand: () => ({ luecken: st.luecken, vorschau: st.vorschau.slice(), manuell: [...st.manuell] }),
      zoom, schieben, deutschland, zeigeStation, zeigeKanten, neu: anfordern,
      // für die Fahrtansicht des Hauptbildschirms: Lage auf dem Schirm, Mitte setzen ("Folgen")
      bildLL: (lat, lon) => bild(lon * KX, -lat),
      zentriere(lat, lon, jeKm) { st.cx = lon * KX; st.cy = -lat; if (jeKm) st.s = klemmen(jeKm * KM); anfordern(); },
      // für Prüfungen
      jetzt: zeichnen,
      ansicht: () => ({ s: st.s, cx: st.cx, cy: st.cy, w: st.w, h: st.h, pxJeKm: pxJeKm() }),
      bildVon: i => bild(stationen[i].x, stationen[i].y),
      sichtbare: () => sichtbar.slice(),
      routenBild: () => routeBild,
      zeiten: letzteZeiten,
      schnellZeiten,
      schnell: () => { if (aufnahme) schnellZeichnen(); }
    };
  }

  return { create, auspacken };
})();
