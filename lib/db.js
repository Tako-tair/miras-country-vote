'use strict';
/*
 * База данных SQLite (встроена в Node.js 22.13+, ничего устанавливать не нужно).
 * Файл: data/app.db. Все голоса, настройки, журнал действий и ключи хранятся здесь.
 * Резервные копии: data/backups/ (каждые 5 минут при изменениях и перед сбросом).
 */
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'app.db');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
fs.mkdirSync(DATA_DIR, { recursive: true });

// Node.js пишет «SQLite is an experimental feature» — прячем это предупреждение
const emitWarning = process.emitWarning;
process.emitWarning = function (warning, ...rest) {
  const msg = typeof warning === 'string' ? warning : warning && warning.message;
  if (msg && msg.includes('SQLite is an experimental feature')) return undefined;
  return emitWarning.call(this, warning, ...rest);
};
let DatabaseSync;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch (_) {
  console.error('\n  Нужен Node.js 22.13 или новее (лучше 24 LTS): https://nodejs.org\n');
  process.exit(1);
}
process.emitWarning = emitWarning;

// FRESH = база создана заново при этом запуске (например, бесплатный хостинг стёр диск)
const FRESH = !fs.existsSync(DB_FILE);
const db = new DatabaseSync(DB_FILE);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS participants (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    uniq       TEXT NOT NULL UNIQUE,          -- нормализованное имя + роль + класс: защита от дублей
    role       TEXT NOT NULL CHECK (role IN ('student', 'teacher')),
    grp        TEXT NOT NULL,                 -- класс (10Б) или id предмета
    team_id    TEXT NOT NULL,
    via        TEXT NOT NULL DEFAULT 'qr',    -- qr | admin
    no         INTEGER NOT NULL DEFAULT 0,    -- порядковый номер голоса
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS participants_created ON participants(created_at);
  CREATE INDEX IF NOT EXISTS participants_team ON participants(team_id);
  CREATE TABLE IF NOT EXISTS devices (         -- одно устройство = один голос
    hash           TEXT PRIMARY KEY,
    participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS devices_participant ON devices(participant_id);
  CREATE TABLE IF NOT EXISTS log (
    id   INTEGER PRIMARY KEY AUTOINCREMENT,
    at   INTEGER NOT NULL,
    type TEXT NOT NULL,
    info TEXT
  );
  CREATE TABLE IF NOT EXISTS archive (         -- сюда попадают голоса при «Сбросить всё»
    id TEXT, name TEXT, role TEXT, grp TEXT, team_id TEXT, via TEXT, created_at INTEGER, archived_at INTEGER
  );
`);

const q = {
  metaGet: db.prepare('SELECT value FROM meta WHERE key = ?'),
  metaSet: db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
  settingsAll: db.prepare('SELECT key, value FROM settings'),
  settingSet: db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
  byId: db.prepare('SELECT * FROM participants WHERE id = ?'),
  byDevice: db.prepare('SELECT p.* FROM devices d JOIN participants p ON p.id = d.participant_id WHERE d.hash = ?'),
  byUniq: db.prepare('SELECT id FROM participants WHERE uniq = ?'),
  insert: db.prepare('INSERT INTO participants(id, name, uniq, role, grp, team_id, via, no, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)'),
  count: db.prepare('SELECT COUNT(*) AS n FROM participants'),
  insertDevice: db.prepare('INSERT INTO devices(hash, participant_id) VALUES(?, ?)'),
  linkDevice: db.prepare('INSERT OR IGNORE INTO devices(hash, participant_id) VALUES(?, ?)'),
  deviceCount: db.prepare('SELECT COUNT(*) AS n FROM devices WHERE participant_id = ?'),
  all: db.prepare('SELECT * FROM participants ORDER BY created_at, rowid'),
  recent: db.prepare('SELECT * FROM participants ORDER BY created_at DESC, rowid DESC LIMIT ?'),
  counts: db.prepare('SELECT team_id, COUNT(*) AS n FROM participants GROUP BY team_id'),
  countTeam: db.prepare('SELECT COUNT(*) AS n FROM participants WHERE team_id = ?'),
  totals: db.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(role = 'student'), 0) AS students, COALESCE(SUM(role = 'teacher'), 0) AS teachers FROM participants"),
  remove: db.prepare('DELETE FROM participants WHERE id = ?'),
  move: db.prepare('UPDATE participants SET team_id = ? WHERE id = ?'),
  archiveAll: db.prepare('INSERT INTO archive SELECT id, name, role, grp, team_id, via, created_at, ? FROM participants'),
  deleteAll: db.prepare('DELETE FROM participants'),
  log: db.prepare('INSERT INTO log(at, type, info) VALUES(?, ?, ?)'),
  logRecent: db.prepare('SELECT at, type, info FROM log ORDER BY id DESC LIMIT ?'),
  devicesAll: db.prepare('SELECT hash, participant_id FROM devices'),
  settingsRaw: db.prepare('SELECT key, value FROM settings'),
  insertDeviceIgnore: db.prepare('INSERT OR IGNORE INTO devices(hash, participant_id) VALUES(?, ?)'),
};

function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (_) { /* уже откатилось */ }
    throw e;
  }
}

function row(r) {
  if (!r) return null;
  return { id: r.id, name: r.name, uniq: r.uniq, role: r.role, group: r.grp, teamId: r.team_id, via: r.via, no: r.no, at: r.created_at };
}

let dirty = false;
let rev = 0; // растёт при каждом изменении данных (для копии на экране)
function touch() { dirty = true; rev++; }
function log(type, info) {
  q.log.run(Date.now(), type, info == null ? null : JSON.stringify(info));
}

/* ── meta (ключи) и настройки ── */
function getMeta(key) {
  const r = q.metaGet.get(key);
  return r ? r.value : null;
}
function setMeta(key, value) { q.metaSet.run(key, String(value)); }

function getSettings(defaults) {
  const out = Object.assign({}, defaults);
  for (const r of q.settingsAll.all()) {
    try { out[r.key] = JSON.parse(r.value); } catch (_) { /* битое значение — берём по умолчанию */ }
  }
  return out;
}
function setSettings(patch) {
  tx(() => {
    for (const [k, v] of Object.entries(patch)) q.settingSet.run(k, JSON.stringify(v));
  });
  touch();
}

/* ── голоса ── */
// Регистрирует голос атомарно. Возвращает { participant } или { error, participant? }
function register(p, deviceHash, maxPerTeam) {
  try {
    return tx(() => {
      if (deviceHash) {
        const ex = q.byDevice.get(deviceHash);
        if (ex) return { error: 'already', participant: row(ex) };
      }
      if (q.byUniq.get(p.uniq)) return { error: 'name_taken' };
      if (maxPerTeam > 0 && q.countTeam.get(p.teamId).n >= maxPerTeam) return { error: 'team_full' };
      p.no = q.count.get().n + 1;
      q.insert.run(p.id, p.name, p.uniq, p.role, p.group, p.teamId, p.via, p.no, p.at);
      if (deviceHash) q.insertDevice.run(deviceHash, p.id);
      log('vote', { id: p.id, no: p.no, name: p.name, via: p.via });
      touch();
      return { participant: p };
    });
  } catch (e) {
    // запасная защита на уровне базы (UNIQUE)
    const m = String(e && e.message);
    if (m.includes('participants.uniq')) return { error: 'name_taken' };
    if (m.includes('devices.hash')) return { error: 'already' };
    throw e;
  }
}
function byId(id) { return row(q.byId.get(id)); }
function byDevice(hash) { return row(q.byDevice.get(hash)); }
function linkDevice(hash, pid) {
  if (q.deviceCount.get(pid).n >= 5) return;
  if (q.linkDevice.run(hash, pid).changes) touch();
}
function all() { return q.all.all().map(row); }
function recent(n) { return q.recent.all(n).map(row); }
function counts() {
  const c = {};
  for (const r of q.counts.all()) c[r.team_id] = r.n;
  return c;
}
function totals() {
  const r = q.totals.get();
  return { total: r.total, students: r.students, teachers: r.teachers };
}
function remove(id) {
  const p = byId(id);
  if (!p) return null;
  q.remove.run(id);
  log('remove', { id, name: p.name });
  touch();
  return p;
}
function move(id, teamId) {
  const p = byId(id);
  if (!p) return null;
  q.move.run(teamId, id);
  log('move', { id, name: p.name, from: p.teamId, to: teamId });
  touch();
  return Object.assign(p, { teamId });
}
function reset() {
  backup('before-reset');
  tx(() => {
    q.archiveAll.run(Date.now());
    q.deleteAll.run();
    log('reset', null);
  });
  touch();
}
/* ── полная копия данных (для восстановления после перезапуска хостинга) ── */
function exportData() {
  return {
    participants: q.all.all().map((r) => [r.id, r.name, r.uniq, r.role, r.grp, r.team_id, r.via, r.no, r.created_at]),
    devices: q.devicesAll.all().map((r) => [r.hash, r.participant_id]),
    settings: Object.fromEntries(q.settingsRaw.all().map((r) => [r.key, r.value])),
  };
}
function importData(d) {
  const str = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
  return tx(() => {
    if (q.count.get().n > 0) throw new Error('not_empty');
    let n = 0;
    for (const r of d.participants || []) {
      if (!Array.isArray(r) || !str(r[0], 64) || !str(r[1], 120) || !str(r[2], 300) || !['student', 'teacher'].includes(r[3])) continue;
      if (!str(r[4], 40) || !str(r[5], 16) || !['qr', 'admin'].includes(r[6]) || !Number.isFinite(r[7]) || !Number.isFinite(r[8])) continue;
      if (q.byUniq.get(r[2]) || q.byId.get(r[0])) continue;
      q.insert.run(r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8]);
      n++;
    }
    for (const r of d.devices || []) {
      if (Array.isArray(r) && str(r[0], 128) && q.byId.get(r[1])) q.insertDeviceIgnore.run(r[0], r[1]);
    }
    for (const [k, v] of Object.entries(d.settings || {})) {
      if (str(k, 40) && typeof v === 'string' && v.length < 200000) q.settingSet.run(k, v);
    }
    log('restore', { n });
    touch();
    return n;
  });
}
function getRev() { return rev; }

function recentLog(n) {
  return q.logRecent.all(n).map((r) => ({ at: r.at, type: r.type, info: r.info ? JSON.parse(r.info) : null }));
}

/* ── резервные копии ── */
function backup(reason) {
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    const file = path.join(BACKUP_DIR, `app-${stamp}${reason ? '-' + reason : ''}.db`);
    if (fs.existsSync(file)) return;
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.db')).sort();
    while (files.length > 30) fs.unlinkSync(path.join(BACKUP_DIR, files.shift()));
  } catch (e) {
    console.error('[db] Не удалось сделать резервную копию:', e.message);
  }
}
setInterval(() => {
  if (dirty) { dirty = false; backup(); }
}, 5 * 60 * 1000).unref();

function close() {
  try { db.close(); } catch (_) { /* уже закрыта */ }
}

module.exports = {
  DATA_DIR, DB_FILE, FRESH, getMeta, setMeta, getSettings, setSettings, register, byId, byDevice, linkDevice,
  all, recent, counts, totals, remove, move, reset, log, recentLog, backup, close,
  exportData, importData, getRev,
};
