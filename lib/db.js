'use strict';
/*
 * База данных SQLite (встроена в Node.js 22.13+, ничего устанавливать не нужно).
 * Файл: data/app.db. Здесь хранится всё: люди, голоса по раундам, страны, настройки, журнал и ключи.
 * Резервные копии: data/backups/ (каждые 5 минут при изменениях и перед сбросом).
 *
 *   people  — кто голосует: имя, ученик/учитель, класс. Один человек = одна запись.
 *   votes   — голоса. В каждом раунде у человека не больше одного голоса (UNIQUE person_id + round).
 *   devices — телефон навсегда привязан к одному человеку (сменить имя с того же телефона нельзя).
 *   teams   — страны (редактируются в админке).
 *   rounds  — когда начался каждый раунд.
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

// База от прошлой версии: у таблиц devices и archive были другие столбцы.
// Переименовываем их до создания новой схемы, данные переносятся ниже (migrate).
(function renameOldTables() {
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  const dev = cols('devices');
  if (dev.length && !dev.includes('person_id')) db.exec('DROP INDEX IF EXISTS devices_participant; ALTER TABLE devices RENAME TO devices_v1;');
  const arch = cols('archive');
  if (arch.length && !arch.includes('data')) db.exec('ALTER TABLE archive RENAME TO archive_v1;');
})();

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE IF NOT EXISTS teams (
    id      TEXT PRIMARY KEY,
    flag    TEXT NOT NULL,
    color   TEXT NOT NULL,
    name_ru TEXT NOT NULL,
    name_kk TEXT NOT NULL,
    name_en TEXT NOT NULL,
    pos     INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS people (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    uniq       TEXT NOT NULL UNIQUE,          -- нормализованное имя + роль + класс: защита от дублей
    role       TEXT NOT NULL CHECK (role IN ('student', 'teacher')),
    grp        TEXT NOT NULL DEFAULT '',      -- класс (10Б); у учителей пусто
    via        TEXT NOT NULL DEFAULT 'qr',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS votes (
    id         TEXT PRIMARY KEY,
    person_id  TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    round      INTEGER NOT NULL,
    team_id    TEXT NOT NULL,
    no         INTEGER NOT NULL,              -- порядковый номер голоса за всё мероприятие
    via        TEXT NOT NULL DEFAULT 'qr',    -- qr | admin
    created_at INTEGER NOT NULL,
    UNIQUE (person_id, round)                 -- один голос в раунде
  );
  CREATE INDEX IF NOT EXISTS votes_created ON votes(created_at);
  CREATE INDEX IF NOT EXISTS votes_team ON votes(team_id);
  CREATE INDEX IF NOT EXISTS votes_round ON votes(round);

  CREATE TABLE IF NOT EXISTS devices (
    hash      TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS devices_person ON devices(person_id);

  CREATE TABLE IF NOT EXISTS rounds (no INTEGER PRIMARY KEY, started_at INTEGER NOT NULL);

  CREATE TABLE IF NOT EXISTS log (
    id   INTEGER PRIMARY KEY AUTOINCREMENT,
    at   INTEGER NOT NULL,
    type TEXT NOT NULL,
    info TEXT
  );
  CREATE TABLE IF NOT EXISTS archive (         -- сюда попадают данные при «Сбросить всё»
    archived_at INTEGER NOT NULL,
    data        TEXT NOT NULL
  );
`);

/* ── перенос данных из прошлой версии (одна таблица participants) ── */
(function migrate() {
  const exists = (t) => !!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  if (!exists('participants') && !exists('devices_v1') && !exists('archive_v1')) return;
  const has = db.prepare('SELECT COUNT(*) AS n FROM people').get().n;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (exists('participants') && !has) {
      const rows = db.prepare('SELECT * FROM participants ORDER BY created_at, rowid').all();
      const insP = db.prepare('INSERT INTO people(id, name, uniq, role, grp, via, created_at) VALUES(?, ?, ?, ?, ?, ?, ?)');
      const insV = db.prepare('INSERT INTO votes(id, person_id, round, team_id, no, via, created_at) VALUES(?, ?, 1, ?, ?, ?, ?)');
      const seen = new Set();
      let first = null;
      rows.forEach((r, i) => {
        const teacher = r.role === 'teacher';
        // раньше учитель выбирал предмет; если один учитель голосовал под двумя предметами,
        // оставляем обе записи, чтобы не потерять голос
        let uniq = teacher ? String(r.uniq).split('|')[0] + '|teacher|' : String(r.uniq);
        if (seen.has(uniq)) uniq += '~' + r.id;
        seen.add(uniq);
        insP.run(r.id, r.name, uniq, r.role, teacher ? '' : r.grp, r.via, r.created_at);
        insV.run('v' + r.id, r.id, r.team_id, r.no || i + 1, r.via, r.created_at);
        if (first == null || r.created_at < first) first = r.created_at;
      });
      if (first != null) db.prepare('INSERT OR IGNORE INTO rounds(no, started_at) VALUES(1, ?)').run(first);
      if (exists('devices_v1')) {
        const insD = db.prepare('INSERT OR IGNORE INTO devices(hash, person_id) SELECT ?, id FROM people WHERE id = ?');
        for (const d of db.prepare('SELECT hash, participant_id FROM devices_v1').all()) insD.run(d.hash, d.participant_id);
      }
    }
    // старый архив (голоса прошлых сбросов) сохраняем одной записью в новом формате
    if (exists('archive_v1')) {
      const old = db.prepare('SELECT * FROM archive_v1').all();
      if (old.length) db.prepare('INSERT INTO archive(archived_at, data) VALUES(?, ?)').run(Date.now(), JSON.stringify({ v1: old }));
    }
    db.exec('DROP TABLE IF EXISTS devices_v1; DROP TABLE IF EXISTS archive_v1; DROP TABLE IF EXISTS participants;');
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    console.error('[db] Не удалось перенести старые данные:', e.message);
  }
})();

const VOTE_SELECT = `SELECT v.id, v.person_id, v.round, v.team_id, v.no, v.via, v.created_at,
  p.name, p.uniq, p.role, p.grp FROM votes v JOIN people p ON p.id = v.person_id`;

const q = {
  metaGet: db.prepare('SELECT value FROM meta WHERE key = ?'),
  metaSet: db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
  settingsAll: db.prepare('SELECT key, value FROM settings'),
  settingSet: db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),

  teamsAll: db.prepare('SELECT * FROM teams ORDER BY pos, rowid'),
  teamInsert: db.prepare('INSERT INTO teams(id, flag, color, name_ru, name_kk, name_en, pos) VALUES(?, ?, ?, ?, ?, ?, ?)'),
  teamUpdate: db.prepare('UPDATE teams SET flag = ?, color = ?, name_ru = ?, name_kk = ?, name_en = ? WHERE id = ?'),
  teamPos: db.prepare('UPDATE teams SET pos = ? WHERE id = ?'),
  teamDelete: db.prepare('DELETE FROM teams WHERE id = ?'),
  teamCount: db.prepare('SELECT COUNT(*) AS n FROM teams'),
  teamsDeleteAll: db.prepare('DELETE FROM teams'),

  personById: db.prepare('SELECT * FROM people WHERE id = ?'),
  personByUniq: db.prepare('SELECT * FROM people WHERE uniq = ?'),
  // тот же человек по имени, в любом классе и роли (uniq = «ключ имени|роль|класс»)
  personByKey: db.prepare('SELECT * FROM people WHERE substr(uniq, 1, ?) = ? LIMIT 1'),
  personUpdate: db.prepare('UPDATE people SET name = ?, uniq = ?, role = ?, grp = ? WHERE id = ?'),
  personByDevice: db.prepare('SELECT p.* FROM devices d JOIN people p ON p.id = d.person_id WHERE d.hash = ?'),
  personInsert: db.prepare('INSERT INTO people(id, name, uniq, role, grp, via, created_at) VALUES(?, ?, ?, ?, ?, ?, ?)'),
  personDelete: db.prepare('DELETE FROM people WHERE id = ?'),
  peopleAll: db.prepare('SELECT * FROM people ORDER BY created_at, rowid'),
  peopleCount: db.prepare('SELECT COUNT(*) AS n FROM people'),

  deviceInsert: db.prepare('INSERT INTO devices(hash, person_id) VALUES(?, ?)'),
  deviceLink: db.prepare('INSERT OR IGNORE INTO devices(hash, person_id) VALUES(?, ?)'),
  deviceCount: db.prepare('SELECT COUNT(*) AS n FROM devices WHERE person_id = ?'),
  devicesAll: db.prepare('SELECT hash, person_id FROM devices'),

  voteById: db.prepare(VOTE_SELECT + ' WHERE v.id = ?'),
  voteOf: db.prepare(VOTE_SELECT + ' WHERE v.person_id = ? AND v.round = ?'),
  votesOfPerson: db.prepare(VOTE_SELECT + ' WHERE v.person_id = ? ORDER BY v.round'),
  votesAll: db.prepare(VOTE_SELECT + ' ORDER BY v.created_at, v.rowid'),
  votesRecent: db.prepare(VOTE_SELECT + ' WHERE v.round = ? ORDER BY v.created_at DESC, v.rowid DESC LIMIT ?'),
  voteInsert: db.prepare('INSERT INTO votes(id, person_id, round, team_id, no, via, created_at) VALUES(?, ?, ?, ?, ?, ?, ?)'),
  voteDelete: db.prepare('DELETE FROM votes WHERE id = ?'),
  voteMove: db.prepare('UPDATE votes SET team_id = ? WHERE id = ?'),
  votesOfPersonCount: db.prepare('SELECT COUNT(*) AS n FROM votes WHERE person_id = ?'),
  votedTeam: db.prepare('SELECT 1 FROM votes WHERE person_id = ? AND team_id = ? LIMIT 1'),
  maxNo: db.prepare('SELECT COALESCE(MAX(no), 0) AS n FROM votes'),
  counts: db.prepare('SELECT team_id, COUNT(*) AS n FROM votes GROUP BY team_id'),
  countsByRound: db.prepare('SELECT round, team_id, COUNT(*) AS n FROM votes GROUP BY round, team_id'),
  countTeam: db.prepare('SELECT COUNT(*) AS n FROM votes WHERE team_id = ?'),
  totals: db.prepare(`SELECT COUNT(*) AS total,
    COALESCE(SUM(p.role = 'student'), 0) AS students, COALESCE(SUM(p.role = 'teacher'), 0) AS teachers
    FROM votes v JOIN people p ON p.id = v.person_id`),
  roundTotal: db.prepare('SELECT COUNT(*) AS n FROM votes WHERE round = ?'),

  roundsAll: db.prepare('SELECT no, started_at FROM rounds ORDER BY no'),
  roundInsert: db.prepare('INSERT OR REPLACE INTO rounds(no, started_at) VALUES(?, ?)'),
  roundDelete: db.prepare('DELETE FROM rounds WHERE no = ?'),

  log: db.prepare('INSERT INTO log(at, type, info) VALUES(?, ?, ?)'),
  logRecent: db.prepare('SELECT at, type, info FROM log ORDER BY id DESC LIMIT ?'),
  logAll: db.prepare('SELECT at, type, info FROM log ORDER BY id'),
  archiveInsert: db.prepare('INSERT INTO archive(archived_at, data) VALUES(?, ?)'),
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

let dirty = false;
let rev = 0; // растёт при каждом изменении данных (для копии на экране)
function touch() { dirty = true; rev++; }
function getRev() { return rev; }

function log(type, info) {
  q.log.run(Date.now(), type, info == null ? null : JSON.stringify(info));
}

/* ── преобразование строк ── */
function personRow(r) {
  if (!r) return null;
  return { id: r.id, name: r.name, uniq: r.uniq, role: r.role, group: r.grp, via: r.via, at: r.created_at };
}
function voteRow(r) {
  if (!r) return null;
  return {
    id: r.id, personId: r.person_id, round: r.round, teamId: r.team_id, no: r.no, via: r.via, at: r.created_at,
    name: r.name, role: r.role, group: r.grp,
  };
}
function teamRow(r) {
  return { id: r.id, flag: r.flag, color: r.color, name: { ru: r.name_ru, kk: r.name_kk, en: r.name_en } };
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

/* ── страны ── */
function teams() { return q.teamsAll.all().map(teamRow); }
function seedTeams(list) {
  if (q.teamCount.get().n > 0) return;
  tx(() => {
    list.forEach((t, i) => q.teamInsert.run(t.id, t.flag, t.color, t.name.ru, t.name.kk || t.name.ru, t.name.en || t.name.ru, i));
  });
}
function addTeam(t) {
  tx(() => {
    const pos = q.teamCount.get().n;
    q.teamInsert.run(t.id, t.flag, t.color, t.name.ru, t.name.kk, t.name.en, pos);
  });
  touch();
}
function updateTeam(t) {
  q.teamUpdate.run(t.flag, t.color, t.name.ru, t.name.kk, t.name.en, t.id);
  touch();
}
function deleteTeam(id) {
  return tx(() => {
    if (q.countTeam.get(id).n > 0) return false;
    q.teamDelete.run(id);
    q.teamsAll.all().forEach((r, i) => q.teamPos.run(i, r.id));
    return true;
  }) && (touch(), true);
}
function orderTeams(ids) {
  tx(() => { ids.forEach((id, i) => q.teamPos.run(i, id)); });
  touch();
}
function teamVotes(id) { return q.countTeam.get(id).n; }

/* ── люди и голоса ── */
function personById(id) { return personRow(q.personById.get(id)); }
function personByDevice(hash) { return personRow(q.personByDevice.get(hash)); }
function personByUniq(uniq) { return personRow(q.personByUniq.get(uniq)); }
function people() { return q.peopleAll.all().map(personRow); }
function voteOf(personId, round) { return voteRow(q.voteOf.get(personId, round)); }
function votesOf(personId) { return q.votesOfPerson.all(personId).map(voteRow); }
function voteById(id) { return voteRow(q.voteById.get(id)); }
function allVotes() { return q.votesAll.all().map(voteRow); }
function recent(round, n) { return q.votesRecent.all(round, n).map(voteRow); }

/*
 * Голос — атомарно, одной транзакцией.
 *   person   — { id, name, uniq, role, group } — новый человек (если устройства/квитанции нет)
 *   known    — id уже известного человека (по устройству/квитанции) или null
 *   opts     — { round, teamId, deviceHash, via, uniqueTeam, maxPerTeam, voteId }
 * Возвращает { vote } или { error, vote? }.
 */
function castVote(person, known, opts) {
  try {
    return tx(() => {
      let pid = known;
      if (!pid && opts.deviceHash) {
        const byDev = q.personByDevice.get(opts.deviceHash);
        if (byDev) pid = byDev.id;
      }
      if (!pid) {
        const same = q.personByUniq.get(person.uniq);
        // Человек с таким именем уже есть (в любом классе): голос с чужого телефона не принимаем —
        // так нельзя проголосовать второй раз, выбрав другой класс или почистив браузер.
        // Организатор (via=admin) может добавить голос тому же человеку или его полному тёзке.
        if (opts.via !== 'admin' && (same || personByKeyRaw(person.uniq))) return { error: 'name_taken' };
        if (same) {
          pid = same.id;
        } else {
          pid = person.id;
          q.personInsert.run(person.id, person.name, person.uniq, person.role, person.group || '', opts.via, Date.now());
        }
      }
      if (opts.deviceHash) q.deviceLink.run(opts.deviceHash, pid);
      const ex = q.voteOf.get(pid, opts.round);
      if (ex) return { error: 'already', vote: voteRow(ex) };
      if (opts.uniqueTeam && q.votedTeam.get(pid, opts.teamId)) return { error: 'team_used' };
      if (opts.maxPerTeam > 0 && q.countTeam.get(opts.teamId).n >= opts.maxPerTeam) return { error: 'team_full' };
      const no = q.maxNo.get().n + 1;
      const at = Date.now();
      q.voteInsert.run(opts.voteId, pid, opts.round, opts.teamId, no, opts.via, at);
      const v = voteRow(q.voteById.get(opts.voteId));
      log('vote', { id: v.id, no, name: v.name, round: opts.round, via: opts.via });
      touch();
      return { vote: v };
    });
  } catch (e) {
    const m = String(e && e.message);
    if (m.includes('people.uniq')) return { error: 'name_taken' };
    if (m.includes('votes.person_id')) return { error: 'already' };
    throw e;
  }
}

function nameKey(uniq) { return String(uniq).split('|')[0]; }
function personByKeyRaw(uniq) {
  const k = nameKey(uniq) + '|';
  return q.personByKey.get(k.length, k);
}

/* Исправить имя / роль / класс человека (организатор). Ошибка 'name_taken', если такое уже есть. */
function updatePerson(id, f) {
  const p = q.personById.get(id);
  if (!p) return { error: 'not_found' };
  const other = q.personByUniq.get(f.uniq);
  if (other && other.id !== id) return { error: 'name_taken' };
  q.personUpdate.run(f.name, f.uniq, f.role, f.group || '', id);
  log('person', { id, from: p.name, name: f.name, group: f.group || '' });
  touch();
  return { person: personRow(q.personById.get(id)) };
}
/* Удалить человека со всеми голосами и привязкой телефонов */
function deletePerson(id) {
  return tx(() => {
    const p = personRow(q.personById.get(id));
    if (!p) return null;
    const votes = q.votesOfPerson.all(id).map(voteRow);
    q.personDelete.run(id);
    log('person-delete', { id, name: p.name, votes: votes.length });
    touch();
    return { person: p, votes };
  });
}

function linkDevice(hash, pid) {
  if (q.deviceCount.get(pid).n >= 5) return;
  if (q.deviceLink.run(hash, pid).changes) touch();
}

function removeVote(id) {
  return tx(() => {
    const v = voteRow(q.voteById.get(id));
    if (!v) return null;
    q.voteDelete.run(id);
    // у человека не осталось голосов — удаляем и его (можно будет зарегистрироваться заново, например исправив имя)
    if (q.votesOfPersonCount.get(v.personId).n === 0) q.personDelete.run(v.personId);
    log('remove', { id, name: v.name, round: v.round });
    touch();
    return v;
  });
}
function moveVote(id, teamId) {
  const v = voteRow(q.voteById.get(id));
  if (!v) return null;
  q.voteMove.run(teamId, id);
  log('move', { id, name: v.name, from: v.teamId, to: teamId, round: v.round });
  touch();
  return Object.assign(v, { teamId });
}

function counts() {
  const c = {};
  for (const r of q.counts.all()) c[r.team_id] = r.n;
  return c;
}
function countsByRound() {
  const c = {};
  for (const r of q.countsByRound.all()) {
    if (!c[r.round]) c[r.round] = {};
    c[r.round][r.team_id] = r.n;
  }
  return c;
}
function totals(round) {
  const r = q.totals.get();
  const out = { total: r.total, students: r.students, teachers: r.teachers, people: q.peopleCount.get().n };
  if (round != null) out.round = q.roundTotal.get(round).n;
  return out;
}

/* ── раунды ── */
function rounds() { return q.roundsAll.all().map((r) => ({ no: r.no, at: r.started_at })); }
function startRound(no) { q.roundInsert.run(no, Date.now()); touch(); }
function dropRound(no) { q.roundDelete.run(no); touch(); }

/* ── сброс: всё уходит в архив (одной записью JSON) ── */
function reset() {
  backup('before-reset');
  tx(() => {
    const data = { people: q.peopleAll.all(), votes: q.votesAll.all(), rounds: q.roundsAll.all() };
    q.archiveInsert.run(Date.now(), JSON.stringify(data));
    db.exec('DELETE FROM votes; DELETE FROM devices; DELETE FROM people; DELETE FROM rounds;');
    log('reset', null);
  });
  touch();
}

function recentLog(n) {
  return q.logRecent.all(n).map((r) => ({ at: r.at, type: r.type, info: r.info ? JSON.parse(r.info) : null }));
}
function allLog() {
  return q.logAll.all().map((r) => ({ at: r.at, type: r.type, info: r.info ? JSON.parse(r.info) : null }));
}

/* ── полная копия данных (для восстановления после перезапуска хостинга) ── */
function exportData() {
  return {
    teams: q.teamsAll.all().map((r) => [r.id, r.flag, r.color, r.name_ru, r.name_kk, r.name_en, r.pos]),
    people: q.peopleAll.all().map((r) => [r.id, r.name, r.uniq, r.role, r.grp, r.via, r.created_at]),
    votes: q.votesAll.all().map((r) => [r.id, r.person_id, r.round, r.team_id, r.no, r.via, r.created_at]),
    devices: q.devicesAll.all().map((r) => [r.hash, r.person_id]),
    rounds: q.roundsAll.all().map((r) => [r.no, r.started_at]),
    settings: Object.fromEntries(q.settingsAll.all().map((r) => [r.key, r.value])),
  };
}
function importData(d) {
  const str = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
  const int = (v) => Number.isInteger(v) && v >= 0;
  return tx(() => {
    if (q.peopleCount.get().n > 0) throw new Error('not_empty');
    if (Array.isArray(d.teams) && d.teams.length) {
      q.teamsDeleteAll.run();
      for (const r of d.teams) {
        if (Array.isArray(r) && str(r[0], 16) && str(r[1], 16) && str(r[2], 16) && str(r[3], 60) && str(r[4], 60) && str(r[5], 60)) {
          q.teamInsert.run(r[0], r[1], r[2], r[3], r[4], r[5], int(r[6]) ? r[6] : 0);
        }
      }
    }
    for (const r of d.people || []) {
      if (!Array.isArray(r) || !str(r[0], 64) || !str(r[1], 120) || !str(r[2], 300) || !['student', 'teacher'].includes(r[3])) continue;
      if (typeof r[4] !== 'string' || r[4].length > 40 || !['qr', 'admin'].includes(r[5]) || !int(r[6])) continue;
      if (q.personByUniq.get(r[2]) || q.personById.get(r[0])) continue;
      q.personInsert.run(r[0], r[1], r[2], r[3], r[4], r[5], r[6]);
    }
    let n = 0;
    for (const r of d.votes || []) {
      if (!Array.isArray(r) || !str(r[0], 64) || !q.personById.get(r[1]) || !int(r[2]) || !str(r[3], 16) || !int(r[4])) continue;
      if (!['qr', 'admin'].includes(r[5]) || !int(r[6]) || q.voteOf.get(r[1], r[2])) continue;
      q.voteInsert.run(r[0], r[1], r[2], r[3], r[4], r[5], r[6]);
      n++;
    }
    for (const r of d.devices || []) {
      if (Array.isArray(r) && str(r[0], 128) && q.personById.get(r[1])) q.deviceLink.run(r[0], r[1]);
    }
    for (const r of d.rounds || []) {
      if (Array.isArray(r) && int(r[0]) && int(r[1])) q.roundInsert.run(r[0], r[1]);
    }
    for (const [k, v] of Object.entries(d.settings || {})) {
      if (str(k, 40) && typeof v === 'string' && v.length < 200000) q.settingSet.run(k, v);
    }
    log('restore', { n });
    touch();
    return n;
  });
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
  DATA_DIR, DB_FILE, FRESH, getMeta, setMeta, getSettings, setSettings, log, recentLog, allLog, backup, close,
  teams, seedTeams, addTeam, updateTeam, deleteTeam, orderTeams, teamVotes,
  personById, personByDevice, personByUniq, people, updatePerson, deletePerson, nameKey, voteOf, votesOf, voteById, allVotes, recent,
  castVote, linkDevice, removeVote, moveVote, counts, countsByRound, totals,
  rounds, startRound, dropRound, reset, exportData, importData, getRev,
};
