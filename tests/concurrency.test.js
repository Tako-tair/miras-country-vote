'use strict';
/*
 * Одновременные голоса из нескольких процессов (как параллельные выполнения Apps Script).
 * Общие «таблица», кэш и блокировка — в каталоге на диске; LockService — настоящая межпроцессная блокировка.
 * Отрицательный контроль: без блокировки те же запросы дают дубли — значит, проверка умеет их ловить.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fork } = require('child_process');
const { create } = require('../tools/gas-emulator');
const { PASSWORD } = require('./helpers');

if (process.argv[2] === '--child') {
  // процесс-исполнитель: ждёт общий старт и отправляет свои запросы
  process.on('message', (m) => {
    const emu = create({ dir: m.dir, latency: m.latency, noLock: m.noLock, maxSleep: 30 });
    while (Date.now() < m.startAt) { /* ждём общий старт */ }
    const out = m.bodies.map((b) => emu.post(b));
    process.send(out);
    process.exit(0);
  });
  return;
}

function setupDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gas-conc-'));
  const emu = create({ dir });
  const ss = emu.newSpreadsheet('Голосование');
  emu.setProps({ SPREADSHEET_ID: ss.getId(), ADMIN_PASSWORD: PASSWORD });
  emu.run('setup');
  const adm = emu.post({ a: 'login', password: PASSWORD }).token;
  const key = emu.post({ a: 'screen', adm }).qr.key;
  const phone = () => {
    const me = emu.post({ a: 'me' });
    const s = emu.post({ a: 'scan', dev: me.dev, key });
    return { dev: s.dev, tk: s.ticket };
  };
  return { dir, emu, ssId: ss.getId(), phone };
}

function runParallel(dir, groups, opts = {}) {
  const startAt = Date.now() + 700;
  return Promise.all(groups.map((bodies) => new Promise((resolve, reject) => {
    const c = fork(__filename, ['--child'], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    c.on('message', resolve);
    c.on('error', reject);
    c.send({ dir, bodies, startAt, latency: opts.latency || 2, noLock: !!opts.noLock });
  })));
}
const rows = (s, name) => s.emu.sheet(s.ssId, name).slice(1).filter((r) => r[0] !== '');
let ridN = 0;
const rid = () => 'conc_rid_' + process.pid + '_' + (++ridN).toString().padStart(6, '0');
const NAMES = ['Айдын Касымов', 'Мадина Ахметова', 'Ерлан Нуров', 'Дана Серикова', 'Алия Бекова', 'Тимур Оспанов',
  'Сауле Жумабаева', 'Арман Кенжебаев', 'Жанна Исаева', 'Нурлан Сатпаев', 'Асель Муратова', 'Данияр Абенов'];
const TEAMS = ['kz', 'se', 'it', 'fr', 'es', 'gb', 'no', 'gr', 'ua', 'de'];

test('12 телефонов голосуют одновременно из 6 процессов: все голоса записаны, номера уникальны', async () => {
  const s = setupDir();
  const bodies = NAMES.map((name, i) => {
    const p = s.phone();
    return { a: 'vote', dev: p.dev, tk: p.tk, rid: rid(), name, role: 'student', group: '10А', teamId: TEAMS[i % TEAMS.length] };
  });
  const groups = [0, 1, 2, 3, 4, 5].map((g) => bodies.filter((_, i) => i % 6 === g));
  const res = (await runParallel(s.dir, groups)).flat();
  assert.equal(res.filter((r) => r.ok).length, 12, JSON.stringify(res.filter((r) => !r.ok)));
  const V = rows(s, 'Votes');
  assert.equal(V.length, 12);
  assert.deepEqual(V.map((v) => v[4]).sort((a, b) => a - b), Array.from({ length: 12 }, (_, i) => i + 1));
  assert.equal(new Set(V.map((v) => v[0])).size, 12);
  assert.equal(rows(s, 'Participants').length, 12);
});

test('один и тот же запрос (тот же requestId) одновременно из 4 процессов: один голос', async () => {
  const s = setupDir();
  const p = s.phone();
  const body = { a: 'vote', dev: p.dev, tk: p.tk, rid: rid(), name: 'Айдын Касымов', role: 'student', group: '10А', teamId: 'kz' };
  const res = (await runParallel(s.dir, [[body], [body], [body], [body]])).flat();
  assert.ok(res.every((r) => r.ok), JSON.stringify(res));
  assert.equal(new Set(res.map((r) => r.vote.id)).size, 1);
  assert.equal(rows(s, 'Votes').length, 1);
});

test('один телефон, разные запросы одновременно: один голос, остальные «уже голосовал»', async () => {
  const s = setupDir();
  const p = s.phone();
  const mk = (teamId) => ({ a: 'vote', dev: p.dev, tk: p.tk, rid: rid(), name: 'Айдын Касымов', role: 'student', group: '10А', teamId });
  const res = (await runParallel(s.dir, [[mk('kz')], [mk('se')], [mk('it')], [mk('fr')]])).flat();
  assert.equal(res.filter((r) => r.ok).length, 1, JSON.stringify(res.map((r) => r.error || 'ok')));
  assert.ok(res.filter((r) => !r.ok).every((r) => r.error === 'already'));
  assert.equal(rows(s, 'Votes').length, 1);
  assert.equal(rows(s, 'Participants').length, 1);
});

test('два телефона с одним именем одновременно: проходит только один', async () => {
  const s = setupDir();
  const a = s.phone();
  const b = s.phone();
  const mk = (p) => ({ a: 'vote', dev: p.dev, tk: p.tk, rid: rid(), name: 'Мадина Ахметова', role: 'student', group: '11Б', teamId: 'kz' });
  const res = (await runParallel(s.dir, [[mk(a)], [mk(b)]])).flat();
  assert.deepEqual(res.map((r) => (r.ok ? 'ok' : r.error)).sort(), ['name_taken', 'ok']);
  assert.equal(rows(s, 'Participants').length, 1);
});

test('отрицательный контроль: без блокировки одновременные запросы дают дубли', async () => {
  let dupFound = false;
  for (let attempt = 0; attempt < 3 && !dupFound; attempt++) {
    const s = setupDir();
    const p = s.phone();
    const mk = (teamId) => ({ a: 'vote', dev: p.dev, tk: p.tk, rid: rid(), name: 'Айдын Касымов', role: 'student', group: '10А', teamId });
    await runParallel(s.dir, [[mk('kz')], [mk('se')], [mk('it')], [mk('fr')], [mk('es')], [mk('gb')]], { noLock: true, latency: 6 });
    dupFound = rows(s, 'Votes').length > 1 || rows(s, 'Participants').length > 1;
  }
  assert.ok(dupFound, 'без блокировки дубли должны появляться — иначе проверка выше ничего не доказывает');
});
