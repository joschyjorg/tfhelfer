'use strict';
// Speicher für die persönlichen Daten: IndexedDB im Browser des Tablets.
// Die persönlichen Daten (Format wie personal.json) liegen NIE auf dem Server. Sie kommen nur per "Laden" auf das Gerät.
// Ohne persönliche Daten läuft die App trotzdem (nur Karte und Netz aus network.json).

const SICHERUNG_FORMAT = 'tf-helfer-sicherung';
const SICHERUNG_VERSION = 1;

const Store = (function () {
  const DB_NAME = 'tf-helfer', STORE = 'kv';
  let db = null;
  let memory = {};            // Notlösung, falls IndexedDB nicht verfügbar ist (z. B. privates Fenster)
  let usable = false;

  function open() {
    return new Promise(resolve => {
      if (!window.indexedDB) { resolve(false); return; }
      let req;
      try { req = indexedDB.open(DB_NAME, 1); } catch (e) { resolve(false); return; }
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
      req.onsuccess = () => { db = req.result; usable = true; resolve(true); };
      req.onerror = () => resolve(false);
      req.onblocked = () => resolve(false);
    });
  }
  function get(key) {
    if (!usable) return Promise.resolve(memory[key] === undefined ? null : memory[key]);
    return new Promise(resolve => {
      try {
        const r = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
        r.onsuccess = () => resolve(r.result === undefined ? null : r.result);
        r.onerror = () => resolve(null);
      } catch (e) { resolve(null); }
    });
  }
  function set(key, value) {
    if (!usable) { memory[key] = value; return Promise.resolve(true); }
    return new Promise(resolve => {
      try {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(value, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch (e) { resolve(false); }
    });
  }

  const ready = open();
  const defaultMeta = () => ({ lastBackup: null, dirty: false });

  return {
    ready,
    isPersistentDb: () => usable,
    // --- persönliche Daten (Format wie personal.json)
    async loadPersonal() { await ready; const r = await get('personal'); return r && r.data ? r.data : null; },
    async savePersonal(data) { await ready; return set('personal', { data, savedAt: new Date().toISOString() }); },
    async loadBeforeLoad() { await ready; return get('personal-vor-laden'); },
    async saveBeforeLoad(data) { await ready; return set('personal-vor-laden', { data, savedAt: new Date().toISOString() }); },
    // --- "Tour planen" (persönlich): wird nur beim Öffnen dieses Fensters gelesen
    async loadTour() { await ready; const r = await get('tour'); return r && r.data ? r.data : null; },
    async saveTour(data) { await ready; return set('tour', { data, savedAt: new Date().toISOString() }); },
    // --- Handeinträge zu "Tour planen": getrennt von tour.json, damit ein neues tour.json sie nicht löscht
    async loadKorrekturen() { await ready; const r = await get('tour-korrekturen'); return r && Array.isArray(r.eintraege) ? r : null; },
    async saveKorrekturen(data) { await ready; return set('tour-korrekturen', data); },
    // --- eigene Korrekturen zu den Daten aus dem Streckenbuch: getrennt von personal.json
    async loadDatenKorr() { await ready; const r = await get('daten-korrekturen'); return r && Array.isArray(r.eintraege) ? r : null; },
    async saveDatenKorr(data) { await ready; return set('daten-korrekturen', data); },
    async loadDatenKorrVorLaden() { await ready; return get('daten-korrekturen-vor-laden'); },
    async saveDatenKorrVorLaden(data) { await ready; return set('daten-korrekturen-vor-laden', data); },
    // --- gespeicherte Touren
    async loadTouren() { await ready; const r = await get('tour-touren'); return r && Array.isArray(r.touren) ? r : null; },
    async saveTouren(data) { await ready; return set('tour-touren', data); },
    async loadTourenVorLaden() { await ready; return get('tour-touren-vor-laden'); },
    async saveTourenVorLaden(data) { await ready; return set('tour-touren-vor-laden', data); },
    async loadKorrekturenVorLaden() { await ready; return get('tour-korrekturen-vor-laden'); },
    async saveKorrekturenVorLaden(data) { await ready; return set('tour-korrekturen-vor-laden', data); },
    // --- Merkpunkte (später): schon jetzt Teil der Sicherung
    async loadMerkpunkte() { await ready; const r = await get('merkpunkte'); return r || { format_version: 1, punkte: [] }; },
    async saveMerkpunkte(data) { await ready; return set('merkpunkte', data); },
    // --- Meta: letzte Sicherung, ungesicherte Änderungen
    async loadMeta() { await ready; const r = await get('meta'); return Object.assign(defaultMeta(), r || {}); },
    async saveMeta(meta) { await ready; return set('meta', meta); },
    async markDirty() { const m = await this.loadMeta(); m.dirty = true; return this.saveMeta(m); }
  };
})();

// ---------- Sicherungsdatei ----------
// Aufbau:
// { format: "tf-helfer-sicherung", format_version: 1, erstellt: "<ISO-Datum>",
//   personal:   { ... genau der Inhalt von personal.json ... },
//   merkpunkte: { format_version: 1, punkte: [] },
//   tour:       { ... Inhalt von tour.json ... }   (nur wenn vorhanden),
//   tourKorrekturen: { format: "tf-helfer-korrekturen", format_version: 1, eintraege: [...] }   (nur wenn vorhanden) }
//   tourTouren: { format: "tf-helfer-touren", format_version: 1, touren: [...] }   (nur wenn vorhanden)
//   datenKorrekturen: { format: "tf-helfer-daten-korrekturen", format_version: 1, eintraege: [...] }   (nur wenn vorhanden)
function buildSicherung(personal, merkpunkte, tour, korrekturen, touren, datenKorr) {
  const out = {
    format: SICHERUNG_FORMAT,
    format_version: SICHERUNG_VERSION,
    erstellt: new Date().toISOString(),
    personal: personal && personal.stations ? personal : { format_version: 1, stations: {} },
    merkpunkte: merkpunkte || { format_version: 1, punkte: [] }
  };
  if (tour) out.tour = tour;
  if (korrekturen && korrekturen.eintraege.length) out.tourKorrekturen = korrekturen;
  if (touren && touren.touren.length) out.tourTouren = touren;
  if (datenKorr && datenKorr.eintraege.length) out.datenKorrekturen = datenKorr;
  return out;
}
// Daten für "Tour planen" (Datei tour.json)
function istTourDaten(o) {
  return !!o && o.format === 'tf-helfer-tour' && o.format_version === 2 &&
    Array.isArray(o.tour_strecken) && Array.isArray(o.tour_stationen) && Array.isArray(o.tour_kanten) &&
    Array.isArray(o.tour_linien) && !!o.tour_kacheln;
}
// Handeinträge in einer Sicherung
function istKorrekturDaten(o) {
  return !!o && o.format === 'tf-helfer-korrekturen' && o.format_version === 1 && Array.isArray(o.eintraege) &&
    o.eintraege.every(e => e && typeof e.id === 'string' && typeof e.nr === 'string' && Array.isArray(e.abschnitte) && e.abschnitte.every(x => x && x.a && x.b));
}
// gespeicherte Touren (eigene Datei oder Abschnitt einer Sicherung)
function istTourenDaten(o) {
  return !!o && o.format === 'tf-helfer-touren' && o.format_version === 1 && Array.isArray(o.touren) &&
    o.touren.every(t => t && typeof t.id === 'string' && typeof t.name === 'string' && Array.isArray(t.punkte) && t.punkte.every(x => x && typeof x.name === 'string' && typeof x.lat === 'number'));
}
// Touren aus einer Datei zu den vorhandenen legen (gleiche id wird ersetzt, nichts anderes gelöscht)
function tourenDazu(vorhanden, neue) {
  const ids = new Set(neue.touren.map(t => t.id));
  return { format: 'tf-helfer-touren', format_version: 1, touren: (vorhanden ? vorhanden.touren.filter(t => !ids.has(t.id)) : []).concat(neue.touren) };
}
function localDateStamp(d) {
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function sicherungFileName(d) { return 'tf-helfer-sicherung-' + localDateStamp(d || new Date()) + '.json'; }

// Datei prüfen: entweder eine Sicherung oder eine nackte personal.json.
// Ergebnis: { ok, personal, merkpunkte, art, anzahl } oder { ok:false, fehler }
function parseDatei(text) {
  let obj;
  try { obj = JSON.parse(text); } catch (e) { return { ok: false, fehler: 'Die Datei ist kein gültiges JSON.' }; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, fehler: 'Unbekanntes Dateiformat.' };
  if (obj.format === 'tf-helfer-tour') {
    return istTourDaten(obj) ? { ok: true, nurTour: true, tour: obj, art: 'Tour-Daten', anzahl: obj.tour_stationen.length }
      : { ok: false, fehler: obj.format_version === 1 ? 'Das ist eine alte Tour-Datei ohne Karte. Bitte die neue tour.json laden.' : 'Die Tour-Datei ist unvollständig oder aus einer neueren Version.' };
  }
  if (obj.format === 'tf-helfer-touren') {
    return istTourenDaten(obj) ? { ok: true, nurTouren: true, touren: obj, art: 'Touren', anzahl: obj.touren.length }
      : { ok: false, fehler: 'Die Datei mit Touren ist beschädigt oder aus einer neueren Version.' };
  }
  let personal, merkpunkte = null, art, tour = null, korrekturen = null, touren = null, datenKorr = null;
  if (obj.format === SICHERUNG_FORMAT) {
    if (typeof obj.format_version !== 'number' || obj.format_version > SICHERUNG_VERSION) {
      return { ok: false, fehler: 'Diese Sicherung stammt aus einer neueren Version der App.' };
    }
    personal = obj.personal;
    merkpunkte = obj.merkpunkte || null;
    tour = istTourDaten(obj.tour) ? obj.tour : null;
    if (obj.tourKorrekturen !== undefined) {
      if (!istKorrekturDaten(obj.tourKorrekturen)) return { ok: false, fehler: 'Die Handeinträge („Korrekturen“) in dieser Sicherung sind beschädigt oder aus einer neueren Version.' };
      korrekturen = obj.tourKorrekturen;
    }
    if (obj.tourTouren !== undefined) {
      if (!istTourenDaten(obj.tourTouren)) return { ok: false, fehler: 'Die Touren in dieser Sicherung sind beschädigt oder aus einer neueren Version.' };
      touren = obj.tourTouren;
    }
    if (obj.datenKorrekturen !== undefined) {
      if (!DatenKorrektur.istDaten(obj.datenKorrekturen)) return { ok: false, fehler: 'Die Korrekturen zu den Betriebsstellen in dieser Sicherung sind beschädigt oder aus einer neueren Version.' };
      datenKorr = obj.datenKorrekturen;
    }
    art = 'Sicherung';
  } else if (obj.stations) {
    personal = obj;
    art = 'personal.json';
  } else {
    return { ok: false, fehler: 'Unbekanntes Dateiformat (weder Sicherung noch personal.json).' };
  }
  if (!personal || typeof personal !== 'object' || !personal.stations || typeof personal.stations !== 'object' || Array.isArray(personal.stations)) {
    return { ok: false, fehler: 'In der Datei fehlt der Abschnitt „stations“.' };
  }
  for (const [k, v] of Object.entries(personal.stations)) {
    if (!v || typeof v !== 'object') return { ok: false, fehler: 'Eintrag „' + k + '“ ist ungültig.' };
  }
  return { ok: true, personal, merkpunkte, tour, korrekturen, touren, datenKorr, art, anzahl: Object.keys(personal.stations).length };
}
