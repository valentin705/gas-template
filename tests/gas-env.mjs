// Simulateur minimal du runtime Google Apps Script pour tester src/*.js sous Node (node:test).
//
// Les fichiers .js de src/ sont concaténés par ordre alphabétique (comme GAS) dans UNE fonction
// compilée dans le realm courant : scope global partagé entre fichiers comme en GAS, et les
// tableaux/Date renvoyés sont de vrais objets Node (assert.deepStrictEqual et instanceof marchent).
//
// Usage :
//   const gas = loadGas({ sheets: { Equipes: [['ID', 'Nom'], [1, 'Les Aigles']] } });
//   gas.TournoiEngine.getClassement(...);   // modules IIFE (const) et fonctions globales
//   gas.__mocks.sheet('Equipes').data       // état des feuilles après l'appel
//
// Les API non simulées lèvent ReferenceError : les ajouter ici, en mémoire et au plus simple.

import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_MAX = 100 * 1024;
const PROP_MAX = 9 * 1024;
const CELL_MAX = 50000;

// ---------------------------------------------------------------- Sheets
function colLetterToIndex(letters) {
  return letters.toUpperCase().split('').reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0);
}

class FakeRange {
  constructor(sheet, row, col, numRows, numCols) {
    if (row < 1 || col < 1) throw new Error(`Coordonnées de plage hors limites (${row}, ${col})`);
    Object.assign(this, { sheet, row, col, numRows, numCols });
  }
  getValues() {
    const out = [];
    for (let r = 0; r < this.numRows; r++) {
      const src = this.sheet.data[this.row - 1 + r] || [];
      const line = [];
      for (let c = 0; c < this.numCols; c++) {
        const v = src[this.col - 1 + c];
        line.push(v === undefined || v === null ? '' : v);
      }
      out.push(line);
    }
    return out;
  }
  getDisplayValues() { return this.getValues().map(r => r.map(v => (v instanceof Date ? v.toISOString() : String(v)))); }
  getValue() { return this.getValues()[0][0]; }
  setValues(values) {
    if (!Array.isArray(values) || values.length !== this.numRows || values.some(r => r.length !== this.numCols)) {
      throw new Error(`Les dimensions des données (${values.length}x${values[0]?.length}) ne correspondent pas à la plage (${this.numRows}x${this.numCols})`);
    }
    this.sheet.__mocks.writes++;
    values.forEach((r, i) => r.forEach((v, j) => this.sheet._set(this.row + i, this.col + j, v)));
    return this;
  }
  setValue(v) { this.sheet.__mocks.writes++; this.sheet._set(this.row, this.col, v); return this; }
  clearContent() { for (let r = 0; r < this.numRows; r++) for (let c = 0; c < this.numCols; c++) this.sheet._set(this.row + r, this.col + c, ''); return this; }
  clear() { return this.clearContent(); }
  getRow() { return this.row; }
  getColumn() { return this.col; }
  getNumRows() { return this.numRows; }
  getNumColumns() { return this.numCols; }
  getLastRow() { return this.row + this.numRows - 1; }
  getLastColumn() { return this.col + this.numCols - 1; }
  getA1Notation() { return `R${this.row}C${this.col}:R${this.getLastRow()}C${this.getLastColumn()}`; }
  // Mise en forme : sans effet en mémoire, chaînable.
  setNumberFormat() { return this; } setNumberFormats() { return this; } setBackground() { return this; }
  setBackgrounds() { return this; } setFontWeight() { return this; } setFontColor() { return this; }
  setHorizontalAlignment() { return this; } setWrap() { return this; } setNote() { return this; }
  setDataValidation() { return this; } setFormula(f) { return this.setValue(f); }
}

class FakeSheet {
  constructor(spreadsheet, name, rows, mocks) {
    this.spreadsheet = spreadsheet;
    this.name = name;
    this.data = (rows || []).map(r => r.slice());
    this.__mocks = mocks;
    this.id = Math.floor(Math.random() * 1e9);
  }
  _set(row, col, v) {
    if (typeof v === 'string' && v.length > CELL_MAX) throw new Error(`Le texte dépasse ${CELL_MAX} caractères dans une cellule (${this.name} R${row}C${col})`);
    while (this.data.length < row) this.data.push([]);
    const line = this.data[row - 1];
    while (line.length < col) line.push('');
    line[col - 1] = v;
  }
  getName() { return this.name; }
  setName(n) { this.name = n; return this; }
  getSheetId() { return this.id; }
  getParent() { return this.spreadsheet; }
  getLastRow() {
    for (let i = this.data.length - 1; i >= 0; i--) if ((this.data[i] || []).some(v => v !== '' && v !== null && v !== undefined)) return i + 1;
    return 0;
  }
  getLastColumn() { return this.data.reduce((m, r) => Math.max(m, r.length), 0); }
  getMaxRows() { return Math.max(1000, this.data.length); }
  getMaxColumns() { return Math.max(26, this.getLastColumn()); }
  getRange(a, b, c, d) {
    if (typeof a === 'string') {
      const m = a.replace(/^.*!/, '').match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/i);
      if (!m) throw new Error(`Notation A1 non simulée : ${a}`);
      const r1 = Number(m[2]); const c1 = colLetterToIndex(m[1]);
      const r2 = m[4] ? Number(m[4]) : r1; const c2 = m[3] ? colLetterToIndex(m[3]) : c1;
      return new FakeRange(this, r1, c1, r2 - r1 + 1, c2 - c1 + 1);
    }
    this.__mocks.reads++;
    return new FakeRange(this, a, b, c ?? 1, d ?? 1);
  }
  getDataRange() {
    this.__mocks.reads++;
    return new FakeRange(this, 1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1));
  }
  appendRow(row) { this.__mocks.writes++; const r = this.getLastRow() + 1; row.forEach((v, j) => this._set(r, j + 1, v)); return this; }
  deleteRow(i) { this.__mocks.writes++; this.data.splice(i - 1, 1); return this; }
  deleteRows(i, n) { this.__mocks.writes++; this.data.splice(i - 1, n); return this; }
  insertRowAfter(i) { this.data.splice(i, 0, []); return this; }
  insertRowBefore(i) { this.data.splice(i - 1, 0, []); return this; }
  insertRowsAfter(i, n) { this.data.splice(i, 0, ...Array.from({ length: n }, () => [])); return this; }
  clear() { this.data = []; return this; }
  clearContents() { return this.clear(); }
  setFrozenRows() { return this; } setFrozenColumns() { return this; } autoResizeColumns() { return this; }
  hideSheet() { return this; } setTabColor() { return this; } setColumnWidth() { return this; }
  sort() { return this; }
}

class FakeSpreadsheet {
  constructor(id, sheets, mocks) {
    this.id = id;
    this.mocks = mocks;
    this.sheets = Object.entries(sheets || {}).map(([n, rows]) => new FakeSheet(this, n, rows, mocks));
  }
  getId() { return this.id; }
  getName() { return `Classeur ${this.id}`; }
  getUrl() { return `https://docs.google.com/spreadsheets/d/${this.id}/edit`; }
  getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; }
  getSheets() { return this.sheets.slice(); }
  insertSheet(n) {
    if (this.getSheetByName(n)) throw new Error(`Une feuille nommée « ${n} » existe déjà.`);
    const s = new FakeSheet(this, n, [], this.mocks); this.sheets.push(s); return s;
  }
  deleteSheet(s) { this.sheets = this.sheets.filter(x => x !== s); }
  getSpreadsheetTimeZone() { return 'Europe/Paris'; }
}

// ---------------------------------------------------------------- Stores clé/valeur
function makeCache(mocks) {
  const store = new Map();
  const api = {
    get: k => (store.has(k) ? store.get(k) : null),
    getAll: keys => Object.fromEntries(keys.filter(k => store.has(k)).map(k => [k, store.get(k)])),
    put: (k, v) => {
      if (typeof v !== 'string') throw new Error('CacheService : la valeur doit être une chaîne');
      if (Buffer.byteLength(v) > CACHE_MAX) throw new Error(`CacheService : valeur > 100 Ko pour la clé ${k}`);
      store.set(k, v);
    },
    putAll: (obj) => Object.entries(obj).forEach(([k, v]) => api.put(k, v)),
    remove: k => { store.delete(k); },
    removeAll: keys => keys.forEach(k => store.delete(k)),
  };
  mocks.cache = { store, clear: () => store.clear() };
  return api;
}

function makeProperties(initial) {
  const store = new Map(Object.entries(initial || {}).map(([k, v]) => [k, String(v)]));
  const api = {
    getProperty: k => (store.has(k) ? store.get(k) : null),
    getProperties: () => Object.fromEntries(store),
    getKeys: () => [...store.keys()],
    setProperty: (k, v) => {
      const s = String(v);
      if (Buffer.byteLength(s) > PROP_MAX) throw new Error(`PropertiesService : valeur > 9 Ko pour ${k}`);
      store.set(k, s); return api;
    },
    setProperties: (obj, deleteOthers) => { if (deleteOthers) store.clear(); Object.entries(obj).forEach(([k, v]) => api.setProperty(k, v)); return api; },
    deleteProperty: k => { store.delete(k); return api; },
    deleteAllProperties: () => { store.clear(); return api; },
    __store: store,
  };
  return api;
}

// ---------------------------------------------------------------- Utilities.formatDate
function formatDate(date, tz, fmt) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: tz || 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map(p => [p.type, p.value]));
  return fmt.replace(/yyyy|yy|MM|dd|HH|mm|ss/g, t => ({
    yyyy: parts.year, yy: parts.year.slice(2), MM: parts.month, dd: parts.day,
    HH: parts.hour, mm: parts.minute, ss: parts.second,
  })[t]).replace(/'([^']*)'/g, '$1');
}

// ---------------------------------------------------------------- Stack traces lisibles
const BUNDLES = new Map(); // nom de bundle -> [{ file, start, end }]
let bundleSeq = 0;
let stackHookInstalled = false;
function installStackHook() {
  if (stackHookInstalled) return;
  stackHookInstalled = true;
  const previous = Error.prepareStackTrace;
  Error.prepareStackTrace = (err, frames) => {
    const mapped = frames.map(f => {
      const name = f.getFileName();
      const segments = name && BUNDLES.get(name);
      if (!segments) return `    at ${f.toString()}`;
      const line = f.getLineNumber();
      const seg = segments.find(s => line >= s.start && line <= s.end);
      const where = seg ? `${seg.file}:${line - seg.start + 1}:${f.getColumnNumber()}` : `${name}:${line}`;
      return `    at ${f.getFunctionName() || '<anonymous>'} (${where})`;
    });
    if (previous && !frames.length) return previous(err, frames);
    return `${err.name}: ${err.message}\n${mapped.join('\n')}`;
  };
}

// ---------------------------------------------------------------- Chargement
function listJsFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(js|gs)$/.test(e.name)) out.push(p);
    }
  })(dir);
  // GAS évalue les fichiers dans l'ordre alphabétique de leur chemin.
  return out.sort((a, b) => path.relative(dir, a).localeCompare(path.relative(dir, b), 'en'));
}

function topLevelNames(code) {
  const names = new Set();
  const re = /^(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)|^(?:const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm;
  for (const m of code.matchAll(re)) names.add(m[1] || m[2]);
  return names;
}

/**
 * Charge le code GAS dans un environnement simulé.
 * @param {object} [opts]
 * @param {Object<string, any[][]>} [opts.sheets]  feuilles du classeur « actif » (id 'ACTIVE')
 * @param {Object<string, Object<string, any[][]>>} [opts.spreadsheets]  classeurs supplémentaires par ID (openById)
 * @param {Object<string,string>} [opts.properties]  ScriptProperties
 * @param {string} [opts.user]  email de Session.getActiveUser()
 * @param {string|null} [opts.srcDir]  dossier source (null = aucun fichier, utile avec extraSources)
 * @param {{name:string, code:string}[]} [opts.extraSources]  code supplémentaire (fixtures)
 * @param {boolean} [opts.verbose]  afficher Logger/console
 */
export function loadGas(opts = {}) {
  const {
    sheets = {}, spreadsheets = {}, properties = {}, user = 'testeur@example.com',
    srcDir = path.join(ROOT, 'src'), extraSources = [], verbose = false,
  } = opts;

  const mocks = { reads: 0, writes: 0, logs: [], mail: { sent: [] }, lock: { acquired: 0, held: false, failNext: false }, triggers: [], fetchHandler: null };
  const books = new Map();
  books.set('ACTIVE', new FakeSpreadsheet('ACTIVE', sheets, mocks));
  for (const [id, s] of Object.entries(spreadsheets)) books.set(id, new FakeSpreadsheet(id, s, mocks));
  let currentUser = user;

  const log = (...a) => { mocks.logs.push(a.map(String).join(' ')); if (verbose) console.log('[GAS]', ...a); };
  const lock = {
    tryLock: () => {
      if (mocks.lock.failNext) { mocks.lock.failNext = false; return false; }
      mocks.lock.acquired++; mocks.lock.held = true; return true;
    },
    waitLock: () => { if (!lock.tryLock()) throw new Error('Lock timeout : un autre processus garde le verrou'); },
    releaseLock: () => { mocks.lock.held = false; },
    hasLock: () => mocks.lock.held,
  };
  const scriptProps = makeProperties(properties);
  const userProps = makeProperties();
  const cache = makeCache(mocks);
  const htmlOutput = (content) => {
    const o = {
      content, title: '',
      getContent: () => o.content, setContent: c => { o.content = c; return o; }, append: c => { o.content += c; return o; },
      setTitle: t => { o.title = t; return o; }, getTitle: () => o.title, addMetaTag: () => o,
      setXFrameOptionsMode: () => o, setSandboxMode: () => o, setFaviconUrl: () => o, setWidth: () => o, setHeight: () => o,
    };
    return o;
  };
  const readHtml = (name) => {
    const p = path.join(srcDir || '', `${name}.html`);
    if (!srcDir || !fs.existsSync(p)) throw new Error(`Fichier HTML introuvable : ${name}`);
    return fs.readFileSync(p, 'utf8');
  };
  const triggerBuilder = (fn) => {
    const t = { fn, id: crypto.randomUUID() };
    const b = new Proxy({}, { get: (_, k) => (k === 'create' ? () => {
      const trig = { getHandlerFunction: () => fn, getUniqueId: () => t.id };
      mocks.triggers.push(trig); return trig;
    } : () => b) });
    return b;
  };

  const globals = {
    SpreadsheetApp: {
      openById: (id) => { mocks.reads++; if (!books.has(id)) throw new Error(`Document ${id} introuvable (simulateur : déclarer opts.spreadsheets)`); return books.get(id); },
      openByUrl: (url) => globals.SpreadsheetApp.openById((url.match(/\/d\/([^/]+)/) || [])[1]),
      getActiveSpreadsheet: () => books.get('ACTIVE'),
      getActive: () => books.get('ACTIVE'),
      create: (name) => { const id = `NEW_${books.size}`; const b = new FakeSpreadsheet(id, { 'Feuille 1': [] }, mocks); books.set(id, b); return b; },
      flush: () => {},
      getUi: () => { throw new Error('SpreadsheetApp.getUi() indisponible hors classeur (web app / standalone)'); },
    },
    CacheService: { getScriptCache: () => cache, getUserCache: () => cache, getDocumentCache: () => cache },
    PropertiesService: { getScriptProperties: () => scriptProps, getUserProperties: () => userProps, getDocumentProperties: () => scriptProps },
    LockService: { getScriptLock: () => lock, getUserLock: () => lock, getDocumentLock: () => lock },
    Session: {
      getActiveUser: () => ({ getEmail: () => currentUser }),
      getEffectiveUser: () => ({ getEmail: () => 'proprietaire@example.com' }),
      getScriptTimeZone: () => 'Europe/Paris',
      getTemporaryActiveUserKey: () => `key-${currentUser}`,
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      formatDate,
      sleep: () => {},
      base64Encode: (s) => Buffer.from(typeof s === 'string' ? s : Uint8Array.from(s)).toString('base64'),
      base64Decode: (s) => [...Buffer.from(s, 'base64')],
      newBlob: (data, contentType, name) => ({ getDataAsString: () => String(data), getContentType: () => contentType, getName: () => name }),
      computeDigest: (_alg, s) => [...crypto.createHash('sha256').update(String(s)).digest()],
      DigestAlgorithm: { SHA_256: 'SHA_256', MD5: 'MD5' },
    },
    MailApp: {
      sendEmail: (...args) => { mocks.mail.sent.push(args.length === 1 ? args[0] : { to: args[0], subject: args[1], body: args[2], ...(args[3] || {}) }); },
      getRemainingDailyQuota: () => 100 - mocks.mail.sent.length,
    },
    Logger: { log },
    console: { log, info: log, warn: log, error: log },
    HtmlService: {
      createHtmlOutput: (c = '') => htmlOutput(c),
      createHtmlOutputFromFile: (n) => htmlOutput(readHtml(n)),
      createTemplateFromFile: (n) => { const raw = readHtml(n); return { evaluate: () => htmlOutput(raw), getRawContent: () => raw }; },
      createTemplate: (raw) => ({ evaluate: () => htmlOutput(raw) }),
      XFrameOptionsMode: { DEFAULT: 'DEFAULT', ALLOWALL: 'ALLOWALL' },
      SandboxMode: { IFRAME: 'IFRAME' },
    },
    ContentService: {
      createTextOutput: (s = '') => { const o = { s, mime: 'TEXT', getContent: () => o.s, setMimeType: m => { o.mime = m; return o; } }; return o; },
      MimeType: { JSON: 'JSON', TEXT: 'TEXT' },
    },
    ScriptApp: {
      getProjectTriggers: () => mocks.triggers.slice(),
      newTrigger: triggerBuilder,
      deleteTrigger: (t) => { mocks.triggers = mocks.triggers.filter(x => x !== t); },
      getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/TEST/exec' }),
      getScriptId: () => 'TEST_SCRIPT_ID',
      getOAuthToken: () => 'TEST_TOKEN',
    },
    UrlFetchApp: {
      fetch: (url, params) => {
        if (!mocks.fetchHandler) throw new Error(`UrlFetchApp.fetch non simulé pour ${url} : définir gas.__mocks.fetchHandler`);
        const r = mocks.fetchHandler(url, params) || {};
        return { getResponseCode: () => r.code ?? 200, getContentText: () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? '')), getHeaders: () => r.headers || {} };
      },
    },
  };
  globals.GmailApp = { sendEmail: globals.MailApp.sendEmail, getRemainingDailyQuota: globals.MailApp.getRemainingDailyQuota };

  // Concaténation des sources, en gardant la correspondance de lignes pour les stack traces.
  const files = srcDir ? listJsFiles(srcDir).map(p => ({ name: path.relative(ROOT, p).replace(/\\/g, '/'), code: fs.readFileSync(p, 'utf8') })) : [];
  const sources = [...files, ...extraSources];
  const bundleName = `gas-bundle-${++bundleSeq}.js`;
  const segments = [];
  let code = '';
  let line = 1;
  for (const s of sources) {
    const body = s.code.endsWith('\n') ? s.code : `${s.code}\n`;
    const n = body.split('\n').length - 1;
    segments.push({ file: s.name, start: line, end: line + n - 1 });
    code += body; line += n;
  }
  BUNDLES.set(bundleName, segments);
  installStackHook();

  const names = new Set();
  sources.forEach(s => topLevelNames(s.code).forEach(n => names.add(n)));
  const getter = `return { __get: (n) => { switch (n) { ${[...names].map(n => `case ${JSON.stringify(n)}: return ${n};`).join(' ')} } }, __eval: (s) => eval(s) };`;

  let exportsObj;
  try {
    const fn = vm.compileFunction(`${code}\n${getter}`, Object.keys(globals), { filename: bundleName });
    exportsObj = fn(...Object.values(globals));
  } catch (e) {
    e.message = `Échec du chargement du code GAS : ${e.message}`;
    throw e;
  }

  mocks.sheet = (name, id = 'ACTIVE') => books.get(id)?.getSheetByName(name) || null;
  mocks.spreadsheet = (id = 'ACTIVE') => books.get(id) || null;
  mocks.setUser = (email) => { currentUser = email; };
  mocks.scriptProperties = scriptProps.__store;
  mocks.resetCounters = () => { mocks.reads = 0; mocks.writes = 0; };

  return new Proxy({}, {
    get: (_, prop) => {
      if (prop === '__mocks') return mocks;
      if (prop === '__eval') return exportsObj.__eval;
      if (prop === '__names') return [...names];
      if (typeof prop === 'string' && names.has(prop)) return exportsObj.__get(prop);
      return undefined;
    },
    has: (_, prop) => names.has(prop),
  });
}
