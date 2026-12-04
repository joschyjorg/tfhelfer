'use strict';
// Seite "Tour planen": gespeicherte Touren ("Meine Touren"). Persönlich, nur auf dem Gerät, Teil der Sicherung.
// Gemerkt werden die Punkte (Betriebsstellen mit Ril 100, Name, Lage) und der Schalter, nicht der Weg:
// beim Öffnen wird mit den jetzigen Daten und Handeinträgen neu gerechnet.

const Touren = (() => {
  let touren = [], bearbeitet = null;      // bearbeitet: id beim Umbenennen, null = neue Tour
  const leer = () => ({ format: 'tf-helfer-touren', format_version: 1, touren: [] });
  const knopfText = () => { $('ttouren').textContent = 'Meine Touren (' + touren.length + ')'; };

  async function laden() {
    const d = await Store.loadTouren();
    touren = d ? d.touren : [];
    knopfText();
    if (Bearbeiten.ansicht() === 'touren') zeichnen();
  }
  async function speichern(neu) {
    if (!(await Store.saveTouren(Object.assign(leer(), { touren: neu })))) return false;
    try { await Store.markDirty(); } catch (e) { /* nur die Erinnerung ans Sichern */ }
    touren = neu;
    knopfText();
    if (Bearbeiten.ansicht() === 'touren') zeichnen();
    return true;
  }
  const wegText = punkte => punkte.map(p => p.name.replace('Hauptbahnhof', 'Hbf')).join(' – ');

  function formular(tour) {
    bearbeitet = tour ? tour.id : null;
    const punkte = tour ? tour.punkte : seite.punkte.map(i => TourKorrektur.stelle(seite.basis, i));
    $('tfTitel').textContent = tour ? 'Tour umbenennen' : 'Tour speichern';
    $('tfWeg').textContent = wegText(punkte) + (((tour ? tour.sfsMeiden : seite.meiden)) ? ' · Schnellfahrstrecken meiden' : ' · mit Schnellfahrstrecken');
    $('tfName').value = tour ? tour.name : wegText([punkte[0], punkte[punkte.length - 1]]);
    $('tfNotiz').value = tour ? tour.notiz || '' : '';
    $('tfFehler').textContent = '';
    Bearbeiten.oeffne('tourForm');
  }
  $('tspeichern').onclick = () => { if (seite.punkte.length >= 2) formular(null); };
  $('tfSpeichern').onclick = async () => {
    const name = $('tfName').value.trim(), notiz = $('tfNotiz').value.trim();
    if (!name) { $('tfFehler').textContent = 'Bitte einen Namen eingeben.'; return; }
    const jetzt = new Date().toISOString();
    const neu = bearbeitet
      ? touren.map(t => (t.id === bearbeitet ? Object.assign({}, t, { name, notiz, geaendert: jetzt }) : t))
      : touren.concat({ id: TourKorrektur.neueId(), name, notiz, sfsMeiden: seite.meiden, punkte: seite.punkte.map(i => TourKorrektur.stelle(seite.basis, i)), erstellt: jetzt, geaendert: jetzt });
    if (!(await speichern(neu))) { $('tfFehler').textContent = 'Die Tour konnte nicht gespeichert werden.'; return; }
    Bearbeiten.zurueck();
  };

  function oeffnen(tour) {
    const f = TourKorrektur.finder(seite.basis);
    const gefunden = tour.punkte.map(p => f.station(p));
    const fehlt = tour.punkte.filter((p, j) => gefunden[j] === null).map(p => p.name);
    if (fehlt.length) { $('toMeldung').textContent = '„' + tour.name + '“ kann nicht geöffnet werden: ' + fehlt.join(', ') + ' fehlt in den jetzigen Daten.'; return; }
    meidenSetzen(tour.sfsMeiden !== false);
    Bearbeiten.zurueck();
    punkteAendern(gefunden);
    if (seite.zeilen.length) requestAnimationFrame(() => karte.zeigeKanten(seite.kanten));
  }

  function zeichnen() {
    const box = $('toListe');
    box.replaceChildren();
    $('toMeldung').textContent = '';
    if (!touren.length) box.append(el('li', 'mut', 'Noch keine Touren gespeichert.'));
    touren.slice().sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true })).forEach(t => {
      const li = el('li', 'korr');
      li.dataset.id = t.id;
      li.append(el('p', 'tournr', t.name), el('p', 'korrwo', wegText(t.punkte)),
        el('p', 'mut', (t.sfsMeiden !== false ? 'Schnellfahrstrecken meiden' : 'mit Schnellfahrstrecken') + (t.notiz ? ' · ' + t.notiz : '')));
      const knoepfe = el('div', 'tpknoepfe');
      const knopf = (text, cls, fn) => { const b = el('button', cls, text); b.type = 'button'; b.onclick = fn; knoepfe.append(b); };
      const kopie = (zusatz, punkte) => speichern(touren.concat(Object.assign({}, t, { id: TourKorrektur.neueId(), name: t.name + zusatz, punkte, erstellt: new Date().toISOString(), geaendert: new Date().toISOString() })));
      knopf('Öffnen', 'primary tooeffnen', () => oeffnen(t));
      knopf('Rückfahrt', 'torueck', () => kopie(' (Rückfahrt)', t.punkte.slice().reverse()));
      knopf('Umbenennen', 'toname', () => formular(t));
      knopf('Duplizieren', 'todoppel', () => kopie(' (Kopie)', t.punkte.slice()));
      knopf('Löschen', 'toweg', async () => {
        if (await Bearbeiten.frage('Tour „' + t.name + '“ löschen?', 'Löschen')) await speichern(touren.filter(x => x.id !== t.id));
      });
      li.append(knoepfe);
      box.append(li);
    });
  }
  $('ttouren').onclick = () => Bearbeiten.oeffne('touren');

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') laden(); });
  document.addEventListener('DOMContentLoaded', laden);

  return { laden, zeichnen, liste: () => touren };
})();
