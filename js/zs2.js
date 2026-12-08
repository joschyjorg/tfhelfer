'use strict';
// Zs 2: Tabellen aus dem Text in Paare "Buchstabe + Richtung" zerlegen und nach der Fahrtrichtung ordnen.
// Reine Rechenfunktionen ohne Oberfläche. Grundsatz: Was sich nicht sicher lesen lässt, wird nicht geraten:
// dann gilt die ganze Tabelle als "nicht lesbar".
const Zs2 = (function () {
  const TITEL = /Buchstaben am Signal Zs\s?2/i;
  const ENDE = /℡|fernbedient|^Weitere Regeln|siehe (auch )?Strecke|\s(Hp|Hp u|Abzw|Bf|Üst|Anst)$/;
  const SIGNAL = /sig\b|sig[\/ <]|hinter|Höhe|^Bft [^:]*:|^Fahrtrichtung|^Richtungsvoranzeiger/i;

  const glatt = t => String(t || '').replace(/[\u0000-\u001f\ue000-\uf8ff]/g, ' ').replace(/\s+/g, ' ').trim();

  // Kann das ein Ziel sein (und nicht der Rest einer Standortangabe)?
  function istZiel(d) {
    if (d.length < 2) return false;
    if (/^[A-ZÄÖÜ]{1,2}$/.test(d)) return false;
    if (/^[A-Z] /.test(d)) return false;
    if (/^[IVX]+\b/.test(d)) return false;
    if (!/^([A-ZÄÖÜ]|östl|westl|nördl|südl)/.test(d)) return false;
    return !/hinter|\bca\.|sig\b|\d{3,}\)/i.test(d.replace(/\([^)]*Str(ecke|\.)[^)]*\)/g, ''));
  }
  // Steht vor dem Buchstaben nichts oder eine Standortangabe?
  const istStandort = t => !t || /sig|\d|hinter|Höhe|Signal|^[<(•↑↓*]|:$|\bkm\b|\)$/i.test(t);

  // Zeile "… X Beispielstadt" oder "X, Y Musterdorf"
  function zeileLesen(l) {
    const re = /(^| )([A-Z](?:, ?[A-Z])*) /g;
    let m;
    while ((m = re.exec(l))) {
      const vor = l.slice(0, m.index).trim(), ziel = l.slice(m.index + m[0].length).trim();
      if (istZiel(ziel) && istStandort(vor)) return { buchstaben: m[2].split(/, ?/), ziel, standort: vor };
      re.lastIndex = m.index + 1;
    }
    return null;
  }
  // Bedingung ("bei …" hinter dem Ziel) vom Ziel trennen
  function paar(b, ziel) {
    let r = ziel.replace(/^Anzeige bei /, '').replace(/[.,;/ ]+$/, ''), notiz = '';
    const m = /^(.+?) ((?:nur )?bei .+)$/.exec(r);
    if (m) { r = m[1]; notiz = m[2]; }
    const bedingt = !!notiz;
    // Streckennummern gehören nicht in die Anzeige: in die Bemerkung
    const str = r.match(/Str(?:ecke|\.) ?\d+[a-z]?/g);
    if (str) {
      r = r.replace(/,? ?Str(?:ecke|\.) ?\d+[a-z]?/g, '').replace(/\( ?\)/g, '').replace(/\( /g, '(').replace(/\s+/g, ' ').trim();
      notiz = [notiz].concat(str).filter(Boolean).join('; ');
    }
    return { b, r, notiz, bedingt };
  }

  function parseTabelle(text) {
    let lines = String(text || '').split('\n').map(glatt)
      .map(l => l.replace(/^[•↑↓] ?/, '').replace(/^Buchstabe f[üu]r Richtung ?/i, '')).filter(Boolean);
    const notizen = [];
    const legende = l => /folgende Bedeutung|^[A-Z] = [A-Z]-Gleis/.test(l);
    lines.filter(legende).forEach(l => notizen.push(l.replace(/^\(|\)$/g, '')));
    lines = lines.filter(l => !legende(l));
    const kopf = lines.findIndex(l => /^Standort/i.test(l));
    if (kopf >= 0) lines = lines.slice(kopf);
    lines = lines.filter(l => !/^(Standort|Bedeutung|B e d e u t u n g|Buchstabe für|[\d ]+$|•$)/i.test(l));

    const paare = [], fussnoten = [];
    let letzte = [];            // zuletzt gelesene Paare (für Fortsetzungszeilen und Klammerzusätze)
    let haengt = '';            // einzelner Buchstabe am Ende einer Standortzeile
    let ohne = false;
    const nein = () => ({ ok: false, paare: [], notizen });
    const neu = (liste) => { letzte = liste; paare.push(...liste); };

    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (ENDE.test(l) && !zeileLesen(l)) break;
      if (ohne) { ohne = false; if (!zeileLesen(l)) { notizen[notizen.length - 1] += ' ' + l; continue; } }
      if (/^\(ohne\)/i.test(l)) { notizen.push(l); ohne = /\/$/.test(l); letzte = []; continue; }
      if (/^\*\)/.test(l)) { fussnoten.push(l); continue; }

      // "X = Beispielstadt Y = Musterdorf"
      const gl = [...l.matchAll(/(^| )([A-Z]) ?= ?/g)];
      if (gl.length) {
        neu(gl.map((m, k) => paar(m[2], l.slice(m.index + m[0].length, k + 1 < gl.length ? gl[k + 1].index : l.length).trim())));
        haengt = '';
        continue;
      }

      // Spaltenform: erst die Buchstaben untereinander, dann die Ziele untereinander
      if (/^[A-Z]$/.test(l)) {
        const b = [];
        while (i < lines.length && /^[A-Z]$/.test(lines[i])) b.push(lines[i++]);
        const ziele = [];
        const max = b.length + (haengt ? 1 : 0);
        while (i < lines.length && ziele.length < max) {
          const z = lines[i];
          if (/^[A-Z]$/.test(z) || SIGNAL.test(z) || ENDE.test(z) || zeileLesen(z) || /^\d|^\(|^\*/.test(z) || !istZiel(z)) break;
          ziele.push(z);
          i++;
        }
        // Folgt noch etwas, das ein weiteres Ziel sein könnte, passen Buchstaben und Ziele nicht zusammen
        const rest = lines[i];
        if (rest && !/^[A-Z]$|^\(|^\*|^\d/.test(rest) && !SIGNAL.test(rest) && !ENDE.test(rest) && !zeileLesen(rest) && istZiel(rest)) return nein();
        i--;
        if (ziele.length === b.length + 1 && haengt) b.unshift(haengt);
        if (ziele.length !== b.length || !b.length) return nein();
        neu(b.map((x, k) => paar(x, ziele[k])));
        haengt = '';
        continue;
      }

      const z = zeileLesen(l);
      if (z) {
        const p = z.buchstaben.map(b => paar(b, z.ziel));
        if (/\*\)/.test(z.standort)) p.forEach(x => { x.fuss = true; });
        else if (z.standort === '' && letzte.some(x => x.fuss)) p.forEach(x => { x.fuss = true; });
        neu(p);
        haengt = '';
        continue;
      }

      // Zusatz in Klammern zum vorigen Eintrag
      if (/^\(.*\)\.?$/.test(l) && letzte.length) {
        letzte.forEach(x => { x.notiz = [x.notiz, l.replace(/^\(|\)\.?$/g, '')].filter(Boolean).join('; '); });
        continue;
      }
      // Fortsetzung des Ziels in der nächsten Zeile
      const vor = i > 0 ? lines[i - 1] : '';
      if (letzte.length === 1 && (/[,/]$|durch$/.test(vor) || /^[RST]-Gleis$|^Bft [^:]+$/.test(l))) {
        letzte[0].r += (/[,/]$/.test(vor) ? (/\/$/.test(vor) ? ' / ' : ', ') : ' ') + l.replace(/[.,;/ ]+$/, '');
        continue;
      }
      // reine Standortzeile (Signale, Abstände, Kilometer)
      if (SIGNAL.test(l) || /\d/.test(l) || /:$/.test(l) || /^\(/.test(l)) {
        // Sieht die Zeile nach "Buchstabe Ziel" aus, wurde sie nicht verstanden: nichts stillschweigend weglassen
        if (/(^| )[A-Z] (?!und\b|bzw\b)[A-ZÄÖÜ][a-zäöü]{2,}/.test(l)) return nein();
        const m = / ([A-Z])$/.exec(l);
        haengt = m ? m[1] : '';
        // Buchstabe am Zeilenende ohne folgende Spalte kann auch ein Signalname sein ("Asig P"): erst die Spalte entscheidet
        letzte = [];
        continue;
      }
      return nein();
    }
    if (fussnoten.length) {
      paare.filter(x => x.fuss).forEach(x => { x.notiz = [x.notiz].concat(fussnoten).filter(Boolean).join('; '); });
    }
    paare.forEach(x => { delete x.fuss; });
    return paare.length ? { ok: true, paare, notizen } : nein();
  }

  // Gleiche Anzeige (Buchstabe + Richtung) mehrerer Signale wird zu einem Eintrag
  function zusammenfassen(liste) {
    const out = [];
    liste.forEach(x => {
      const alt = out.find(y => y.b === x.b && y.r.toLowerCase() === x.r.toLowerCase());
      if (!alt) { out.push({ b: x.b, r: x.r, notiz: x.notiz || '', bedingt: !!x.bedingt }); return; }
      if (!x.bedingt) alt.bedingt = false;
      (x.notiz || '').split('; ').filter(n => n && !alt.notiz.split('; ').includes(n)).forEach(n => { alt.notiz = [alt.notiz, n].filter(Boolean).join('; '); });
    });
    return out;
  }

  // Alle Zs-2-Daten einer Betriebsstelle: gelesene Einträge (Feld zs2) und die Tabellen aus den Angaben
  function station(p) {
    const liste = [], quellen = [], notizen = [];
    let unlesbar = 0;
    const angaben = ((p && p.angaben) || []).filter(a => TITEL.test(a.titel || ''));
    angaben.forEach(a => {
      const text = [a.text || ''].concat((a.tabelle || []).map(r => r.text || '')).join('\n');
      const t = parseTabelle(text);
      quellen.push(a);
      t.notizen.forEach(n => { if (!notizen.includes(n)) notizen.push(n); });
      if (t.ok) liste.push(...t.paare); else unlesbar++;
    });
    // Einträge aus dem Import: ergänzen, was die Tabellen nicht schon enthalten (gekürzte Fassungen nicht doppeln)
    ((p && p.zs2) || []).filter(z => z.buchstabe && z.richtung).forEach(z => {
      const x = paar(z.buchstabe, glatt(z.richtung));
      const da = liste.some(y => y.b === x.b && y.r.toLowerCase().startsWith(x.r.toLowerCase()));
      if (!da) liste.push(x);
    });
    return { paare: zusammenfassen(liste), unlesbar, quellen, notizen };
  }

  // ---------- Fahrtrichtung ----------
  const VOR_GRAD = 40, WEITER_GRAD = 65, NAH_M = 3000;
  const klein = t => String(t || '').trim().toLowerCase();
  // Ortsname in der Richtungsangabe; leer, wenn es keinen eindeutigen gibt
  function ortName(r) {
    let t = String(r || '');
    const ri = /\bRi (.+)$/.exec(t);
    if (ri) t = ri[1];
    t = t.replace(/\([^)]*\)/g, ' ').replace(/ über .*$/, ' ').replace(/^(Abzw|Bft) /, '').replace(/,.*$/, '').replace(/\s+/g, ' ').trim();
    if (!t || / oder |\//.test(t)) return '';
    return t.replace(/ (Rbf|Pbf|Hbf|Hauptbahnhof)$/, '').trim();
  }
  const passt = (name, ort) => name === ort || name.startsWith(ort + ' ') || name.startsWith(ort + '-');
  function winkel(a, b) { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }

  // paare: [{b,r,bedingt}], route: { stations:[{name,lat,lon,s}] }, idx: Platz der Betriebsstelle in der Route,
  // orte: [{name,lat,lon}] bekannte Betriebsstellen. Ergebnis: je Paar klasse 'vor' | 'unklar' | 'weiter'.
  // Liegt nichts nachweisbar voraus, bleiben alle 'unklar'.
  function richtung(paare, route, idx, orte) {
    const out = paare.map(x => Object.assign({}, x, { klasse: 'unklar' }));
    const sts = route && route.stations;
    if (!sts || !(idx >= 0) || !sts[idx]) return out;
    const hier = sts[idx];
    const voraus = sts.slice(idx + 1).map(s => klein(s.name)), zurueck = sts.slice(0, idx).map(s => klein(s.name));
    const ziel = sts.slice(idx + 1).find(s => s.s - hier.s >= 15000) || sts[sts.length - 1];
    const von = idx < sts.length - 1 ? null : (sts.slice(0, idx).reverse().find(s => hier.s - s.s >= 15000) || sts[0]);
    const grad = (a, b) => Geo.bearing([a.lat, a.lon], [b.lat, b.lon]);
    const fahrt = von ? grad(von, hier) : grad(hier, ziel);
    out.forEach(x => {
      const ort = klein(ortName(x.r));
      if (!ort) return;
      const v = voraus.some(n => passt(n, ort)), h = zurueck.some(n => passt(n, ort));
      if (v !== h) { x.klasse = v ? 'vor' : 'weiter'; return; }
      if (v && h) return;
      let kand = (orte || []).filter(o => { const n = klein(o.name); return n === ort || n === ort + ' hbf' || n === ort + ' hauptbahnhof'; });
      if (!kand.length) kand = (orte || []).filter(o => { const n = klein(o.name); return passt(n, ort) || n.startsWith(ort + ' (') || n.startsWith(ort + '('); });
      let best = null, bd = Infinity;
      kand.forEach(o => { const d = Geo.dist([hier.lat, hier.lon], [o.lat, o.lon]); if (d < bd) { bd = d; best = o; } });
      if (!best || bd < NAH_M || bd > 400000) return;
      const w = winkel(grad(hier, best), fahrt);
      if (w <= VOR_GRAD) x.klasse = 'vor'; else if (w >= WEITER_GRAD) x.klasse = 'weiter';
    });
    if (!out.some(x => x.klasse === 'vor')) out.forEach(x => { x.klasse = 'unklar'; });
    else out.forEach(x => { if (x.bedingt) x.klasse = 'weiter'; });
    return out;
  }

  return { TITEL, parseTabelle, station, zusammenfassen, richtung, ortName };
})();
