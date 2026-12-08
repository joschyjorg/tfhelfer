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
      if (!alt) { out.push({ b: x.b, r: x.r, notiz: x.notiz || '', bedingt: !!x.bedingt, teils: false }); return; }
      if (!!bedingung(alt.notiz) !== !!bedingung(x.notiz)) alt.teils = true;   // nur an manchen Signalen mit Bedingung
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
  // Drei Ergebnisse je Anzeige: 'vor' (in Fahrtrichtung), 'unklar' (nicht sicher bestimmbar), 'hinten'.
  // Regel 1: Der genannte Ort ist eine Betriebsstelle der Route (nur voraus oder nur zurück).
  //         Ein Bahnhofsteil ("X Bft Y") liegt dort, wo der Bahnhof X auf der Route liegt.
  // Regel 2: sonst nach der Karte, mit zwei Winkeln: zur Weiterfahrt (aV) und zur Herkunft (aH), je auf etwa 15 km.
  //   vor:    aV <= 45° und aH >= 90°
  //   hinten: aH <= 45° und aV >= 90°
  // Alles andere (kein Ortsname, unbekannt, zu nah, zu weit, seitlich) bleibt 'unklar'.
  const NAH_M = 3000, WEIT_M = 400000, NAH_GRAD = 45, SEITE_GRAD = 90, SICHT_M = 15000;
  const klein = t => String(t || '').trim().toLowerCase();
  // Wörter, die für sich keinen Ort bezeichnen
  const KEIN_ORT = /gleis|bahn\b|strecke|kopf\b|gruppe|verbindung|wechsel|^(flughafen|messe|hauptbahnhof|personenbahnhof|güterbahnhof|fernbahn|s-bahn|zba)$/i;

  // Mögliche Schreibweisen der genannten Orte: eine Liste je Ort ("A oder B" sind zwei Orte)
  function orteAus(r) {
    let t = String(r || '');
    const ri = /\bRi (.+)$/.exec(t);
    if (ri) t = ri[1];
    t = t.replace(/\([^)]*\)/g, ' ').replace(/ über .*$/, ' ').replace(/,.*$/, '').replace(/\s+/g, ' ').trim();
    if (!t) return [];
    const teile = t.split(/ oder | \/ |\//);
    const out = [];
    for (let name of teile) {
      name = name.replace(/^(Abzw|Bft|Rbf|Bf) /, '').trim();
      // Bahnhofsteil: "X Hbf Bft Y" heißt in der Karte meist "X-Y"; ohne Treffer wird nicht auf "X" ausgewichen
      const bft = /^(.+?) Bft (.+)$/.exec(name);
      if (bft) {
        const ort = bft[1].replace(/ (Rbf|Pbf|Hbf|Hauptbahnhof|Gbf)$/, '');
        out.push(Object.assign([ort + '-' + bft[2], ort + ' ' + bft[2]], { teilVon: bft[1] }));
        continue;
      }
      const ohne = name.replace(/ (Rbf|Pbf|Hbf|Hauptbahnhof|Gbf)$/, '').trim();
      if (!ohne || ohne.length < 3 || KEIN_ORT.test(ohne)) return [];     // ein Teil ist kein Ort: nichts bestimmen
      out.push(ohne === name ? [name] : [name, ohne]);
    }
    return out;
  }
  const genau = (n, o) => n === o || n === o + ' hbf' || n === o + ' hauptbahnhof';
  const aehnlich = (n, o) => n.startsWith(o + ' ') || n.startsWith(o + '-') || n.startsWith(o + '(');
  // Namen suchen: zuerst alle Schreibweisen genau, erst dann als Wortanfang
  function suche(liste, formen, nameVon) {
    for (const test of [genau, aehnlich]) {
      for (const f of formen) {
        const t = liste.filter(x => test(klein(nameVon(x)), klein(f)));
        if (t.length) return { art: test, treffer: t };
      }
    }
    return null;
  }
  function winkel(a, b) { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }
  const grad = (a, b) => Geo.bearing([a.lat, a.lon], [b.lat, b.lon]);

  // Richtungen an der Betriebsstelle: Weiterfahrt und Herkunft (am Anfang bzw. Ende jeweils die Gegenrichtung)
  function achsen(sts, idx) {
    const hier = sts[idx];
    const vorn = idx < sts.length - 1 ? (sts.slice(idx + 1).find(s => s.s - hier.s >= SICHT_M) || sts[sts.length - 1]) : null;
    const hinten = idx > 0 ? (sts.slice(0, idx).reverse().find(s => hier.s - s.s >= SICHT_M) || sts[0]) : null;
    const v = vorn ? grad(hier, vorn) : null, h = hinten ? grad(hier, hinten) : null;
    return { v: v !== null ? v : (h + 180) % 360, h: h !== null ? h : (v + 180) % 360 };
  }

  // Ein Ort: { klasse, regel }
  function einOrt(formen, sts, idx, orte, achse) {
    const hier = sts[idx];
    const andere = sts.map((s, i) => ({ s, i })).filter(x => x.i !== idx);
    let aufRoute = suche(andere, formen, x => x.s.name);
    if (!aufRoute && formen.teilVon) {   // Bahnhofsteil: wo liegt der Bahnhof selbst? (nicht, wenn man gerade dort ist)
      const bf = [formen.teilVon, formen.teilVon.replace(/ (Rbf|Pbf|Hbf|Hauptbahnhof|Gbf)$/, '')];
      if (!suche([hier], bf, s => s.name)) aufRoute = suche(andere, bf, x => x.s.name);
    }
    if (aufRoute) {
      const v = aufRoute.treffer.some(x => x.i > idx), h = aufRoute.treffer.some(x => x.i < idx);
      if (v !== h) return { klasse: v ? 'vor' : 'hinten', regel: 'Name auf der Tour: ' + aufRoute.treffer[0].s.name };
      return { klasse: 'unklar', regel: 'Name kommt auf der Tour vor und zurück vor' };
    }
    const karte = suche(orte || [], formen, o => o.name);
    if (!karte) return { klasse: 'unklar', regel: 'Ort nicht gefunden: ' + formen[0] };
    let best = null, bd = Infinity;
    karte.treffer.forEach(o => { const d = Geo.dist([hier.lat, hier.lon], [o.lat, o.lon]); if (d < bd) { bd = d; best = o; } });
    if (bd < NAH_M || bd > WEIT_M) return { klasse: 'unklar', regel: best.name + ': ' + (bd < NAH_M ? 'zu nah' : 'zu weit') + ' für eine Richtung' };
    const w = grad(hier, best), aV = winkel(w, achse.v), aH = winkel(w, achse.h);
    const regel = 'Karte: ' + best.name + ', ' + Math.round(aV) + '° zur Weiterfahrt, ' + Math.round(aH) + '° zur Herkunft';
    const vor = aV <= NAH_GRAD && aH >= SEITE_GRAD;
    const zurueck = aH <= NAH_GRAD && aV >= SEITE_GRAD;
    return { klasse: vor === zurueck ? 'unklar' : vor ? 'vor' : 'hinten', regel };
  }

  // paare: [{b,r}], route: { stations:[{name,lat,lon,s}] }, idx: Platz der Betriebsstelle in der Route,
  // orte: [{name,lat,lon}] bekannte Betriebsstellen. Ergebnis: dieselben Paare mit klasse und regel,
  // geordnet: voraus, unklar, hinten; innerhalb der Gruppe wie im Buch.
  function richtung(paare, route, idx, orte) {
    const sts = route && route.stations;
    const geht = sts && sts.length > 1 && idx >= 0 && sts[idx];
    const achse = geht ? achsen(sts, idx) : null;
    const out = paare.map(x => {
      if (!geht) return Object.assign({}, x, { klasse: 'unklar', regel: 'keine Route' });
      const orteHier = orteAus(x.r);
      if (!orteHier.length) return Object.assign({}, x, { klasse: 'unklar', regel: 'kein Ortsname' });
      const e = orteHier.map(formen => einOrt(formen, sts, idx, orte, achse));
      const gleich = e.every(y => y.klasse === e[0].klasse);
      return Object.assign({}, x, { klasse: gleich ? e[0].klasse : 'unklar', regel: (gleich ? '' : 'Orte widersprechen sich: ') + e.map(y => y.regel).join(' | ') });
    });
    const rang = { vor: 0, unklar: 1, hinten: 2 };
    return out.sort((a, b) => rang[a.klasse] - rang[b.klasse]);   // stabil: Reihenfolge des Buches bleibt je Gruppe
  }

  // Bedingung aus der Bemerkung für die Hauptanzeige: nur der Satzteil "nur bei …" / "bei …", ohne Signale und Strecken.
  // "teilweise", wenn sie nur an manchen Signalen gilt.
  function bedingung(notiz, teils) {
    const out = [];
    String(notiz || '').split('; ').forEach(n => {
      const m = /\b((?:nur )?bei \S.*|nur \S.*)$/.exec(n);
      if (!m || /sig\b|sig |\bkm\b|Str(ecke|\.)/i.test(m[1]) || out.includes(m[1])) return;
      if (/sig\b|sig /i.test(n.slice(0, m.index))) teils = true;   // die Bedingung nennt ein bestimmtes Signal
      out.push(m[1]);
    });
    // "bei X" und "nur bei X" nicht doppelt
    const text = out.filter(x => !out.some(y => y !== x && y.endsWith(x))).join('; ');
    return text && teils ? 'teilweise ' + text : text;
  }

  return { TITEL, parseTabelle, station, zusammenfassen, richtung, orteAus, bedingung };
})();
