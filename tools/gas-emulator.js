'use strict';
/*
 * Эмулятор Google Apps Script для локальных проверок (НЕ используется в работе сайта).
 *
 * Загружает файлы apps-script/*.gs в изолированный контекст и подставляет упрощённые
 * SpreadsheetApp, CacheService, PropertiesService, LockService, Utilities, ContentService.
 *
 * Режимы хранения:
 *   memory — всё в памяти одного процесса (быстрые модульные тесты);
 *   file   — состояние в каталоге на диске, общее для нескольких процессов.
 *            LockService.getScriptLock() — настоящая межпроцессная блокировка,
 *            поэтому можно проверять одновременные голоса из разных процессов.
 *
 * Поведение, важное для проверок, повторяет Google Таблицы:
 *   • числа-строки в ячейках без текстового формата превращаются в числа, 'TRUE' — в true;
 *   • строка, начинающаяся с «=», считается формулой (в тестах это ошибка — признак инъекции);
 *   • ведущий апостроф (') делает значение текстом и не сохраняется;
 *   • Utilities.* возвращают байты со знаком (−128…127), как Java.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const SLEEP = new Int32Array(new SharedArrayBuffer(4));
function sleep(ms) { if (ms > 0) Atomics.wait(SLEEP, 0, 0, ms); }

/* ───────────── хранилище ───────────── */

function encode(v) {
  return JSON.stringify(v, (k, x) => {
    if (x && typeof x === 'object' && !Array.isArray(x) && typeof x.$d === 'number') return x;
    return x;
  });
}
function reviveDates(obj) {
  return JSON.parse(JSON.stringify(obj), (k, x) => (x && typeof x === 'object' && typeof x.$d === 'number' ? new Date(x.$d) : x));
}
function serialize(obj) {
  return JSON.stringify(obj, function (k, x) {
    const raw = this[k];
    if (isDate(raw)) return { $d: raw.getTime() };
    return x;
  });
}

class MemoryStore {
  constructor() { this.data = { spreadsheets: {}, cache: {}, props: {} }; this.lockHeld = false; }
  read(fn) { return fn(this.data); }
  write(fn) { return fn(this.data); }
  tryLock() { if (this.lockHeld) return false; this.lockHeld = true; return true; }
  unlock() { this.lockHeld = false; }
}

class FileStore {
  constructor(dir, opts = {}) {
    this.dir = dir;
    this.file = path.join(dir, 'state.json');
    this.mutex = path.join(dir, 'mutex.lock');
    this.scriptLock = path.join(dir, 'script.lock');
    this.latency = opts.latency || 0;
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(this.file)) fs.writeFileSync(this.file, serialize({ spreadsheets: {}, cache: {}, props: {} }));
  }
  _mutex(fn) {
    const until = Date.now() + 20000;
    for (;;) {
      try { fs.mkdirSync(this.mutex); break; } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        if (Date.now() > until) { try { fs.rmdirSync(this.mutex); } catch (_) { /* */ } continue; }
        sleep(1 + Math.random() * 3);
      }
    }
    try { return fn(); } finally { fs.rmdirSync(this.mutex); }
  }
  _jitter() { if (this.latency) sleep(Math.random() * this.latency); }
  read(fn) {
    this._jitter();
    return this._mutex(() => fn(reviveDates(JSON.parse(fs.readFileSync(this.file, 'utf8')))));
  }
  write(fn) {
    this._jitter();
    return this._mutex(() => {
      const d = reviveDates(JSON.parse(fs.readFileSync(this.file, 'utf8')));
      const r = fn(d);
      const tmp = this.file + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, serialize(d));
      fs.renameSync(tmp, this.file);
      return r;
    });
  }
  tryLock() {
    try { fs.mkdirSync(this.scriptLock); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; }
  }
  unlock() { try { fs.rmdirSync(this.scriptLock); } catch (_) { /* */ } }
}

/* ───────────── таблицы ───────────── */

const isDate = (v) => Object.prototype.toString.call(v) === '[object Date]';
// Даты создаются конструктором Date из контекста скрипта (иначе instanceof Date в Code.gs не сработает)
let CtxDate = Date;

function isTextFormat(sh, col) { return (sh.formats || {})[col] === '@'; }
function coerce(sh, col, v) {
  if (v === null || v === undefined) return '';
  if (isDate(v)) return new Date(v.getTime());
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  let s = String(v);
  if (s.startsWith("'")) return s.slice(1);
  if (s.startsWith('=')) return { formula: s };
  if (isTextFormat(sh, col)) return s;
  if (/^-?\d+(\.\d+)?$/.test(s.trim()) && s.trim().length < 16) return Number(s);
  if (/^(true|false)$/i.test(s)) return /^true$/i.test(s);
  return s;
}
function outVal(v) {
  if (isDate(v)) return new CtxDate(v.getTime());
  if (v && typeof v === 'object' && v.formula) return '#FORMULA:' + v.formula;
  return v === undefined || v === null ? '' : v;
}

function makeSpreadsheetApp(store, env) {
  function ssData(d, id) {
    const s = d.spreadsheets[id];
    if (!s) throw new Error('Exception: Unexpected error while getting the method or property openById on object SpreadsheetApp.');
    return s;
  }
  function sheetData(d, id, sid) {
    const s = ssData(d, id).sheets.find((x) => x.sid === sid);
    if (!s) throw new Error('Exception: sheet deleted');
    return s;
  }
  function lastRow(sh) {
    for (let r = sh.rows.length - 1; r >= 0; r--) {
      if ((sh.rows[r] || []).some((v) => v !== '' && v !== undefined && v !== null)) return r + 1;
    }
    return 0;
  }
  function lastCol(sh) {
    let m = 0;
    for (const row of sh.rows) {
      for (let c = (row || []).length - 1; c >= 0; c--) {
        if (row[c] !== '' && row[c] !== undefined && row[c] !== null) { m = Math.max(m, c + 1); break; }
      }
    }
    return m;
  }

  class Range {
    constructor(ssId, sid, r, c, nr, nc) { Object.assign(this, { ssId, sid, r, c, nr, nc }); }
    getRow() { return this.r; }
    getColumn() { return this.c; }
    getNumRows() { return this.nr; }
    getNumColumns() { return this.nc; }
    getValues() {
      return store.read((d) => {
        const sh = sheetData(d, this.ssId, this.sid);
        const out = [];
        for (let i = 0; i < this.nr; i++) {
          const row = sh.rows[this.r - 1 + i] || [];
          const o = [];
          for (let j = 0; j < this.nc; j++) o.push(outVal(row[this.c - 1 + j]));
          out.push(o);
        }
        return out;
      });
    }
    getValue() { return this.getValues()[0][0]; }
    getDisplayValues() { return this.getValues().map((r) => r.map((v) => (isDate(v) ? v.toISOString() : String(v)))); }
    setValues(values) {
      if (!Array.isArray(values) || values.length !== this.nr || values.some((r) => !Array.isArray(r) || r.length !== this.nc)) {
        throw new Error(`Exception: The number of rows or columns in the data does not match the range. Expected ${this.nr}x${this.nc}`);
      }
      env.writes++;
      store.write((d) => {
        const sh = sheetData(d, this.ssId, this.sid);
        for (let i = 0; i < this.nr; i++) {
          const ri = this.r - 1 + i;
          while (sh.rows.length <= ri) sh.rows.push([]);
          for (let j = 0; j < this.nc; j++) sh.rows[ri][this.c - 1 + j] = coerce(sh, this.c + j, values[i][j]);
        }
      });
      return this;
    }
    setValue(v) { return this.setValues([[v]]); }
    clearContent() {
      store.write((d) => {
        const sh = sheetData(d, this.ssId, this.sid);
        for (let i = 0; i < this.nr; i++) {
          const row = sh.rows[this.r - 1 + i];
          if (!row) continue;
          for (let j = 0; j < this.nc; j++) row[this.c - 1 + j] = '';
        }
      });
      return this;
    }
    setNumberFormat(fmt) {
      store.write((d) => {
        const sh = sheetData(d, this.ssId, this.sid);
        sh.formats = sh.formats || {};
        for (let j = 0; j < this.nc; j++) sh.formats[this.c + j] = fmt;
      });
      return this;
    }
    setNumberFormats(fmts) {
      if (!Array.isArray(fmts) || fmts.length !== this.nr || fmts.some((r) => !Array.isArray(r) || r.length !== this.nc)) {
        throw new Error('Exception: The number of rows or columns in the formats does not match the range.');
      }
      store.write((d) => {
        const sh = sheetData(d, this.ssId, this.sid);
        sh.formats = sh.formats || {};
        for (let j = 0; j < this.nc; j++) sh.formats[this.c + j] = fmts[0][j];
      });
      return this;
    }
    setFontWeight() { return this; }
    setBackground() { return this; }
    setFontColor() { return this; }
    setWrap() { return this; }
    setHorizontalAlignment() { return this; }
    protect() { return { setDescription() { return this; }, setWarningOnly() { return this; } }; }
  }

  class Sheet {
    constructor(ssId, sid) { this.ssId = ssId; this.sid = sid; }
    _d(fn) { return store.read((d) => fn(sheetData(d, this.ssId, this.sid))); }
    getName() { return this._d((s) => s.name); }
    getSheetId() { return this.sid; }
    setName(n) { store.write((d) => { sheetData(d, this.ssId, this.sid).name = n; }); return this; }
    getLastRow() { return this._d(lastRow); }
    getLastColumn() { return this._d(lastCol); }
    getMaxRows() { return this._d((s) => Math.max(1000, s.rows.length)); }
    getMaxColumns() { return this._d((s) => Math.max(26, ...s.rows.map((r) => (r || []).length))); }
    getRange(a, b, c, d) {
      if (typeof a === 'string') {
        const m = /^([A-Z]+)(\d+)$/.exec(a);
        if (!m) throw new Error('A1 notation not supported in emulator: ' + a);
        const col = m[1].split('').reduce((s, ch) => s * 26 + ch.charCodeAt(0) - 64, 0);
        return new Range(this.ssId, this.sid, Number(m[2]), col, 1, 1);
      }
      const nr = c == null ? 1 : c;
      const nc = d == null ? 1 : d;
      if (a < 1 || b < 1 || nr < 1 || nc < 1) throw new Error(`Exception: The coordinates of the range are outside the dimensions of the sheet. (${a},${b},${nr},${nc})`);
      return new Range(this.ssId, this.sid, a, b, nr, nc);
    }
    getDataRange() {
      const [r, c] = this._d((s) => [lastRow(s), lastCol(s)]);
      return new Range(this.ssId, this.sid, 1, 1, Math.max(1, r), Math.max(1, c));
    }
    appendRow(values) {
      env.writes++;
      store.write((d) => {
        const sh = sheetData(d, this.ssId, this.sid);
        const r = lastRow(sh);
        while (sh.rows.length <= r) sh.rows.push([]);
        sh.rows[r] = values.map((v, j) => coerce(sh, j + 1, v));
      });
      return this;
    }
    deleteRow(i) { return this.deleteRows(i, 1); }
    deleteRows(i, n) {
      env.writes++;
      store.write((d) => { sheetData(d, this.ssId, this.sid).rows.splice(i - 1, n); });
      return this;
    }
    insertRowsAfter() { return this; }
    setFrozenRows(n) { store.write((d) => { sheetData(d, this.ssId, this.sid).frozen = n; }); return this; }
    getFrozenRows() { return this._d((s) => s.frozen || 0); }
    setColumnWidth() { return this; }
    setColumnWidths() { return this; }
    autoResizeColumns() { return this; }
    setTabColor() { return this; }
    hideSheet() { return this; }
    clear() { store.write((d) => { sheetData(d, this.ssId, this.sid).rows = []; }); return this; }
    copyTo(ss) {
      const sid = store.write((d) => {
        const src = sheetData(d, this.ssId, this.sid);
        const dst = ssData(d, ss.getId());
        const nsid = ++dst.seq;
        dst.sheets.push({ sid: nsid, name: 'Копия ' + src.name, rows: JSON.parse(serialize(src.rows), (k, x) => (x && typeof x === 'object' && typeof x.$d === 'number' ? new Date(x.$d) : x)), formats: Object.assign({}, src.formats || {}), frozen: src.frozen || 0 });
        return nsid;
      });
      return new Sheet(ss.getId(), sid);
    }
  }

  class Spreadsheet {
    constructor(id) { this.id = id; }
    getId() { return this.id; }
    getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id + '/edit'; }
    getName() { return store.read((d) => ssData(d, this.id).name); }
    getSpreadsheetTimeZone() { return 'Asia/Almaty'; }
    getSheets() { return store.read((d) => ssData(d, this.id).sheets.map((s) => new Sheet(this.id, s.sid))); }
    getSheetByName(name) {
      const sid = store.read((d) => { const s = ssData(d, this.id).sheets.find((x) => x.name === name); return s ? s.sid : null; });
      return sid == null ? null : new Sheet(this.id, sid);
    }
    insertSheet(name) {
      const sid = store.write((d) => {
        const ss = ssData(d, this.id);
        if (ss.sheets.some((x) => x.name === name)) throw new Error(`Exception: A sheet with the name "${name}" already exists.`);
        const nsid = ++ss.seq;
        ss.sheets.push({ sid: nsid, name, rows: [], formats: {}, frozen: 0 });
        return nsid;
      });
      return new Sheet(this.id, sid);
    }
    deleteSheet(sheet) { store.write((d) => { const ss = ssData(d, this.id); ss.sheets = ss.sheets.filter((x) => x.sid !== sheet.sid); }); }
    toast() { /* */ }
  }

  return {
    openById(id) { store.read((d) => ssData(d, id)); return new Spreadsheet(id); },
    getActiveSpreadsheet() { return env.activeSpreadsheetId ? new Spreadsheet(env.activeSpreadsheetId) : null; },
    getActive() { return this.getActiveSpreadsheet(); },
    // окна таблицы (меню, запрос, сообщение): доступны, только если тест включил env.ui.context —
    // как в настоящем Apps Script, где getUi() работает лишь из меню открытой таблицы
    getUi() {
      const ui = env.ui;
      if (!ui || !ui.context) throw new Error('Exception: Cannot call SpreadsheetApp.getUi() from this context.');
      return {
        ButtonSet: { OK: 'OK', OK_CANCEL: 'OK_CANCEL', YES_NO: 'YES_NO' },
        Button: { OK: 'OK', CANCEL: 'CANCEL', CLOSE: 'CLOSE' },
        prompt(title) {
          ui.log.push(['prompt', String(title)]);
          const a = ui.answers.length ? ui.answers.shift() : null;
          return { getSelectedButton: () => (a == null ? 'CANCEL' : 'OK'), getResponseText: () => (a == null ? '' : String(a)) };
        },
        alert(title, text) { ui.log.push(['alert', String(title), String(text || '')]); return 'OK'; },
        createMenu(name) {
          const m = { name, items: [] };
          m.addItem = (t, f) => { m.items.push([t, f]); return m; };
          m.addSeparator = () => m;
          m.addToUi = () => { ui.menus.push(m); };
          return m;
        },
      };
    },
    flush() { env.flushes++; },
    create(name) {
      const id = 'ss_' + crypto.randomBytes(8).toString('hex');
      store.write((d) => { d.spreadsheets[id] = { name, seq: 1, sheets: [{ sid: 1, name: 'Лист1', rows: [], formats: {}, frozen: 0 }] }; });
      return new Spreadsheet(id);
    },
    // только для тестов: прямой доступ к данным листа
    _dump(id, name) {
      return store.read((d) => {
        const s = ssData(d, id).sheets.find((x) => x.name === name);
        return s ? s.rows.map((r) => (r || []).map(outVal)) : null;
      });
    },
    _sheetNames(id) { return store.read((d) => ssData(d, id).sheets.map((s) => s.name)); },
  };
}

/* ───────────── Cache, Properties, Lock ───────────── */

function makeCache(store) {
  const now = () => Date.now();
  const get = (d, k) => {
    const e = d.cache[k];
    if (!e) return null;
    if (e.exp < now()) { delete d.cache[k]; return null; }
    return e.v;
  };
  const cache = {
    get(k) { return store.read((d) => get(d, k)); },
    getAll(keys) { return store.read((d) => { const o = {}; for (const k of keys) { const v = get(d, k); if (v != null) o[k] = v; } return o; }); },
    put(k, v, ttl) {
      if (String(k).length > 250) throw new Error('Exception: Argument too large: key');
      if (String(v).length > 100 * 1024) throw new Error('Exception: Argument too large: value');
      const t = Math.min(21600, ttl == null ? 600 : ttl);
      store.write((d) => { d.cache[k] = { v: String(v), exp: now() + t * 1000 }; });
    },
    putAll(obj, ttl) { for (const k of Object.keys(obj)) cache.put(k, obj[k], ttl); },
    remove(k) { store.write((d) => { delete d.cache[k]; }); },
    removeAll(keys) { store.write((d) => { for (const k of keys) delete d.cache[k]; }); },
  };
  return { getScriptCache: () => cache, getUserCache: () => cache, getDocumentCache: () => cache };
}

function makeProps(store) {
  const p = {
    getProperty(k) { return store.read((d) => (k in d.props ? d.props[k] : null)); },
    setProperty(k, v) { store.write((d) => { d.props[k] = String(v); }); return p; },
    deleteProperty(k) { store.write((d) => { delete d.props[k]; }); return p; },
    getProperties() { return store.read((d) => Object.assign({}, d.props)); },
    setProperties(o, del) { store.write((d) => { if (del) d.props = {}; for (const k of Object.keys(o)) d.props[k] = String(o[k]); }); return p; },
    getKeys() { return store.read((d) => Object.keys(d.props)); },
  };
  return { getScriptProperties: () => p, getUserProperties: () => p, getDocumentProperties: () => p };
}

function makeLock(store, env) {
  return {
    getScriptLock() {
      let held = false;
      const lock = {
        tryLock(ms) {
          if (env.noLock) { held = true; return true; }
          const until = Date.now() + (ms || 0);
          for (;;) {
            if (store.tryLock()) { held = true; env.lockAcquired++; return true; }
            if (Date.now() >= until) return false;
            sleep(2 + Math.random() * 6);
          }
        },
        waitLock(ms) { if (!lock.tryLock(ms)) throw new Error('Lock timeout: another process was holding the lock for too long.'); },
        releaseLock() { if (held && !env.noLock) store.unlock(); held = false; },
        hasLock() { return held; },
      };
      return lock;
    },
  };
}

/* ───────────── Utilities ───────────── */

function toSigned(buf) { return Array.from(buf, (b) => (b > 127 ? b - 256 : b)); }
function toBuf(v, charset) {
  if (typeof v === 'string') return Buffer.from(v, 'utf8');
  if (Array.isArray(v)) return Buffer.from(v.map((b) => b & 0xff));
  if (v && typeof v.getBytes === 'function') return Buffer.from(v.getBytes().map((b) => b & 0xff));
  throw new Error('Utilities: unsupported value');
}
function makeUtilities(env) {
  const U = {
    DigestAlgorithm: { SHA_256: 'sha256', SHA_1: 'sha1', MD5: 'md5', SHA_512: 'sha512' },
    MacAlgorithm: { HMAC_SHA_256: 'sha256', HMAC_SHA_512: 'sha512' },
    Charset: { UTF_8: 'utf8', US_ASCII: 'ascii' },
    computeDigest(alg, value) { return toSigned(crypto.createHash(alg).update(toBuf(value)).digest()); },
    computeHmacSignature(alg, value, key) { return toSigned(crypto.createHmac(alg, toBuf(key)).update(toBuf(value)).digest()); },
    computeHmacSha256Signature(value, key) { return U.computeHmacSignature('sha256', value, key); },
    base64Encode(v) { return toBuf(v).toString('base64'); },
    base64EncodeWebSafe(v) { return toBuf(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'); },
    base64Decode(s) { return toSigned(Buffer.from(String(s), 'base64')); },
    base64DecodeWebSafe(s) { return toSigned(Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')); },
    newBlob(data) {
      const buf = toBuf(data);
      return { getBytes: () => toSigned(buf), getDataAsString: () => buf.toString('utf8') };
    },
    getUuid() { return crypto.randomUUID(); },
    sleep(ms) { env.sleeps += ms; sleep(Math.min(ms, env.maxSleep)); },
    formatDate(date, tz, fmt) {
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        timeZone: tz || 'Asia/Almaty', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
      }).formatToParts(date).map((x) => [x.type, x.value]));
      return fmt.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second);
    },
  };
  return U;
}

const ContentService = {
  MimeType: { JSON: 'application/json', TEXT: 'text/plain', JAVASCRIPT: 'application/javascript' },
  createTextOutput(s) {
    const o = { content: String(s == null ? '' : s), mime: 'text/plain' };
    o.setMimeType = (m) => { o.mime = m; return o; };
    o.getContent = () => o.content;
    o.getMimeType = () => o.mime;
    return o;
  },
};

/* ───────────── загрузка проекта ───────────── */

function create(opts = {}) {
  const store = opts.dir ? new FileStore(opts.dir, opts) : new MemoryStore();
  const env = { writes: 0, flushes: 0, lockAcquired: 0, sleeps: 0, maxSleep: opts.maxSleep == null ? 5 : opts.maxSleep, noLock: !!opts.noLock, activeSpreadsheetId: null, logs: [] };
  const log = (...a) => { env.logs.push(a.map(String).join(' ')); if (opts.verbose) console.log('[gas]', ...a); };
  const ctx = {
    SpreadsheetApp: makeSpreadsheetApp(store, env),
    CacheService: makeCache(store),
    PropertiesService: makeProps(store),
    LockService: makeLock(store, env),
    Utilities: makeUtilities(env),
    ContentService,
    Logger: { log },
    console: { log, info: log, warn: log, error: log },
    Session: { getScriptTimeZone: () => 'Asia/Almaty' },
  };
  vm.createContext(ctx);
  CtxDate = vm.runInContext('Date', ctx);
  const dir = opts.srcDir || path.join(__dirname, '..', 'apps-script');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.gs')).sort()) {
    vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f });
  }
  // поддельные часы (для проверок таймера, срока билета и автопоказа)
  vm.runInContext('(function(){var real=Date.now;var off=0;Date.now=function(){return real()+off;};this.__clock=function(ms){off=ms;};})()', ctx);
  const api = {
    ctx, env, store,
    setClockOffset(ms) { ctx.__clock(ms); },
    // вызов как веб-приложение: POST text/plain с JSON в теле
    post(body) {
      const raw = typeof body === 'string' ? body : JSON.stringify(body);
      const out = ctx.doPost({ postData: { contents: raw, length: raw.length, type: 'text/plain' }, parameter: {}, parameters: {} });
      return JSON.parse(out.getContent());
    },
    get(params) {
      const out = ctx.doGet({ parameter: params || {}, parameters: {} });
      return { mime: out.getMimeType(), body: out.getContent() };
    },
    run(fnName, ...args) { return ctx[fnName](...args); },
    newSpreadsheet(name) { return ctx.SpreadsheetApp.create(name || 'Голосование'); },
    sheet(id, name) { return ctx.SpreadsheetApp._dump(id, name); },
    sheetNames(id) { return ctx.SpreadsheetApp._sheetNames(id); },
    props() { return ctx.PropertiesService.getScriptProperties().getProperties(); },
    setProps(o) { ctx.PropertiesService.getScriptProperties().setProperties(o); },
    clearCache() { store.write((d) => { d.cache = {}; }); },
  };
  return api;
}

module.exports = { create, sleep };
