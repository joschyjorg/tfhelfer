'use strict';
// Eigene Korrekturen zu den Daten aus dem Streckenbuch. Sie liegen getrennt von personal.json in einem eigenen
// Speicher und werden erst beim Anzeigen darübergelegt. Ein neuer Import löscht sie deshalb nicht.
// Gebunden wird an die Betriebsstelle (Ril 100) und an den Inhalt des ursprünglichen Eintrags. Ändert sich dieser
// oder verschwindet er, bleibt die Korrektur erhalten und gilt als "nicht mehr zuordenbar".
// Reine Rechenfunktionen ohne Oberfläche.
const DatenKorrektur = (function () {
  const FORMAT = 'tf-helfer-daten-korrekturen';
  const FELDER = ['zs2', 'phone', 'angabe', 'strecke', 'verweis', 'typ'];
  const NAMEN = { zs2: 'Zs 2', phone: 'Rufnummer', angabe: 'Angabe', strecke: 'Strecke', verweis: 'Verweis', typ: 'Typ' };
  const t = v => String(v == null ? '' : v);

  const leer = () => ({ format: FORMAT, format_version: 1, eintraege: [] });
  const istDaten = o => !!o && o.format === FORMAT && o.format_version === 1 && Array.isArray(o.eintraege) &&
    o.eintraege.every(e => e && typeof e.id === 'string' && typeof e.ril === 'string' && FELDER.includes(e.feld) &&
      (e.art === 'geaendert' || e.art === 'neu' || e.art === 'geloescht'));

  // Inhaltsschlüssel eines Eintrags
  function schluessel(feld, r) {
    if (!r) return '';
    if (feld === 'zs2') return t(r.b) + '|' + t(r.r);
    if (feld === 'phone') return [r.bezeichnung, r.kurzwahl, r.langwahl, r.nummer].map(t).join('|');
    if (feld === 'angabe') return JSON.stringify([t(r.titel), t(r.text), r.tabelle || null]);
    if (feld === 'strecke' || feld === 'verweis') return t(r.nummer);
    return t(r.value);
  }
  // Kurzer Text für Listen
  function kurz(feld, r) {
    if (!r) return '';
    if (feld === 'zs2') return t(r.b) + ' ' + t(r.r);
    if (feld === 'phone') return [r.bezeichnung, r.kurzwahl && 'Kurzwahl ' + r.kurzwahl, r.langwahl && 'Langwahl ' + r.langwahl, r.nummer, r.haupt ? '★' : ''].filter(Boolean).join(', ');
    if (feld === 'angabe') return [r.titel, r.text].filter(Boolean).join(': ').replace(/\s+/g, ' ').slice(0, 160);
    if (feld === 'strecke') return t(r.nummer) + (r.regionen && r.regionen.length ? ' (' + r.regionen.join(', ') + ')' : '');
    if (feld === 'verweis') return (r.auch ? 'siehe auch Strecke ' : 'siehe Strecke ') + t(r.nummer);
    return t(r.value);
  }

  // Die ursprünglichen Einträge eines Feldes
  function originale(p, feld) {
    if (!p) return [];
    if (feld === 'zs2') return Zs2.station(p).paare;   // Einträge, wie sie ohne Korrekturen gelesen werden
    if (feld === 'phone') return p.phones || [];
    if (feld === 'angabe') return p.angaben || [];
    if (feld === 'strecke') return p.strecke || [];
    if (feld === 'verweis') return p.verweise || [];
    return p.typ && p.typ.value ? [p.typ] : [];
  }

  // Korrekturen auf die Liste eines Feldes anwenden
  function feldAnwenden(liste, eintraege, feld, offen, ausgeblendet) {
    const out = liste.slice();
    const vergeben = new Set();
    eintraege.forEach(e => {
      if (e.art === 'neu') {
        const r = Object.assign({}, e.neu, { _korr: { id: e.id, art: 'neu' } });
        if (e.aus) ausgeblendet.push({ feld, id: e.id, satz: r }); else out.push(r);
        return;
      }
      const i = out.findIndex((r, k) => r && !r._korr && !vergeben.has(k) && schluessel(feld, r) === e.schluessel);
      if (i < 0) { offen.add(e.id); return; }
      vergeben.add(i);
      if (e.art === 'geloescht') { ausgeblendet.push({ feld, id: e.id, satz: out[i] }); out[i] = null; }
      else out[i] = Object.assign({}, out[i], e.neu, { _korr: { id: e.id, art: 'geaendert' } });
    });
    return out.filter(Boolean);
  }

  // Ergebnis: { personal (mit Korrekturen), offen: Set der nicht mehr zuordenbaren ids }
  // Jede Betriebsstelle bekommt zusätzlich zsPaare, zsUnlesbar, zsQuellen, zsNotizen und ausgeblendet.
  function anwenden(roh, korr) {
    const offen = new Set();
    const jeStation = new Map();
    ((korr && korr.eintraege) || []).forEach(e => {
      if (!jeStation.has(e.ril)) jeStation.set(e.ril, []);
      jeStation.get(e.ril).push(e);
    });
    const quelle = (roh && roh.stations) || {};
    const stations = {};
    new Set(Object.keys(quelle).concat([...jeStation.keys()])).forEach(ril => {
      const orig = quelle[ril] || {};
      const eintraege = jeStation.get(ril) || [];
      const p = Object.assign({}, orig);
      const ausgeblendet = [];
      const von = feld => eintraege.filter(e => e.feld === feld);
      [['phone', 'phones'], ['angabe', 'angaben'], ['strecke', 'strecke'], ['verweis', 'verweise']].forEach(([feld, name]) => {
        if (von(feld).length) p[name] = feldAnwenden(orig[name] || [], von(feld), feld, offen, ausgeblendet);
      });
      // Zs 2 aus den Angaben mit Korrekturen: eine geänderte oder ausgeblendete Tabelle wirkt sofort
      const zs = Zs2.station(p);
      p.zsPaare = feldAnwenden(zs.paare, von('zs2'), 'zs2', offen, ausgeblendet);
      p.zsUnlesbar = zs.unlesbar;
      p.zsQuellen = zs.quellen;
      p.zsNotizen = zs.notizen;
      if (von('typ').length) {
        const l = feldAnwenden(originale(orig, 'typ'), von('typ'), 'typ', offen, ausgeblendet);
        p.typ = l[l.length - 1] || { value: null };
      }
      // nur eine Hauptnummer: eine von Hand gewählte geht vor
      const hand = (p.phones || []).find(x => x._korr && x.haupt);
      if (hand) p.phones = p.phones.map(x => (x !== hand && x.haupt ? Object.assign({}, x, { haupt: false }) : x));
      p.ausgeblendet = ausgeblendet;
      stations[ril] = p;
    });
    return { personal: Object.assign({ format_version: 1 }, roh, { stations }), offen };
  }

  // ---------- Ändern ----------
  const neueId = () => 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const jetzt = () => new Date().toISOString();
  const ohneMarke = r => { const o = Object.assign({}, r); delete o._korr; return o; };

  function hinzufuegen(korr, ril, feld, neu) {
    const e = { id: neueId(), ril, feld, art: 'neu', neu: ohneMarke(neu), erstellt: jetzt(), geaendert: jetzt() };
    korr.eintraege.push(e);
    return e;
  }
  // satz: der angezeigte Eintrag (mit oder ohne _korr)
  function aendern(korr, ril, feld, satz, neu) {
    const alt = satz._korr && korr.eintraege.find(e => e.id === satz._korr.id);
    if (alt) {
      alt.neu = ohneMarke(neu);
      alt.geaendert = jetzt();
      // wieder wie im Original: die Korrektur ist überflüssig
      if (alt.art === 'geaendert' && Object.keys(alt.neu).every(k => JSON.stringify(alt.neu[k]) === JSON.stringify(alt.original[k]))) entfernen(korr, alt.id);
      return alt;
    }
    const e = { id: neueId(), ril, feld, art: 'geaendert', schluessel: schluessel(feld, satz), original: ohneMarke(satz), neu: ohneMarke(neu), erstellt: jetzt(), geaendert: jetzt() };
    korr.eintraege.push(e);
    return e;
  }
  // Ausblenden (nicht löschen): der Eintrag lässt sich zurückholen
  function ausblenden(korr, ril, feld, satz) {
    const alt = satz._korr && korr.eintraege.find(e => e.id === satz._korr.id);
    if (alt) {
      if (alt.art === 'neu') alt.aus = true; else alt.art = 'geloescht';
      alt.geaendert = jetzt();
      return alt;
    }
    const e = { id: neueId(), ril, feld, art: 'geloescht', schluessel: schluessel(feld, satz), original: ohneMarke(satz), erstellt: jetzt(), geaendert: jetzt() };
    korr.eintraege.push(e);
    return e;
  }
  // Ausgeblendeten Eintrag zurückholen
  function einblenden(korr, id) {
    const e = korr.eintraege.find(x => x.id === id);
    if (!e) return;
    if (e.art === 'neu') { delete e.aus; e.geaendert = jetzt(); } else if (e.neu) { e.art = 'geaendert'; e.geaendert = jetzt(); } else entfernen(korr, id);
  }
  // Korrektur ganz entfernen (= "Original wiederherstellen")
  function entfernen(korr, id) { korr.eintraege = korr.eintraege.filter(e => e.id !== id); }
  // Nicht zuordenbare Korrektur an einen vorhandenen Eintrag binden
  function neuZuordnen(korr, id, satz) {
    const e = korr.eintraege.find(x => x.id === id);
    if (!e) return;
    e.schluessel = schluessel(e.feld, satz);
    e.original = ohneMarke(satz);
    e.geaendert = jetzt();
  }

  return { FORMAT, FELDER, NAMEN, leer, istDaten, schluessel, kurz, originale, anwenden, hinzufuegen, aendern, ausblenden, einblenden, entfernen, neuZuordnen };
})();
