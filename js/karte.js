'use strict';
// Ansicht "Karte" des Hauptbildschirms: das Gleisnetz mit Streckennummern (gleiche Zeichnung wie "Tour planen"),
// die Route hervorgehoben, darüber die eigene Position. "Linie" ist die bisherige Ansicht (map.js).
// Sparsam: Die Netzkarte wird nur neu gezeichnet, wenn sich der Ausschnitt ändert. Die Position liegt auf einer
// eigenen, durchsichtigen Fläche und wird allein neu gemalt.
// Wird nach app.js, details.js und daten.js geladen.

const Karte = (() => {
  const SICHT_KM = 8;            // beim ersten Zeigen: so viele km in der kürzeren Seite
  const NACHZIEHEN = 0.2;        // "Folgen": erst neu zentrieren, wenn die Position so weit (Anteil) von der Mitte weg ist
  const canvas = $('netz'), oben = $('netzpos'), octx = oben.getContext('2d');
  let art = store.get('tf.ansicht') === 'linie' ? 'linie' : 'karte';
  let tk = null, datenStand = null, grenzen = null;
  let folgt = true, lage = null, richtung = 0, zustand = '', andere = [], raf = 0;
  const zaehler = { karte: 0, position: 0 };      // für Prüfungen: wie oft wurde gezeichnet

  const sichtbar = () => !!tk && art === 'karte';
  const verfuegbar = () => FahrtNetz.bereit();

  function anlegen() {
    if (tk) return;
    tk = TourKarte.create(canvas, {
      kopf: 215,
      tipp: t => { if (t.station !== null && t.station !== undefined) openDetails(FahrtNetz.idVon(t.station)); },
      bewegt: () => { if (folgt) { folgt = false; knopf(); } },
      gezeichnet: () => { zaehler.karte++; positionMalen(); },
      anfang: () => { if (lage) tk.zentriere(lage.lat, lage.lon, jeKmStart()); else if (state.route) zeigeAlles(); else tk.deutschland(); }
    });
    if (grenzen) tk.setzeHintergrund(grenzen);
  }
  const jeKmStart = () => Math.max(20, Math.min(canvas.clientWidth, canvas.clientHeight) / SICHT_KM);

  // ---------- Daten und Route ----------
  function daten() {
    if (!verfuegbar()) { datenStand = null; anzeigen(); return; }
    if (art === 'karte' && datenStand !== FahrtNetz.daten()) { anzeigen(); laden(); }
    anzeigen();
  }
  function laden() {
    anlegen();
    datenStand = FahrtNetz.daten();
    tk.setzeDaten(datenStand);
    route();
  }
  // Route als Zeilen je Streckennummer (wie in "Tour planen")
  function route() {
    if (!tk || datenStand !== FahrtNetz.daten()) return;
    const r = state.route;
    if (!r || !r.kanten || r.daten !== datenStand) { tk.setzeRoute(null, []); return; }
    const d = FahrtNetz.daten();
    const zeilen = TourNetz.zeilen(FahrtNetz.netz(), r.kanten)
      .map(z => ({ kanten: z.kanten, nr: z.nr, art: z.art, schild: z.nr >= 0 ? d.tour_strecken[z.nr][1] : '' }));
    const liste = r.punkte || [];
    const punkte = liste.map((p, j) => ({ station: FahrtNetz.index(p), kurz: j === 0 ? 'A' : j === liste.length - 1 ? 'Z' : String(j) }))
      .filter(p => p.station !== null);
    tk.setzeRoute({ zeilen, punkte }, punkte);
  }

  // ---------- Umschalten ----------
  function anzeigen() {
    const netzAn = art === 'karte' && verfuegbar();
    canvas.classList.toggle('hide', !netzAn);
    oben.classList.toggle('hide', !netzAn);
    $('map').classList.toggle('hide', netzAn);
    $('netzQuelle').classList.toggle('hide', !netzAn);
    $('ansicht').classList.toggle('hide', !verfuegbar());
    $('artKarte').setAttribute('aria-pressed', String(netzAn));
    $('artLinie').setAttribute('aria-pressed', String(!netzAn));
    knopf();
  }
  function knopf() {
    const an = art === 'karte' && verfuegbar() ? folgt : map.isFollowing();
    $('zfollow').setAttribute('aria-pressed', String(an));
  }
  function setArt(a) {
    art = a;
    store.set('tf.ansicht', a);
    anzeigen();
    if (a === 'karte' && verfuegbar()) {
      if (datenStand !== FahrtNetz.daten()) laden();
      else { tk.neu(); if (folgt) nachziehen(true); }
    } else map.redraw();
  }

  // ---------- Folgen ----------
  function folgen() {
    folgt = true;
    knopf();
    if (sichtbar()) nachziehen(true);
  }
  function zeigeAlles() {
    folgt = false;
    knopf();
    if (tk && state.route && state.route.kanten && state.route.daten === datenStand) tk.zeigeKanten(state.route.kanten);
  }
  function nachziehen(sofort) {
    if (!sichtbar() || !lage || !canvas.clientWidth) return;
    const q = tk.bildLL(lage.lat, lage.lon), w = canvas.clientWidth, h = canvas.clientHeight;
    const weg = Math.hypot(q[0] - w / 2, q[1] - h / 2);
    if (!sofort && weg <= Math.min(w, h) * NACHZIEHEN) return;
    const a = tk.ansicht();
    tk.zentriere(lage.lat, lage.lon, a.pxJeKm < 4 ? jeKmStart() : undefined);
  }

  // ---------- Position ----------
  // art: '' normal, 'ab' auf anderer Linie, 'geschaetzt' ohne Signal weitergerechnet
  function position(pos, kurs) {
    lage = pos;
    richtung = kurs;
    if (!sichtbar()) return;
    if (folgt) nachziehen(false);
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; positionMalen(); });
  }
  function setZustand(z, kanten) {
    map.setArt(z);
    const neu = (kanten || []).join(',');
    if (tk && datenStand === FahrtNetz.daten() && neu !== andere.join(',')) tk.setzeVorschau(kanten || []);
    andere = kanten || [];
    if (z !== zustand) { zustand = z; positionMalen(); }
  }
  function positionMalen() {
    if (!sichtbar()) return;
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (oben.width !== Math.round(w * dpr) || oben.height !== Math.round(h * dpr)) { oben.width = Math.round(w * dpr); oben.height = Math.round(h * dpr); }
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    octx.clearRect(0, 0, w, h);
    if (!lage) return;
    zaehler.position++;
    const cs = getComputedStyle(document.documentElement), f = n => cs.getPropertyValue(n).trim();
    const grau = $('netz') && state.q !== 'ok';
    const farbe = zustand === 'ab' ? f('--warnbg') : zustand === 'geschaetzt' || grau ? f('--mut') : f('--route');
    const q = tk.bildLL(lage.lat, lage.lon);
    octx.save();
    octx.translate(q[0], q[1]);
    octx.beginPath(); octx.arc(0, 0, 22, 0, 7);
    if (zustand === 'geschaetzt') {         // nur geschätzt: hohler, gestrichelter Kreis
      octx.fillStyle = f('--mapbg'); octx.globalAlpha = 0.6; octx.fill(); octx.globalAlpha = 1;
      octx.setLineDash([7, 5]); octx.lineWidth = 5; octx.strokeStyle = f('--tx'); octx.stroke(); octx.setLineDash([]);
      octx.beginPath(); octx.arc(0, 0, 6, 0, 7); octx.fillStyle = f('--tx'); octx.fill();
    } else {
      octx.fillStyle = farbe; octx.globalAlpha = 0.28; octx.fill(); octx.globalAlpha = 1;
      octx.rotate(richtung * Geo.D2R);
      octx.beginPath();
      octx.moveTo(0, -18); octx.lineTo(13, 15); octx.lineTo(0, 7); octx.lineTo(-13, 15); octx.closePath();
      octx.fillStyle = farbe; octx.fill(); octx.lineWidth = 3; octx.strokeStyle = f('--tx'); octx.lineJoin = 'round'; octx.stroke();
    }
    octx.restore();
  }

  function hintergrund(d) {
    grenzen = d;
    if (tk) tk.setzeHintergrund(d);
  }

  $('artKarte').onclick = () => setArt('karte');
  $('artLinie').onclick = () => setArt('linie');
  $('zfollow').addEventListener('click', () => { folgen(); });
  $('zall').addEventListener('click', () => { if (sichtbar()) zeigeAlles(); });
  map.onViewChange = knopf;
  // Hell/Dunkel: die Netzkarte liest ihre Farben beim Zeichnen
  const neuMalen = () => { if (tk) { tk.neu(); positionMalen(); } };
  new MutationObserver(neuMalen).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', neuMalen);     // "Automatisch"

  return {
    daten, route, position, setZustand, folgen, hintergrund, setArt,
    art: () => (sichtbar() ? 'karte' : 'linie'),
    // für Prüfungen
    tk: () => tk, zaehler, istFolgen: () => folgt, andere: () => andere.slice()
  };
})();
