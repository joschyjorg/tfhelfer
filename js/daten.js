'use strict';
// Info-Bereich "Daten auf dem Tablet": Sichern, Laden, Erinnerung, dauerhafter Speicher, Bildschirm an, Service Worker.
// Wird nach app.js und details.js geladen.

const ERINNERUNG_TAGE = 14;
let meta = { lastBackup: null, dirty: false };

function hasPersonalData() {
  return !!(state.roh && state.roh.stations && Object.keys(state.roh.stations).length);
}
let korrekturZahl = 0;    // Handeinträge zu "Tour planen" (auch sie gehören in die Sicherung)
function daysSince(iso) {
  if (!iso) return null;
  const ms = Date.now() - new Date(iso).getTime();
  return Math.max(0, Math.floor(ms / 86400000));
}
function fmtLocalDate(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const p = n => String(n).padStart(2, '0');
  return p(d.getDate()) + '.' + p(d.getMonth() + 1) + '.' + d.getFullYear();
}
function msg(text, isError) {
  const m = $('dataMsg');
  m.textContent = text || '';
  m.classList.toggle('bad', !!isError);
}

// ---------- Anzeige: Info und Erinnerung auf dem Hauptbildschirm ----------
async function updateDataUi() {
  const korr = await Store.loadKorrekturen();
  const touren = await Store.loadTouren();
  korrekturZahl = (korr ? korr.eintraege.length : 0) + (touren ? touren.touren.length : 0) + (state.korr ? state.korr.eintraege.length : 0);
  const has = hasPersonalData() || korrekturZahl > 0;
  const d = daysSince(meta.lastBackup);
  let line;
  if (!has) line = 'Keine persönlichen Daten auf dem Tablet. Mit „Laden“ eine Datei (personal.json oder Sicherung) einlesen.';
  else if (meta.lastBackup) line = 'Letzte Sicherung: ' + fmtLocalDate(meta.lastBackup) + (d === 0 ? ' (heute)' : ' (vor ' + d + ' Tagen)') + (meta.dirty ? '. Es gibt ungesicherte Änderungen.' : '.');
  else line = 'Noch keine Sicherung gemacht.' + (meta.dirty ? ' Es gibt ungesicherte Änderungen.' : '');
  $('dataInfo').textContent = line;
  $('btnSichern').disabled = !has;
  const prev = await Store.loadBeforeLoad();
  $('btnRestore').classList.toggle('hide', !(prev && prev.data));

  // Erinnerung (kleine Leiste, kein Fenster)
  let why = '';
  if (has) {
    if (meta.dirty) why = 'Ungesicherte Änderungen.';
    else if (!meta.lastBackup) why = 'Noch keine Sicherung.';
    else if (d > ERINNERUNG_TAGE) why = 'Letzte Sicherung vor ' + d + ' Tagen.';
  }
  $('remind').classList.toggle('hide', !why);
  if (why) $('remindText').textContent = why + ' Bitte sichern.';
}

async function updateSysInfo() {
  const parts = [];
  parts.push('Speicher: ' + (Store.isPersistentDb() ? 'IndexedDB' : 'nur vorübergehend (IndexedDB nicht verfügbar)'));
  try {
    if (navigator.storage && navigator.storage.persisted) {
      parts.push('dauerhaft geschützt: ' + ((await navigator.storage.persisted()) ? 'ja' : 'nein'));
    }
  } catch (e) { /* ignorieren */ }
  parts.push('Bildschirm bleibt an: ' + (wakeLock ? 'ja' : (('wakeLock' in navigator) ? 'nein' : 'nicht unterstützt')));
  $('sysInfo').textContent = parts.join(' · ');
}

// ---------- Bestätigung ----------
function confirmAsk(title, text, yes) {
  return new Promise(resolve => {
    $('confirmTitle').textContent = title;
    $('confirmText').textContent = text;
    $('confirmYes').textContent = yes;
    const dlg = $('confirmDlg');
    let done = false;
    const fin = v => { if (done) return; done = true; resolve(v); if (dlg.open) dlg.close(); };
    $('confirmYes').onclick = () => fin(true);
    $('confirmNo').onclick = () => fin(false);
    dlg.onclose = () => fin(false);
    dlg.showModal();
  });
}

// ---------- Daten ersetzen (Laden / Wiederherstellen) ----------
async function replaceData(personal, merkpunkte, opts) {
  // Handeinträge: nur ersetzen, wenn die Datei welche enthält; die bisherigen werden mit aufbewahrt
  const korrJetzt = await Store.loadKorrekturen();
  await Store.saveKorrekturenVorLaden(korrJetzt || { format: 'tf-helfer-korrekturen', format_version: 1, eintraege: [] });
  if (opts && opts.korrekturen) await Store.saveKorrekturen(opts.korrekturen);
  await Store.saveDatenKorrVorLaden((await Store.loadDatenKorr()) || DatenKorrektur.leer());
  if (opts && opts.datenKorr) await Store.saveDatenKorr(opts.datenKorr);
  await Store.saveTourenVorLaden((await Store.loadTouren()) || { format: 'tf-helfer-touren', format_version: 1, touren: [] });
  if (opts && opts.touren) await Store.saveTouren(opts.touren);
  const prev = await Store.loadPersonal();
  if (prev && prev.stations && Object.keys(prev.stations).length) await Store.saveBeforeLoad(prev); // „letzte Version vor Laden“
  await Store.savePersonal(personal);
  if (merkpunkte) await Store.saveMerkpunkte(merkpunkte);
  state.roh = personal;
  state.korr = (await Store.loadDatenKorr()) || DatenKorrektur.leer();
  datenNeuAufbauen();
  // Eine geladene Datei ist selbst eine Kopie (liegt auf dem PC oder im Download-Ordner)
  meta = opts && opts.fromRestore ? Object.assign({}, meta, { dirty: true }) : { lastBackup: new Date().toISOString(), dirty: false };
  await Store.saveMeta(meta);
  if (state.route) render();
  await updateDataUi();
}

async function doLaden(file) {
  msg('');
  let text;
  try { text = await file.text(); } catch (e) { msg('Die Datei konnte nicht gelesen werden.', true); return; }
  const r = parseDatei(text);
  if (!r.ok) { msg(r.fehler, true); return; }
  if (r.nurTour) {   // nur "Tour planen": die übrigen Daten bleiben unberührt
    if (!(await Store.saveTour(r.tour))) { msg('Die Tour-Daten konnten nicht gespeichert werden.', true); return; }
    await updateDataUi();
    await orteLaden();
    msg('Geladen: Daten für „Tour planen“ (' + r.anzahl + ' Betriebsstellen, ganz Deutschland; Streckennummern: ' + (r.tour.regionen || []).join(', ') + '). Die übrigen Daten wurden nicht geändert.');
    return;
  }
  if (r.nurTouren) {   // nur Touren: sie kommen zu den vorhandenen dazu
    if (!(await Store.saveTouren(tourenDazu(await Store.loadTouren(), r.touren)))) { msg('Die Touren konnten nicht gespeichert werden.', true); return; }
    try { await Store.markDirty(); } catch (e) { /* nur Erinnerung */ }
    await updateDataUi();
    msg('Geladen: ' + r.anzahl + (r.anzahl === 1 ? ' Tour' : ' Touren') + ' zu „Meine Touren“ hinzugefügt. Die übrigen Daten wurden nicht geändert.');
    return;
  }
  // Sicherung ohne Betriebsstellen (z. B. vom Telefon, nur mit Handeinträgen): die vorhandenen Daten bleiben
  if (!r.anzahl && (r.korrekturen || r.tour || r.touren || r.datenKorr)) {
    if (r.datenKorr) {
      const alt = state.korr;
      if (alt && alt.eintraege.length) {
        const ja = await confirmAsk('Korrekturen ersetzen', 'Die ' + alt.eintraege.length + ' Korrekturen zu den Betriebsstellen werden durch die ' + r.datenKorr.eintraege.length + ' aus der Datei ersetzt.', 'Ersetzen');
        if (!ja) { msg('Abgebrochen. Nichts wurde geändert.'); return; }
        await Store.saveDatenKorrVorLaden(alt);
      }
      state.korr = r.datenKorr;
      await korrGeaendert();
    }
    if (r.touren) await Store.saveTouren(tourenDazu(await Store.loadTouren(), r.touren));
    if (r.korrekturen) {
      const alt = await Store.loadKorrekturen();
      if (alt && alt.eintraege.length) {
        const ja = await confirmAsk('Korrekturen ersetzen', 'Die ' + alt.eintraege.length + ' Korrekturen auf diesem Gerät werden durch die ' + r.korrekturen.eintraege.length + ' aus der Datei ersetzt.', 'Ersetzen');
        if (!ja) { msg('Abgebrochen. Nichts wurde geändert.'); return; }
        await Store.saveKorrekturenVorLaden(alt);
      }
      await Store.saveKorrekturen(r.korrekturen);
    }
    if (r.tour) await Store.saveTour(r.tour);
    await updateDataUi();
    msg('Geladen aus ' + file.name + ': nur eigene Einträge (Korrekturen, Tour planen). Die Betriebsstellen-Daten wurden nicht geändert.');
    return;
  }
  if (hasPersonalData()) {
    const ok = await confirmAsk('Daten ersetzen',
      'Alle Daten auf dem Tablet werden ersetzt. Datei: ' + file.name + ' (' + r.art + ', ' + r.anzahl + ' Betriebsstellen). ' +
      'Die bisherigen Daten werden vorher als „letzte Version vor Laden“ aufbewahrt.', 'Ersetzen');
    if (!ok) { msg('Abgebrochen. Nichts wurde geändert.'); return; }
  }
  await replaceData(r.personal, r.merkpunkte, { korrekturen: r.korrekturen, touren: r.touren, datenKorr: r.datenKorr });
  if (r.tour) { await Store.saveTour(r.tour); await orteLaden(); }   // fehlt sie in der Datei, bleiben vorhandene Tour-Daten erhalten
  msg('Geladen: ' + r.anzahl + ' Betriebsstellen' + (r.korrekturen ? ' und ' + r.korrekturen.eintraege.length + ' Korrekturen zu „Tour planen“' : '') + (r.datenKorr ? ', ' + r.datenKorr.eintraege.length + ' Korrekturen zu Betriebsstellen' : '') + ' aus ' + file.name + '.');
}

async function doRestore() {
  const prev = await Store.loadBeforeLoad();
  if (!prev || !prev.data) return;
  const ok = await confirmAsk('Vorherige Version wiederherstellen',
    'Alle Daten auf dem Tablet werden ersetzt durch die Version vom ' + fmtLocalDate(prev.savedAt) + ' („letzte Version vor Laden“). Die jetzigen Daten werden dafür aufbewahrt.', 'Wiederherstellen');
  if (!ok) return;
  const korr = await Store.loadKorrekturenVorLaden();
  await replaceData(prev.data, null, { fromRestore: true, korrekturen: korr, touren: await Store.loadTourenVorLaden(), datenKorr: await Store.loadDatenKorrVorLaden() });
  msg('Vorherige Version wiederhergestellt.');
}

// ---------- Sichern ----------
async function doSichern() {
  const korr = await Store.loadKorrekturen(), touren = await Store.loadTouren();
  if (!hasPersonalData() && !(korr && korr.eintraege.length) && !(touren && touren.touren.length) && !state.korr.eintraege.length) { msg('Keine Daten zum Sichern.', true); return; }
  const data = buildSicherung(state.roh, await Store.loadMerkpunkte(), await Store.loadTour(), korr, touren, state.korr);
  const name = sicherungFileName(new Date());
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  meta = { lastBackup: new Date().toISOString(), dirty: false };
  await Store.saveMeta(meta);
  await updateDataUi();
  msg('Gesichert als ' + name + ' (Ordner Downloads).');
}

// ---------- Bildschirm an (Wake Lock) ----------
let wakeLock = null;
async function holdAwake() {
  if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; updateSysInfo(); });
  } catch (e) { wakeLock = null; }
  updateSysInfo();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') holdAwake(); });

// ---------- Start ----------
let datenStarted = false;
async function datenInit() {
  if (datenStarted) { meta = await Store.loadMeta(); await updateDataUi(); return; }
  datenStarted = true;
  meta = await Store.loadMeta();
  await updateDataUi();
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) { /* ignorieren */ }
  holdAwake();
  updateSysInfo();
}

$('btnSichern').onclick = doSichern;
$('remindBtn').onclick = doSichern;
$('btnLaden').onclick = () => $('fileIn').click();
$('fileIn').onchange = e => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) doLaden(f); };
$('btnRestore').onclick = doRestore;
$('infoBtn').addEventListener('click', () => { updateDataUi(); updateSysInfo(); });

// ---------- Offline: Service Worker ----------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => { /* ohne Offline-Cache weiterarbeiten */ }); });
}

// "Tour planen" ist eine eigene Seite (eigene Installation möglich); ihre Daten werden erst dort gelesen
$('tourBtn').onclick = () => { $('menuDlg').close(); modalHistory.whenIdle(() => { location.href = 'tour/?von=helfer'; }); };

window.tfData = { replaceData, doLaden, doSichern, parseDatei, getMeta: () => meta };
