'use strict';
// Seite "Tour planen": Handeintrag zu einem Abschnitt, Vorschläge bestätigen oder ablehnen, Modus "Lücken",
// Liste "Korrekturen". Rechnen: tour-korrektur.js. Benutzt die Funktionen aus tour-seite.js.

const Bearbeiten = (() => {
  const datum = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }); };
  const anzahlText = n => n + (n === 1 ? ' Abschnitt' : ' Abschnitte');
  const eff = i => seite.stand.daten.tour_kanten[i];
  const ohne = i => eff(i)[3].length === 0;                     // zurzeit ohne Nummer (Vorschläge zählen dazu)
  const ohneAuto = i => seite.basis.tour_kanten[i][3].length === 0;   // ohne automatische Nummer
  let ed = null;               // offener Handeintrag
  let neuZuordnen = null;      // id eines Eintrags, der neu zugeordnet werden soll

  // ---------- Ansichten im Bereich neben/unter der Karte ----------
  const ANSICHTEN = { route: 'tkoerper', editor: 'teditor', luecken: 'tlueckenAnsicht', korr: 'tkorrAnsicht', tourForm: 'ttourForm', touren: 'ttourenAnsicht' };
  let jetzt = 'route', vorher = [];
  let verlauf = false, zurueckOffen = 0;       // höchstens EIN Eintrag im Verlauf, solange eine Unteransicht offen ist ("Zurück" von Android)
  const eingebettet = /[?&]ein=1\b/.test(location.search);    // im Hauptbildschirm: "Zurück" schließt dort das ganze Fenster
  function verlaufMerken() { if (!eingebettet && !verlauf && !zurueckOffen) { history.pushState({ tfTour: 1 }, ''); verlauf = true; } }
  function verlaufLoesen() { if (verlauf) { verlauf = false; zurueckOffen++; history.back(); } }
  window.addEventListener('popstate', () => {
    if (zurueckOffen) { zurueckOffen--; if (!zurueckOffen && jetzt !== 'route') verlaufMerken(); return; }
    verlauf = false;
    zurueck();
    if (jetzt !== 'route') verlaufMerken();
  });

  function zeige(name) {
    if (jetzt === 'editor' && name !== 'editor') ed = null;
    if (jetzt !== name) karte.setzeVorschau([]);    // Hervorhebung gehört zur Ansicht, die man verlässt
    jetzt = name;
    Object.entries(ANSICHTEN).forEach(([n, id]) => $(id).classList.toggle('hide', n !== name));
    $('panel').querySelector('.tpinhalt').scrollTop = 0;
    if (name === 'luecken') lueckenZeichnen();
    if (name === 'korr') korrekturenZeichnen();
    if (name === 'touren') Touren.zeichnen();
    if (name === 'route') { vorher = []; verlaufLoesen(); } else verlaufMerken();
  }
  function oeffne(name) { if (name !== jetzt) vorher.push(jetzt); panelOffen(true); popZu(); zeige(name); }
  function zurueck() { zeige(vorher.pop() || 'route'); }
  document.querySelectorAll('.tpzurueck').forEach(b => { b.onclick = zurueck; });

  // ---------- Rückfrage ----------
  function frage(text, ja) {
    return new Promise(resolve => {
      const dlg = $('tfrage');
      let fertig = false;
      const ende = v => { if (fertig) return; fertig = true; if (dlg.open) dlg.close(); resolve(v); };
      $('tfrageText').textContent = text;
      $('tfrageJa').textContent = ja;
      $('tfrageJa').onclick = () => ende(true);
      $('tfrageNein').onclick = () => ende(false);
      dlg.onclose = () => ende(false);
      dlg.showModal();
    });
  }

  // ---------- Speichern ----------
  function knopfText() {
    const n = seite.korr.eintraege.length;
    const weg = [...seite.stand.stand.values()].filter(s => s.art !== 'ok').length;
    $('tkorrekturen').textContent = 'Korrekturen (' + n + ')' + (weg ? ' · ' + weg + ' nicht zuordenbar' : '');
  }
  // Nach einer Änderung: alles neu anlegen, Tour neu rechnen, Karte und offene Liste auffrischen
  function neuAnwenden() {
    standAnlegen();
    karte.setzeAenderungen(seite.stand.daten, seite.stand.manuell.keys());
    knopfText();
    rechnen();
    if (jetzt === 'luecken') lueckenZeichnen();
    if (jetzt === 'korr') korrekturenZeichnen();
  }
  async function speichern(korr) {
    if (!(await Store.saveKorrekturen(korr))) { await frage('Der Eintrag konnte nicht gespeichert werden.', 'OK'); return false; }
    try { await Store.markDirty(); } catch (e) { /* nur die Erinnerung ans Sichern */ }
    seite.korr = korr;
    neuAnwenden();
    return true;
  }

  // ---------- Vorschlag bestätigen oder ablehnen ----------
  async function vorschlag(zi, ja) {
    const r = seite.zeilen[zi];
    if (!r || r.art !== 'vorschlag') return;
    const s = seite.stand.daten.tour_strecken[r.nr];
    // der ganze Vorschlag, auch wenn die Liste ihn in mehrere Zeilen teilt
    const dabei = new Set(r.kanten);
    const v = seite.vorschlaege.find(x => x.kanten.some(d => dabei.has(d)));
    const kanten = [...new Set((v ? v.kanten : r.kanten).map(d => d >> 1))];
    const eintrag = {
      id: TourKorrektur.neueId(), art: ja ? 'nummer' : 'ablehnung', herkunft: 'vorschlag', nr: s[1], region: s[0].split('/')[0], notiz: '',
      erstellt: new Date().toISOString(), geaendert: new Date().toISOString(), abschnitte: kanten.map(i => TourKorrektur.abschnitt(seite.basis, i))
    };
    await speichern(TourKorrektur.aufnehmen(seite.korr, seite.stand, seite.basis, eintrag, kanten));
  }

  // ---------- Handeintrag ----------
  const lueckenListe = () => seite.luecken || (seite.luecken = TourKorrektur.luecken(seite.stand));

  // Strecken, die an den Betriebsstellen liegen: erst auf dem Weg davor und danach, dann abzweigende
  function nachbarNummern(kontext, kanten) {
    const drin = new Set(kanten), pos = kontext.map((d, j) => (drin.has(d >> 1) ? j : -1)).filter(j => j >= 0);
    const out = [], gesehen = new Set();
    const dazu = i => eff(i)[3].forEach(x => {
      const s = seite.stand.daten.tour_strecken[x], k = s[1] + '|' + s[0].split('/')[0];
      if (!gesehen.has(k)) { gesehen.add(k); out.push({ nr: s[1], region: s[0].split('/')[0], buecher: s[0] }); }
    });
    if (pos.length) {
      for (let j = pos[0] - 1; j >= 0; j--) if (eff(kontext[j] >> 1)[3].length) { dazu(kontext[j] >> 1); break; }
      for (let j = pos[pos.length - 1] + 1; j < kontext.length; j++) if (eff(kontext[j] >> 1)[3].length) { dazu(kontext[j] >> 1); break; }
    }
    const orte = new Set();
    kanten.forEach(i => { orte.add(eff(i)[0]); orte.add(eff(i)[1]); });
    seite.stand.daten.tour_kanten.forEach((k, i) => { if (!drin.has(i) && (orte.has(k[0]) || orte.has(k[1]))) dazu(i); });
    return out.slice(0, 6);
  }

  const artGewaehlt = () => document.querySelector('input[name="edart"]:checked').value;

  function betroffen() {
    if (!ed) return [];
    if (ed.fest) return ed.fest;
    const art = artGewaehlt();
    if (art === 'zwischen') {
      const alles = $('edAlles').checked;
      return [...new Set(TourKorrektur.bereich(ed.kontext, art, { s1: Number($('edVon').value), s2: Number($('edBis').value), alles }, ohneAuto))];
    }
    const pos = art === 'abschnitt' && !$('edAbschnitt').classList.contains('hide') ? Number($('edAbschnitt').value) : ed.pos;
    return [...new Set(TourKorrektur.bereich(ed.kontext, art, { pos }, gleicheArt(pos)))];
  }
  function gleicheArt(pos) {
    const start = ed.kontext[pos] >> 1;
    if (ohne(start)) return ohne;
    const sig = i => eff(i)[3].slice().sort().join();
    const s = sig(start);
    return i => sig(i) === s;
  }

  // Nummern, die laut Daten (ohne Handeinträge) auf den betroffenen Abschnitten liegen
  function nummernDort(kanten) {
    const alle = new Set();
    kanten.forEach(i => { const k = seite.basis.tour_kanten[i]; k[3].concat(k[6] || []).forEach(x => alle.add(x)); });
    return [...alle].map(x => { const s = seite.basis.tour_strecken[x]; return { nr: s[1], buecher: s[0], region: s[0].split('/')[0] }; })
      .sort((a, b) => a.nr.localeCompare(b.nr, 'de', { numeric: true }));
  }
  function auchZeichnen() {
    const box = $('edAuchListe');
    const haupt = $('edNr').value.trim(), region = $('edRegion').value;
    const liste = nummernDort(ed.betroffen).filter(x => !(x.nr === haupt && x.buecher.split('/').includes(region)));
    box.replaceChildren();
    $('edAuch').classList.toggle('hide', !liste.length);
    liste.forEach(x => {
      const zeile = el('div', 'edzeile');
      const label = el('label', 'edwahl');
      const haken = el('input');
      haken.type = 'checkbox';
      const key = x.nr + '|' + x.region;
      haken.checked = !ed.verbergen.has(key);
      haken.dataset.key = key;
      haken.onchange = () => { if (haken.checked) ed.verbergen.delete(key); else ed.verbergen.set(key, { nr: x.nr, region: x.region }); };
      label.append(haken, document.createTextNode(x.nr + ' (' + x.buecher + ')'));
      const b = el('button', 'edhaupt', 'als Haupt');
      b.type = 'button';
      b.onclick = () => { $('edNr').value = x.nr; $('edRegion').value = x.region; ed.verbergen.delete(key); warnung(); auchZeichnen(); };
      zeile.append(label, b);
      box.append(zeile);
    });
  }
  const istSfs = kanten => kanten.length > 0 && kanten.every(i => eff(i)[9] === 1);

  function vorschauZeigen(zoomen) {
    const art = ed.fest ? '' : artGewaehlt();
    $('edAbschnitt').classList.toggle('hide', !(art === 'abschnitt' && ed.auswahl.length > 1));
    $('edZwischen').classList.toggle('hide', art !== 'zwischen');
    const kanten = betroffen();
    ed.betroffen = kanten;
    karte.setzeVorschau(kanten);
    let text = 'Betrifft nichts: bitte zwei verschiedene Stationen wählen.';
    if (kanten.length) {
      const km = kanten.reduce((s, i) => s + eff(i)[2], 0);
      let enden;
      if (ed.fest) { const e = TourKorrektur.enden(ed.eintrag); enden = e.von + ' – ' + e.nach; } else {
        const pos = ed.kontext.map((d, j) => (kanten.includes(d >> 1) ? j : -1)).filter(j => j >= 0);
        const orte = TourKorrektur.wegStationen(seite.stand.daten, ed.kontext);
        enden = name(orte[pos[0]]) + ' → ' + name(orte[pos[pos.length - 1] + 1]);
      }
      text = 'Betrifft ' + anzahlText(kanten.length) + ' (' + zahl(km) + '): ' + enden;
      if (art === 'zwischen' && !$('edAlles').checked) {
        const alle = new Set(TourKorrektur.bereich(ed.kontext, art, { s1: Number($('edVon').value), s2: Number($('edBis').value), alles: true }, ohneAuto));
        if (alle.size > kanten.length) text += '. ' + anzahlText(alle.size - kanten.length) + ' mit Nummer bleiben unverändert.';
      }
    }
    $('edBetrifft').textContent = text;
    $('edSpeichern').disabled = !kanten.length;
    schnellKnoepfe();
    auchZeichnen();
    if (!ed.sfsGeaendert) $('edSfs').checked = istSfs(kanten);
    if (zoomen && kanten.length) requestAnimationFrame(() => requestAnimationFrame(() => karte.zeigeKanten(kanten.map(i => 2 * i))));
  }

  function schnellKnoepfe() {
    const box = $('edSchnell');
    box.replaceChildren();
    nachbarNummern(ed.kontext, ed.betroffen).forEach(x => {
      const b = el('button', '', x.nr + ' (' + x.buecher + ')');
      b.type = 'button';
      b.onclick = () => { $('edNr').value = x.nr; $('edRegion').value = x.region; warnung(); };
      box.append(b);
    });
  }

  function nummerLesen() {
    let t = $('edNr').value.trim().replace(/\s+/g, ' ');
    // "448 Nord" oder "448 (Nord)": Region mit übernehmen
    const m = /^(\S+) \(?([A-Za-zÄÖÜäöüß-]+)\)?$/.exec(t);
    if (m) {
      const r = REGIONEN.find(x => x.toLowerCase() === m[2].toLowerCase().replace('suedost', 'südost'));
      if (r) { t = m[1]; $('edNr').value = t; $('edRegion').value = r; }
    }
    return /^\d{1,4}[a-zA-Z]?(\/\d{0,4}[a-zA-Z]?)?$/.test(t) ? t : null;
  }
  // Hinweis, wenn die Nummer in keinem geladenen Verzeichnis steht (Speichern bleibt möglich)
  function warnung() {
    const nr = /^\d/.test($('edNr').value.trim()) ? $('edNr').value.trim().split(' ')[0] : '';
    const region = $('edRegion').value;
    let text = '';
    if (nr) {
      const da = seite.basis.tour_strecken.filter(s => s[1] === nr);
      if (!da.length) text = 'Achtung: Strecke ' + nr + ' steht in keinem geladenen Verzeichnis (' + seite.basis.regionen.join(', ') + '). Speichern ist trotzdem möglich, z. B. für eine Linie aus einer anderen Region.';
      else if (!da.some(s => s[0].split('/').includes(region))) text = 'Achtung: Strecke ' + nr + ' steht im Verzeichnis ' + [...new Set(da.map(s => s[0]))].join(' und ') + ', nicht in ' + region + '.';
    }
    $('edWarnung').textContent = text;
    $('edWarnung').classList.toggle('hide', !text);
  }

  // opt: { kontext (gerichtete Kanten in Reihenfolge), pos, auswahl: [Positionen], art, eintrag (ändern) }
  function editor(opt) {
    const alt = opt.eintrag || (neuZuordnen && seite.korr.eintraege.find(e => e.id === neuZuordnen)) || null;
    const aendern = !!opt.eintrag;
    if (!aendern && alt) opt.zuordnen = true;
    ed = { kontext: opt.kontext || [], pos: opt.pos || 0, auswahl: opt.auswahl || [], eintrag: alt, zuordnen: !!opt.zuordnen, fest: null, betroffen: [],
      verbergen: new Map((alt && alt.verbergen || []).map(v => [v.nr + '|' + v.region, v])), sfsGeaendert: false };
    if (aendern) ed.fest = [...new Set(seite.stand.stand.get(alt.id).kanten)];
    $('edTitel').textContent = aendern ? 'Eintrag ändern' : ed.zuordnen ? 'Neu zuordnen' : 'Strecke eintragen';
    $('edBereich').classList.toggle('hide', aendern);
    $('edLoeschen').classList.toggle('hide', !aendern);
    $('edFehler').textContent = '';
    const region = $('edRegion');
    region.replaceChildren(...REGIONEN.map(r => new Option(r, r)));
    if (!aendern) {
      const d = ed.kontext[ed.pos], k = eff(d >> 1);
      $('edWo').textContent = 'Abschnitt: ' + name(k[d & 1 ? 1 : 0]) + ' → ' + name(k[d & 1 ? 0 : 1]);
      document.querySelector('input[name="edart"][value="' + (opt.art || 'abschnitt') + '"]').checked = true;
      const orte = TourKorrektur.wegStationen(seite.stand.daten, ed.kontext);
      $('edAbschnitt').replaceChildren(...ed.auswahl.map(j => new Option(name(orte[j]) + ' → ' + name(orte[j + 1]), j)));
      // Vorgabe "zwischen": die zusammenhängende Lücke um den Abschnitt
      let a = ed.pos, b = ed.pos;
      while (a > 0 && ohne(ed.kontext[a - 1] >> 1)) a--;
      while (b + 1 < ed.kontext.length && ohne(ed.kontext[b + 1] >> 1)) b++;
      const optionen = () => orte.map((s, j) => new Option(name(s), j));
      $('edVon').replaceChildren(...optionen());
      $('edBis').replaceChildren(...optionen());
      $('edVon').value = String(a);
      $('edBis').value = String(b + 1);
      // Auf einem Abschnitt mit Nummer will man ersetzen: dann gilt "zwischen" auch für nummerierte
      $('edAlles').checked = !ohne(ed.kontext[ed.pos] >> 1);
      if (opt.zwischen) { $('edVon').value = String(opt.zwischen[0]); $('edBis').value = String(opt.zwischen[1]); }
    } else $('edWo').textContent = anzahlText(ed.fest.length) + ' mit Ihrem Eintrag';
    // bei einem nummerierten Abschnitt ist die jetzige Hauptnummer vorausgefüllt
    const jetzt = !alt && opt.hauptIndex >= 0 ? seite.stand.daten.tour_strecken[opt.hauptIndex] : null;
    $('edNr').value = alt ? alt.nr : jetzt ? jetzt[1] : '';
    $('edNotiz').value = alt ? alt.notiz || '' : '';
    oeffne('editor');
    // Region: wie beim Eintrag, sonst wie beim Nachbarabschnitt
    ed.betroffen = betroffen();
    const nachbar = nachbarNummern(ed.kontext, ed.betroffen)[0];
    region.value = alt ? alt.region : jetzt ? jetzt[0].split('/')[0] : nachbar ? nachbar.region : seite.basis.regionen[0];
    $('edSfs').checked = istSfs(ed.betroffen);
    warnung();
    vorschauZeigen(true);
  }

  async function eintragSpeichern() {
    if (!ed) return;
    const nr = nummerLesen();
    if (!nr) { $('edFehler').textContent = 'Bitte eine Nummer wie 448, 196b oder 50A/B eingeben.'; return; }
    const jetztZeit = new Date().toISOString(), felder = { nr, region: $('edRegion').value, notiz: $('edNotiz').value.trim(), geaendert: jetztZeit,
      verbergen: [...ed.verbergen.values()] };
    if (ed.sfsGeaendert) felder.sfs = $('edSfs').checked;
    let neu;
    if (ed.fest) {      // nur Nummer, Region und Notiz ändern: die Abschnitte bleiben
      neu = Object.assign({}, seite.korr, { eintraege: seite.korr.eintraege.map(e => (e.id === ed.eintrag.id ? Object.assign({}, e, felder) : e)) });
    } else {
      const kanten = ed.betroffen;
      if (!kanten.length) return;
      const eintrag = Object.assign({
        id: ed.zuordnen ? ed.eintrag.id : TourKorrektur.neueId(), art: 'nummer', herkunft: 'manuell', erstellt: ed.zuordnen ? ed.eintrag.erstellt : jetztZeit,
        abschnitte: kanten.map(i => TourKorrektur.abschnitt(seite.basis, i))
      }, felder);
      neu = TourKorrektur.aufnehmen(seite.korr, seite.stand, seite.basis, eintrag, kanten);
      if (ed.zuordnen) zuordnenBeenden();
    }
    if (await speichern(neu)) zurueck();
  }

  async function loeschen(id) {
    const e = seite.korr.eintraege.find(x => x.id === id);
    if (!e) return false;
    const t = TourKorrektur.enden(e);
    if (!(await frage((e.art === 'ablehnung' ? 'Ablehnung ' : 'Eintrag ') + e.nr + ' (' + e.region + '), ' + t.von + ' – ' + t.nach + ' löschen?', 'Löschen'))) return false;
    if (neuZuordnen === id) zuordnenBeenden();
    return speichern(Object.assign({}, seite.korr, { eintraege: seite.korr.eintraege.filter(x => x.id !== id) }));
  }

  $('edSpeichern').onclick = eintragSpeichern;
  $('edLoeschen').onclick = async () => { if (ed && ed.eintrag && await loeschen(ed.eintrag.id)) zurueck(); };
  document.querySelectorAll('input[name="edart"]').forEach(r => { r.onchange = () => vorschauZeigen(true); });
  ['edAbschnitt', 'edVon', 'edBis', 'edAlles'].forEach(id => { $(id).onchange = () => vorschauZeigen(true); });
  $('edNr').addEventListener('input', () => { warnung(); if (ed) auchZeichnen(); });
  $('edSfs').onchange = () => { if (ed) ed.sfsGeaendert = true; };
  $('edNr').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('edNr').blur(); } });
  $('edRegion').onchange = () => { warnung(); if (ed) auchZeichnen(); };

  // ---------- Wege zum Handeintrag ----------
  // aus der Abschnittsliste der Tour
  function ausZeile(zi) {
    const r = seite.zeilen[zi];
    const positionen = r.kanten.map(d => seite.kanten.indexOf(d)).filter(j => j >= 0);
    const manuell = r.art === 'manuell' && seite.stand.manuell.get(r.kanten[0] >> 1);
    if (manuell) { editor({ eintrag: manuell, kontext: seite.kanten }); return; }
    if (r.nr >= 0 && r.art !== 'vorschlag') {      // nummerierte Zeile: Vorgabe "zwischen" ihren Enden
      editor({ kontext: seite.kanten, pos: positionen[0], auswahl: positionen, art: 'zwischen', zwischen: [positionen[0], positionen[positionen.length - 1] + 1], hauptIndex: r.nr });
      return;
    }
    editor({ kontext: seite.kanten, pos: positionen[0], auswahl: positionen, art: 'luecke' });
  }
  // Kante, die ein Tipp meint (auf der Tour oder im Netz), wenn man dort etwas eintragen kann
  function tippZiel(t) {
    if (t.kante !== null && t.kante !== undefined && t.zeile >= 0) {
      return seite.zeilen[t.zeile] ? { aufTour: true, d: t.kante, zi: t.zeile } : null;
    }
    return t.netz !== null && t.netz !== undefined ? { aufTour: false, d: 2 * t.netz } : null;
  }
  const passt = t => !!tippZiel(t);
  function ausKarte(t) {
    const z = tippZiel(t);
    if (!z) return false;
    const i = z.d >> 1, manuell = seite.stand.manuell.get(i);
    if (z.aufTour) {
      abschnittWaehlen(z.zi, false);
      if (manuell) editor({ eintrag: manuell, kontext: seite.kanten });
      else {
        const pos = seite.kanten.indexOf(z.d);
        const r = seite.zeilen[z.zi];
        editor({ kontext: seite.kanten, pos, auswahl: [pos], art: 'abschnitt', hauptIndex: r.art === 'vorschlag' ? -1 : r.nr });
      }
      return true;
    }
    if (manuell) { editor({ eintrag: manuell }); return true; }
    const g = lueckenListe().find(x => x.kanten.some(d => d >> 1 === i));
    if (!g) return false;
    const pos = g.kanten.findIndex(d => d >> 1 === i);
    editor({ kontext: g.kanten, pos, auswahl: [pos], art: 'abschnitt' });
    return true;
  }

  // ---------- Modus "Lücken" ----------
  let lueckenAn = false;
  function lueckenSchalten(an) {
    lueckenAn = an;
    $('lueckenBtn').setAttribute('aria-pressed', String(an));
    $('lueckenListe').classList.toggle('hide', !an);
    karte.setzeLuecken(an);
    if (!an && jetzt === 'luecken') zeige('route');
  }
  $('lueckenBtn').onclick = () => { popZu(); lueckenSchalten(!lueckenAn); };
  $('lueckenListe').onclick = () => oeffne('luecken');

  function lueckenZeichnen() {
    const alle = lueckenListe();
    const hauptGeht = TourKorrektur.hatHauptbahnAngabe(seite.basis);
    $('lkHaupt').disabled = !hauptGeht;
    $('lkHauptHinweis').classList.toggle('hide', hauptGeht);
    const lang = $('lkLang').checked, haupt = hauptGeht && $('lkHaupt').checked;
    const liste = alle.filter(g => (!lang || g.km > 1) && (!haupt || g.haupt));
    const summe = l => zahl(l.reduce((s, g) => s + g.km, 0));
    const luecke = n => n + (n === 1 ? ' Lücke' : ' Lücken');
    $('lkSumme').textContent = luecke(liste.length) + ' · ' + summe(liste) + (liste.length < alle.length ? ' (von insgesamt ' + alle.length + ' · ' + summe(alle) + ')' : '');
    const box = $('lkListe');
    box.replaceChildren();
    const teile = document.createDocumentFragment();
    liste.forEach(g => {
      const li = el('li');
      const b = el('button', 'tpabschnitt lkzeile');
      b.type = 'button';
      const neben = [...new Set(g.angrenzend.map(x => seite.stand.daten.tour_strecken[x][1]))].sort((a, c) => a.localeCompare(c, 'de', { numeric: true }));
      b.append(el('b', 'lkname', name(g.von) + ' → ' + name(g.nach)), el('span', 'tourkm', zahl(g.km)),
        el('span', 'tourauch', [anzahlText(g.kanten.length), g.haupt ? 'Hauptstrecke' : '', neben.length ? 'daneben: ' + neben.slice(0, 5).join(', ') : ''].filter(Boolean).join(' · ')));
      b.onclick = () => editor({ kontext: g.kanten, pos: 0, auswahl: g.kanten.map((_, j) => j), art: 'luecke' });
      li.append(b);
      teile.append(li);
    });
    box.append(teile);
  }
  ['lkLang', 'lkHaupt'].forEach(id => {
    $(id).checked = speicher.get('tf.' + id) === '1';
    $(id).onchange = () => { speicher.set('tf.' + id, $(id).checked ? '1' : '0'); lueckenZeichnen(); };
  });

  // ---------- Liste "Korrekturen" ----------
  function zuordnenBeenden() {
    neuZuordnen = null;
    $('tzuordnen').classList.add('hide');
  }
  function korrekturenZeichnen() {
    const box = $('koListe');
    box.replaceChildren();
    const liste = seite.korr.eintraege.slice().sort((a, b) => String(b.geaendert || b.erstellt).localeCompare(String(a.geaendert || a.erstellt)));
    if (!liste.length) box.append(el('li', 'mut', 'Noch keine Einträge.'));
    liste.forEach(e => {
      const s = seite.stand.stand.get(e.id) || { art: 'weg', kanten: [], fehlt: e.abschnitte.length };
      const t = TourKorrektur.enden(e);
      const li = el('li', 'korr ' + s.art);
      li.dataset.id = e.id;
      li.append(el('p', 'tournr', (e.art === 'ablehnung' ? 'Vorschlag abgelehnt: ' : '') + e.nr + ' (' + e.region + ')'),
        el('p', 'korrwo', t.von + ' – ' + t.nach + ' · ' + zahl(t.km) + ' · ' + anzahlText(e.abschnitte.length)),
        el('p', 'mut', datum(e.geaendert || e.erstellt) + (e.herkunft === 'vorschlag' ? ' · aus Vorschlag' : '') + (e.notiz ? ' · ' + e.notiz : '')));
      if (s.art !== 'ok') li.append(el('p', 'schlecht', s.art === 'weg' ? 'nicht mehr zuordenbar' : 'teilweise nicht mehr zuordenbar (' + s.fehlt + ' von ' + e.abschnitte.length + ')'));
      const knoepfe = el('div', 'tpknoepfe');
      const knopf = (text, cls, fn) => { const b = el('button', cls, text); b.type = 'button'; b.onclick = fn; knoepfe.append(b); };
      if (s.kanten.length) knopf('Zeigen', 'kozeigen', () => { karte.setzeVorschau(s.kanten); panelOffen(!hochkantSchmal()); karte.zeigeKanten(s.kanten.map(i => 2 * i)); });
      if (e.art !== 'ablehnung') {
        if (s.art === 'ok') knopf('Ändern', 'koaendern', () => editor({ eintrag: e }));
        else knopf('Neu zuordnen', 'koneu', () => {
          neuZuordnen = e.id;
          $('tzuordnenText').textContent = 'Neu zuordnen: ' + e.nr + ' (' + e.region + '), früher ' + t.von + ' – ' + t.nach + '. Jetzt den Abschnitt antippen (Karte, Liste oder „Lücken“).';
          $('tzuordnen').classList.remove('hide');
          lueckenSchalten(true);
          zeige('route');
        });
      }
      knopf('Löschen', 'koweg', () => loeschen(e.id));
      li.append(knoepfe);
      box.append(li);
    });
    $('koAlle').disabled = !liste.length;
  }
  $('tkorrekturen').onclick = () => oeffne('korr');
  $('tzuordnenAus').onclick = zuordnenBeenden;
  $('koAlle').onclick = async () => {
    const n = seite.korr.eintraege.length;
    if (!(await frage('Alle ' + n + ' Korrekturen löschen? Das lässt sich nicht rückgängig machen.', 'Alle löschen'))) return;
    zuordnenBeenden();
    await speichern(TourKorrektur.leer());
  };
  function nachDaten() {
    zeige('route');
    knopfText();
    karte.setzeLuecken(lueckenAn);
  }

  return { oeffne, zurueck, frage, ausZeile, ausKarte, passt, vorschlag, nachDaten, neuAnwenden, lueckenSchalten, ansicht: () => jetzt, offen: () => ed };
})();
