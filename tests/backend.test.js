'use strict';
/*
 * Проверки серверной части (apps-script/Code.gs) на эмуляторе Apps Script.
 * Запуск: node --test tests/
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { fresh, login, admin, phone, scan, vote, rid, rows, PASSWORD } = require('./helpers');

const SCHEMA = {
  Settings: ['key', 'value', 'updated_at', 'description'],
  Teams: ['team_id', 'flag_code', 'name_ru', 'name_kk', 'name_en', 'color', 'sort_order', 'active'],
  Participants: ['participant_id', 'display_name', 'name_key', 'role', 'class', 'registered_at', 'device_hash', 'source'],
  Votes: ['vote_id', 'participant_id', 'round', 'team_id', 'vote_no', 'source', 'created_at', 'request_id'],
  AuditLog: ['at', 'actor', 'action', 'details', 'data'],
};

test('setup: листы, настройки, страны, ключи; повторный запуск ничего не дублирует', () => {
  const emu = fresh();
  for (const [name, hdr] of Object.entries(SCHEMA)) assert.deepEqual(emu.sheet(emu.ssId, name)[0].slice(0, hdr.length), hdr, name);
  const props = emu.props();
  assert.ok(props.SECRET_KEY.length >= 32);
  assert.ok(props.ADMIN_PASSWORD_HASH.startsWith('pbkdf2-sha256$'));
  assert.equal(props.ADMIN_PASSWORD, undefined, 'открытый пароль удалён');
  assert.equal(rows(emu, 'Teams').length, 10);
  const nSettings = rows(emu, 'Settings').length;
  // данные + повторный setup
  const adm = login(emu);
  const p = phone(emu, adm);
  assert.equal(vote(emu, p, { name: 'Айдын Касымов', role: 'student', group: '10А', teamId: 'kz' }).ok, true);
  emu.run('setup');
  emu.run('setup');
  assert.equal(rows(emu, 'Teams').length, 10);
  assert.equal(rows(emu, 'Settings').length, nSettings);
  assert.equal(rows(emu, 'Votes').length, 1);
  assert.equal(rows(emu, 'Participants').length, 1);
  assert.deepEqual(emu.sheetNames(emu.ssId).filter((n) => SCHEMA[n]).sort(), Object.keys(SCHEMA).sort());
});

test('setup: несовпадение структуры — понятная ошибка, данные не тронуты', () => {
  const emu = fresh();
  const adm = login(emu);
  const p = phone(emu, adm);
  vote(emu, p, { name: 'Айдын Касымов', role: 'student', group: '10А', teamId: 'kz' });
  // кто-то переименовал заголовок
  const sh = emu.ctx.SpreadsheetApp.openById(emu.ssId).getSheetByName('Votes');
  sh.getRange(1, 3).setValue('раунд');
  const before = JSON.stringify(emu.sheet(emu.ssId, 'Votes'));
  assert.throws(() => emu.run('setup'), /СТРУКТУРА ТАБЛИЦЫ НЕ СОВПАДАЕТ[\s\S]*Votes[\s\S]*round/);
  assert.equal(JSON.stringify(emu.sheet(emu.ssId, 'Votes')), before);
  // API отвечает кодом без подробностей (кэш публичного состояния мог остаться — очищаем)
  emu.clearCache();
  const r = emu.post({ a: 'me', dev: p.dev });
  assert.deepEqual([r.ok, r.error], [false, 'schema']);
  assert.ok(!JSON.stringify(r).includes('Votes'));
  // checkSetup() показывает ту же понятную ошибку
  assert.throws(() => emu.run('checkSetup'), /Votes/);
  // после исправления заголовка всё снова работает, данные на месте
  sh.getRange(1, 3).setValue('round');
  emu.run('setup');
  assert.equal(emu.post({ a: 'me', dev: p.dev }).person.name, 'Айдын Касымов');
});

test('не настроено: ping отвечает, остальное — not_configured без подробностей', () => {
  const emu = fresh({ setup: false });
  emu.setProps({ SPREADSHEET_ID: '' });
  const g = emu.get({ a: 'ping' });
  assert.equal(g.mime, 'application/json');
  const ping = JSON.parse(g.body);
  assert.equal(ping.ok, true);
  assert.equal(ping.ready, false);
  const r = emu.post({ a: 'me' });
  assert.deepEqual([r.ok, r.error], [false, 'not_configured']);
  assert.deepEqual(emu.post({ a: 'nope' }).error, 'unknown_action');
  assert.equal(emu.post('{bad').error, 'bad_json');
  assert.equal(emu.post('x'.repeat(20000)).error, 'too_large');
  assert.equal(JSON.parse(emu.get({ a: 'vote' }).body).error, 'use_post');
});

test('большой экран без пароля: только то, что видно в зале; по настройке — только после входа', () => {
  const emu = fresh();
  const adm = login(emu);
  // без токена экран открывается
  const pub = emu.post({ a: 'screen' });
  assert.equal(pub.ok, true);
  assert.match(pub.qr.key, /^[a-z0-9]{10}$/);
  // голос, чтобы проверить, что выбор не раскрывается
  const me = emu.post({ a: 'me' });
  const sc = emu.post({ a: 'scan', dev: me.dev, key: pub.qr.key });
  assert.equal(emu.post({ a: 'vote', dev: sc.dev, tk: sc.ticket, rid: rid(), name: 'Айдана Касымова', role: 'student', group: '10А', teamId: 'it' }).ok, true);
  const after = emu.post({ a: 'screen' });
  assert.equal(after.totals.total, 1);
  const txt = JSON.stringify(after);
  assert.ok(!/"counts"|"teamId"|"count"/.test(txt), 'голоса по странам на экран не попадают');
  assert.ok(!txt.includes('Касымова'), 'полное имя не показывается по умолчанию');
  assert.ok(!/h_[A-Za-z0-9_-]{20,}|SECRET|PASSWORD|docs\.google/.test(txt), 'никаких служебных данных');
  // организатор включает «экран только после входа»
  assert.equal(admin(emu, adm, 'settings', { screenLogin: true }).ok, true);
  assert.equal(admin(emu, adm, 'admin_state').settings.screenLogin, true);
  assert.equal(emu.post({ a: 'screen' }).error, 'auth');
  assert.equal(emu.post({ a: 'screen', adm: adm + 'x' }).error, 'auth');
  assert.equal(admin(emu, adm, 'screen').ok, true);
  // и выключает обратно
  assert.equal(admin(emu, adm, 'settings', { screenLogin: false }).ok, true);
  assert.equal(emu.post({ a: 'screen' }).ok, true);
});

test('меню таблицы: настройка и пароль без «Свойств скрипта»', () => {
  const { create } = require('../tools/gas-emulator');
  const emu = create();
  const ss = emu.newSpreadsheet('Голосование');
  emu.env.activeSpreadsheetId = ss.getId(); // код вставлен через «Расширения → Apps Script» этой таблицы
  const ui = { context: true, answers: [], log: [], menus: [] };
  emu.env.ui = ui;
  emu.run('onOpen');
  assert.equal(ui.menus[0].name, '🗳 Голосование');
  assert.deepEqual(ui.menus[0].items.map((x) => x[1]), ['menuSetup', 'menuPassword', 'menuCheck', 'menuLogoutAll', 'menuUnlock']);
  // короткий пароль и несовпадение — ничего не сохраняется
  ui.answers.push('short');
  emu.run('menuSetup');
  assert.match(ui.log.at(-1)[1], /короче 8/);
  ui.answers.push('good-password-1', 'другой-пароль');
  emu.run('menuSetup');
  assert.match(ui.log.at(-1)[1], /не совпали/);
  assert.equal(emu.props().ADMIN_PASSWORD_HASH, undefined);
  // всё верно: пароль → хеш, таблица запомнена, листы созданы, итог и подсказка про развертывание
  ui.answers.push('good-password-1', 'good-password-1');
  emu.run('menuSetup');
  const done = ui.log.at(-1);
  assert.equal(done[1], 'Готово: таблица настроена');
  assert.match(done[2], /Новое развертывание/);
  const props = emu.props();
  assert.equal(props.SPREADSHEET_ID, ss.getId());
  assert.ok(props.ADMIN_PASSWORD_HASH && props.SECRET_KEY);
  assert.equal(props.ADMIN_PASSWORD, undefined);
  assert.ok(emu.sheetNames(ss.getId()).includes('Votes'));
  const tok = emu.post({ a: 'login', password: 'good-password-1' }).token;
  assert.ok(tok);
  // повторный запуск меню пароль не спрашивает
  const n = ui.log.length;
  emu.run('menuSetup');
  assert.equal(ui.log.slice(n).filter((x) => x[0] === 'prompt').length, 0);
  // смена пароля из меню: старые входы завершены, старый пароль не подходит
  ui.answers.push('new-password-22', 'new-password-22');
  emu.run('menuPassword');
  assert.equal(ui.log.at(-1)[1], 'Пароль изменён');
  assert.equal(emu.post({ a: 'admin_state', adm: tok }).error, 'auth');
  assert.equal(emu.post({ a: 'login', password: 'good-password-1' }).error, 'wrong');
  assert.ok(emu.post({ a: 'login', password: 'new-password-22' }).ok);
  // пароль нигде в таблице, в журнале только факт смены
  const all = JSON.stringify(['Settings', 'Teams', 'Participants', 'Votes', 'AuditLog'].map((x) => emu.sheet(ss.getId(), x)));
  assert.ok(!all.includes('good-password-1') && !all.includes('new-password-22'));
  assert.ok(all.includes('Пароль организатора изменён'));
  // из редактора (без открытой таблицы) окна недоступны — как в Google
  ui.context = false;
  assert.throws(() => emu.run('menuPassword'), /getUi/);
});

test('вход администратора: хеш, лимит попыток, токен, выход везде, смена пароля', () => {
  const emu = fresh();
  assert.equal(emu.post({ a: 'admin_state' }).error, 'auth');
  assert.equal(emu.post({ a: 'login', password: 'wrong' }).error, 'wrong');
  const tok = login(emu);
  assert.equal(admin(emu, tok, 'admin_state').ok, true);
  assert.equal(admin(emu, tok + 'x', 'admin_state').error, 'auth');
  // подбор пароля с одного устройства
  const dev = emu.post({ a: 'me' }).dev;
  let last;
  for (let i = 0; i < 8; i++) last = emu.post({ a: 'login', password: 'nope' + i, dev });
  assert.equal(last.error, 'rate_login');
  assert.equal(emu.post({ a: 'login', password: PASSWORD, dev }).error, 'rate_login');
  // выход на всех устройствах
  assert.equal(admin(emu, tok, 'logout_all').ok, true);
  assert.equal(admin(emu, tok, 'admin_state').error, 'auth');
  // смена пароля через свойство ADMIN_PASSWORD: старый пароль больше не подходит
  emu.clearCache();
  const t2 = login(emu);
  emu.setProps({ ADMIN_PASSWORD: 'new-password-2' });
  emu.run('setup');
  assert.equal(admin(emu, t2, 'admin_state').error, 'auth');
  assert.equal(emu.post({ a: 'login', password: PASSWORD }).error, 'wrong');
  assert.equal(emu.post({ a: 'login', password: 'new-password-2' }).ok, true);
  assert.equal(emu.props().ADMIN_PASSWORD, undefined);
  // в журнале нет пароля
  const log = JSON.stringify(emu.sheet(emu.ssId, 'AuditLog'));
  assert.ok(!log.includes('new-password-2') && !log.includes(PASSWORD));
});

test('QR и билет: неверный и старый ключ, привязка к устройству, без билета голосовать нельзя', () => {
  const emu = fresh();
  const adm = login(emu);
  const p = phone(emu);
  assert.equal(emu.post({ a: 'scan', dev: p.dev, key: 'aaaaaaaaaa' }).error, 'expired');
  assert.equal(emu.post({ a: 'scan', dev: p.dev, key: '../../x' }).error, 'expired');
  assert.equal(vote(emu, p, { name: 'Айдын Касымов', role: 'student', group: '10А', teamId: 'kz' }).error, 'expired');
  const key = admin(emu, adm, 'screen').qr.key;
  // через 2 периода ключ устаревает
  emu.shift(130 * 1000);
  assert.equal(emu.post({ a: 'scan', dev: p.dev, key }).error, 'expired');
  // билет чужого устройства не подходит
  const q = phone(emu, adm);
  const r = emu.post({ a: 'vote', dev: p.dev, tk: q.tk, rid: 'x'.repeat(20), name: 'Айдын Касымов', role: 'student', group: '10А', teamId: 'kz' });
  assert.equal(r.error, 'expired');
  // билет истекает через 30 минут
  scan(emu, adm, p);
  emu.shift(31 * 60 * 1000);
  assert.equal(vote(emu, p, { name: 'Айдын Касымов', role: 'student', group: '10А', teamId: 'kz' }).error, 'expired');
  // поддельный билет
  scan(emu, adm, p);
  const forged = p.tk.split('.')[0] + '.' + 'A'.repeat(43);
  assert.equal(emu.post({ a: 'vote', dev: p.dev, tk: forged, rid: 'y'.repeat(20), name: 'Айдын Касымов', role: 'student', group: '10А', teamId: 'kz' }).error, 'expired');
});

test('голос: анкета, повтор того же запроса, второй голос, тёзка с другого телефона', () => {
  const emu = fresh();
  const adm = login(emu);
  const p = phone(emu, adm);
  // проверки анкеты
  assert.equal(vote(emu, p, { name: 'Айдын', role: 'student', group: '10А', teamId: 'kz' }).error, 'name_full');
  assert.equal(vote(emu, p, { name: 'Ххх Ааа', role: 'student', group: '10А', teamId: 'kz' }).error, 'name_bad');
  assert.equal(vote(emu, p, { name: 'Admin Test', role: 'student', group: '10А', teamId: 'kz' }).error, 'name_bad');
  assert.equal(vote(emu, p, { name: '<script>alert(1)</script>', role: 'student', group: '10А', teamId: 'kz' }).error, 'name_invalid');
  assert.equal(vote(emu, p, { name: '=HYPERLINK("x") Аа', role: 'student', group: '10А', teamId: 'kz' }).error, 'name_invalid');
  assert.equal(vote(emu, p, { name: 'Айдын Касымов', role: 'student', group: '13Я', teamId: 'kz' }).error, 'bad_group');
  assert.equal(vote(emu, p, { name: 'Айдын Касымов', role: 'boss', group: '10А', teamId: 'kz' }).error, 'bad_request');
  assert.equal(vote(emu, p, { name: 'Айдын Касымов', role: 'student', group: '10А', teamId: 'zz' }).error, 'team_gone');
  assert.equal(emu.post({ a: 'vote', dev: p.dev, tk: p.tk, rid: 'short', teamId: 'kz' }).error, 'bad_request');
  assert.equal(emu.post({ a: 'vote', tk: p.tk, rid: 'z'.repeat(20), teamId: 'kz' }).error, 'device');
  // голос
  const body = { a: 'vote', dev: p.dev, tk: p.tk, rid: 'req_aaaaaaaaaaaaaaaa', name: '  айдын   КАСЫМОВ ', role: 'student', group: '10А', teamId: 'kz' };
  const r1 = emu.post(body);
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.equal(r1.person.name, 'Айдын Касымов');
  assert.equal(r1.vote.teamId, 'kz');
  // тот же запрос ещё раз (двойной клик / потерянный ответ) — тот же голос, нового нет
  const r2 = emu.post(body);
  assert.equal(r2.ok, true);
  assert.equal(r2.vote.id, r1.vote.id);
  emu.clearCache(); // даже если кэш пропал — сервер найдёт request_id в листе Votes
  const r3 = emu.post(body);
  assert.equal(r3.ok, true);
  assert.equal(r3.vote.id, r1.vote.id);
  assert.equal(rows(emu, 'Votes').length, 1);
  // новый запрос с того же телефона в том же раунде
  scan(emu, adm, p);
  const r4 = vote(emu, p, { teamId: 'se' });
  assert.equal(r4.error, 'already');
  assert.equal(r4.vote.id, r1.vote.id);
  // тот же человек с другого телефона (инкогнито) — тем же именем нельзя
  const q = phone(emu, adm);
  assert.equal(vote(emu, q, { name: 'Касымов Айдын', role: 'student', group: '11Б', teamId: 'se' }).error, 'name_taken');
  assert.equal(vote(emu, q, { name: 'КАСЫМОВ айдын', role: 'teacher', teamId: 'se' }).error, 'name_taken');
  assert.equal(vote(emu, q, { name: 'Aйдын Касымов', role: 'teacher', teamId: 'se' }).error, 'name_invalid'); // латинская A внутри русского слова
  // учитель — без класса
  const t = vote(emu, q, { name: 'Мария Петровна', role: 'teacher', group: '', teamId: 'se' });
  assert.equal(t.ok, true);
  assert.equal(t.person.group, '');
  // чужой request_id с другого устройства не выдаёт чужой голос
  const z = phone(emu, adm);
  assert.equal(emu.post(Object.assign({}, body, { dev: z.dev, tk: z.tk })).error, 'bad_request');
  // в таблице: хеш устройства, а не токен; request_id есть; номера по порядку
  const P = rows(emu, 'Participants');
  const V = rows(emu, 'Votes');
  assert.equal(V.length, 2);
  assert.deepEqual(V.map((v) => v[4]), [1, 2]);
  assert.equal(V[0][7], 'req_aaaaaaaaaaaaaaaa');
  assert.ok(P.every((x) => /^h_[A-Za-z0-9_-]{27}$/.test(x[6])));
  assert.ok(!JSON.stringify(P).includes(p.dev.split('.')[0]));
  assert.ok(V.every((v) => Object.prototype.toString.call(v[6]) === '[object Date]'));
  // «me» после голоса: свои голоса видны
  const me = emu.post({ a: 'me', dev: p.dev, tk: p.tk });
  assert.equal(me.person.name, 'Айдын Касымов');
  assert.equal(me.vote.teamId, 'kz');
  assert.equal(me.voters, 2);
});

test('правила: закрыто, таймер, одна страна один раз, лимит голосов на страну', () => {
  const emu = fresh();
  const adm = login(emu);
  const p = phone(emu, adm);
  assert.equal(admin(emu, adm, 'settings', { open: false }).ok, true);
  assert.equal(vote(emu, p, { name: 'Айдын Касымов', role: 'student', group: '10А', teamId: 'kz' }).error, 'closed');
  assert.equal(emu.post({ a: 'me', dev: p.dev, tk: p.tk }).open, false);
  // таймер 60 с
  assert.equal(admin(emu, adm, 'settings', { timer: 60 }).ok, true);
  const me1 = emu.post({ a: 'me', dev: p.dev, tk: p.tk });
  assert.equal(me1.open, true);
  assert.ok(me1.deadline > Date.now());
  emu.shift(61 * 1000);
  scan(emu, adm, p);
  assert.equal(emu.post({ a: 'me', dev: p.dev, tk: p.tk }).open, false);
  assert.equal(vote(emu, p, { name: 'Айдын Касымов', role: 'student', group: '10А', teamId: 'kz' }).error, 'closed');
  // админка записывает закрытие в журнал
  const st = admin(emu, adm, 'admin_state');
  assert.equal(st.settings.openFlag, false);
  assert.ok(rows(emu, 'AuditLog').some((r) => r[2] === 'timer-closed'));
  // лимит на страну = 1
  admin(emu, adm, 'settings', { open: true, maxPerTeam: 1 });
  assert.equal(vote(emu, p, { name: 'Айдын Касымов', role: 'student', group: '10А', teamId: 'kz' }).ok, true);
  const q = phone(emu, adm);
  assert.equal(emu.post({ a: 'me', dev: q.dev }).teams.find((t) => t.id === 'kz').full, true);
  assert.equal(vote(emu, q, { name: 'Ерлан Нуров', role: 'student', group: '9Б', teamId: 'kz' }).error, 'team_full');
  // одна страна — один раз за мероприятие (раунд 2)
  admin(emu, adm, 'settings', { maxPerTeam: 0 });
  assert.equal(admin(emu, adm, 'round', { action: 'next' }).round, 2);
  scan(emu, adm, p);
  assert.equal(vote(emu, p, { teamId: 'kz' }).error, 'team_used');
  assert.equal(vote(emu, p, { teamId: 'se' }).ok, true);
});

test('раунды: новый QR, старый билет, повторный голос без анкеты, пустой раунд не создаётся', () => {
  const emu = fresh();
  const adm = login(emu);
  assert.equal(admin(emu, adm, 'round', { action: 'next' }).error, 'round_empty');
  const p = phone(emu, adm);
  assert.equal(vote(emu, p, { name: 'Айдын Касымов', role: 'student', group: '10А', teamId: 'kz' }).ok, true);
  const key1 = admin(emu, adm, 'screen').qr.key;
  assert.equal(admin(emu, adm, 'round', { action: 'next' }).round, 2);
  assert.notEqual(admin(emu, adm, 'screen').qr.key, key1);
  // билет первого раунда
  const me = emu.post({ a: 'me', dev: p.dev, tk: p.tk });
  assert.equal(me.ticketOld, true);
  assert.equal(me.vote, null);
  assert.equal(me.votes.length, 1);
  assert.equal(vote(emu, p, { teamId: 'se' }).error, 'new_round');
  assert.equal(emu.post({ a: 'scan', dev: p.dev, key: key1 }).error, 'expired');
  scan(emu, adm, p);
  const r = vote(emu, p, { teamId: 'se' });
  assert.equal(r.ok, true);
  assert.equal(r.votes.length, 2);
  assert.equal(admin(emu, adm, 'round', { action: 'prev' }).error, 'round_has_votes');
  assert.equal(admin(emu, adm, 'round', { action: 'next' }).round, 3);
  assert.equal(admin(emu, adm, 'round', { action: 'prev' }).round, 2);
  const st = admin(emu, adm, 'admin_state');
  assert.deepEqual(st.rounds.map((x) => [x.no, x.total]), [[1, 1], [2, 1]]);
  assert.equal(st.totals.total, 2);
});

test('экран и телефоны не видят выбор до итогов; имена учеников на экране без фамилии', () => {
  const emu = fresh();
  const adm = login(emu);
  const names = [['Айдын Касымов', '10А', 'kz'], ['Мадина Ахметова', '11Б', 'se'], ['Ерлан Нуров', '9В', 'kz']];
  const phones = names.map(([name, group, teamId]) => {
    const p = phone(emu, adm);
    assert.equal(vote(emu, p, { name, role: 'student', group, teamId }).ok, true);
    return p;
  });
  const scr = admin(emu, adm, 'screen');
  const s = JSON.stringify(scr);
  for (const [name] of names) assert.ok(!s.includes(name.split(' ')[1]), 'фамилия не должна попадать на экран: ' + name);
  assert.deepEqual(scr.voters.map((v) => v.name), ['Айдын', 'Мадина', 'Ерлан']);
  assert.deepEqual(scr.voters.map((v) => v.group), ['10А', '11Б', '9В']);
  assert.ok(scr.voters.every((v) => !('teamId' in v) && !('team' in v)));
  assert.ok(!/"count"|"counts"|standings/.test(s));
  // телефон не видит чужих голосов и итогов
  const me = emu.post({ a: 'me', dev: phones[1].dev });
  const ms = JSON.stringify(me);
  assert.ok(!ms.includes('Айдын') && !ms.includes('Касымов'));
  assert.equal(me.standings, null);
  assert.equal(me.winners, null);
  assert.ok(me.teams.every((t) => !('count' in t)));
  // настройка «полное имя»
  admin(emu, adm, 'settings', { screenNames: 'full' });
  assert.equal(admin(emu, adm, 'screen').voters[0].name, 'Айдын Касымов');
  admin(emu, adm, 'settings', { screenNames: 'initial' });
  assert.equal(admin(emu, adm, 'screen').voters[0].name, 'Айдын К.');
  admin(emu, adm, 'settings', { screenNames: 'none' });
  assert.ok(!JSON.stringify(admin(emu, adm, 'screen').voters).includes('Айдын'));
});

test('церемония: с последнего места, ничья за первое, нераскрытые места скрыты, автопоказ по времени', () => {
  const emu = fresh();
  const adm = login(emu);
  // kz 2, se 2 (ничья за 1-е), it 1, остальные 0
  const plan = [['Айдын Касымов', 'kz'], ['Мадина Ахметова', 'kz'], ['Ерлан Нуров', 'se'], ['Дана Серикова', 'se'], ['Алия Бекова', 'it']];
  for (const [name, teamId] of plan) assert.equal(vote(emu, phone(emu, adm), { name, role: 'student', group: '10А', teamId }).ok, true);
  assert.equal(admin(emu, adm, 'results', { action: 'next' }).error, 'not_started');
  const st = admin(emu, adm, 'results', { action: 'start' });
  assert.equal(st.ok, true);
  let v = admin(emu, adm, 'screen').results;
  assert.equal(v.active, true);
  assert.equal(v.reveal, 0);
  assert.deepEqual(v.revealed, []);
  assert.equal(v.n, 9); // 8 стран по одному + победители вместе
  // телефоны во время церемонии итогов не видят
  const p = phone(emu);
  assert.equal(emu.post({ a: 'me', dev: p.dev }).standings, null);
  // шаг за шагом
  admin(emu, adm, 'results', { action: 'next' });
  v = admin(emu, adm, 'screen').results;
  assert.equal(v.revealed.length, 1);
  assert.equal(v.revealed[0].count, 0);
  assert.ok(!JSON.stringify(v).includes('"kz"') && !JSON.stringify(v).includes('"se"'), 'лидеры не видны раньше времени');
  for (let i = 0; i < 7; i++) admin(emu, adm, 'results', { action: 'next' });
  v = admin(emu, adm, 'screen').results;
  assert.equal(v.reveal, 8);
  assert.equal(v.revealed.find((e) => e.id === 'it').rank, 3);
  assert.equal(v.final, false);
  admin(emu, adm, 'results', { action: 'next' });
  v = admin(emu, adm, 'screen').results;
  assert.equal(v.final, true);
  assert.deepEqual(v.winners.slice().sort(), ['kz', 'se']);
  assert.ok(v.revealed.filter((e) => e.rank === 1).length === 2);
  const me = emu.post({ a: 'me', dev: p.dev });
  assert.deepEqual(me.winners.slice().sort(), ['kz', 'se']);
  assert.equal(me.standings.length, 10);
  // назад и автопоказ по времени (без таймеров на сервере)
  admin(emu, adm, 'results', { action: 'prev' });
  admin(emu, adm, 'results', { action: 'prev' });
  assert.equal(admin(emu, adm, 'screen').results.reveal, 7);
  admin(emu, adm, 'results', { action: 'auto' });
  assert.equal(admin(emu, adm, 'screen').settings.auto, true);
  emu.shift(8600);
  assert.equal(admin(emu, adm, 'screen').results.reveal, 7, 'после 3-го места пауза длиннее (12,5 с)');
  emu.shift(4000);
  assert.equal(admin(emu, adm, 'screen').results.reveal, 8);
  emu.shift(12600);
  const fin = admin(emu, adm, 'screen');
  assert.equal(fin.results.reveal, 9);
  assert.equal(fin.results.final, true);
  assert.equal(fin.settings.auto, false);
  // админка фиксирует автопоказ в таблице и журнале
  const a = admin(emu, adm, 'admin_state');
  assert.equal(a.results.reveal, 9);
  assert.ok(rows(emu, 'AuditLog').some((r) => r[2] === 'results:auto-step'));
  // во время церемонии менять голоса и страны нельзя
  assert.equal(admin(emu, adm, 'teams', { action: 'order', ids: a.teams.map((t) => t.id) }).error, 'results_active');
  assert.equal(admin(emu, adm, 'remove', { id: a.people[0].votes[0].id }).error, 'results_active');
  assert.equal(admin(emu, adm, 'settings', { open: true }).error, 'results_active');
  assert.equal(admin(emu, adm, 'results', { action: 'stop' }).ok, true);
  assert.equal(admin(emu, adm, 'screen').results.active, false);
});

test('админка: ручной голос, исправление, перенос, удаление, участники, страны, классы', () => {
  const emu = fresh();
  const adm = login(emu);
  const p = phone(emu, adm);
  vote(emu, p, { name: 'Айдын Касымов', role: 'student', group: '10А', teamId: 'kz' });
  // ручной голос новому человеку и тёзке
  const add = admin(emu, adm, 'add', { name: 'Сауле Омарова', role: 'teacher', teamId: 'se' });
  assert.equal(add.ok, true);
  assert.equal(admin(emu, adm, 'add', { name: 'Сауле Омарова', role: 'teacher', teamId: 'it' }).error, 'already');
  let st = admin(emu, adm, 'admin_state');
  assert.equal(st.people.length, 2);
  assert.equal(st.people.find((x) => x.name === 'Сауле Омарова').via, 'admin');
  // перенос голоса (одна страна — один раз)
  const vid = st.people.find((x) => x.name === 'Айдын Касымов').votes[0].id;
  assert.equal(admin(emu, adm, 'move', { id: vid, teamId: 'it' }).ok, true);
  assert.equal(rows(emu, 'Votes').find((r) => r[0] === vid)[3], 'it');
  // похожие имена
  admin(emu, adm, 'add', { name: 'Айдин Касымов', role: 'student', group: '11Б', teamId: 'kz' });
  st = admin(emu, adm, 'admin_state');
  const a = st.people.find((x) => x.name === 'Айдын Касымов');
  assert.equal(a.dup[0].kind, 'similar');
  // исправить имя
  const b = st.people.find((x) => x.name === 'Айдин Касымов');
  assert.equal(admin(emu, adm, 'person', { action: 'update', id: b.id, name: 'Айдын Касымов', role: 'student', group: '10А' }).error, 'name_taken');
  assert.equal(admin(emu, adm, 'person', { action: 'update', id: b.id, name: 'Айгерим Касымова', role: 'student', group: '11Б' }).ok, true);
  assert.equal(rows(emu, 'Participants').find((r) => r[0] === b.id)[1], 'Айгерим Касымова');
  // удалить голос → человек без голосов удаляется
  assert.equal(admin(emu, adm, 'remove', { id: b.votes[0].id }).ok, true);
  assert.equal(rows(emu, 'Participants').some((r) => r[0] === b.id), false);
  // удалить участника со всеми голосами
  const c = st.people.find((x) => x.name === 'Сауле Омарова');
  assert.equal(admin(emu, adm, 'person', { action: 'delete', id: c.id }).ok, true);
  assert.equal(rows(emu, 'Votes').length, 1);
  // страны
  assert.equal(admin(emu, adm, 'teams', { action: 'add', flag: 'jp', name: { ru: 'Япония', kk: 'Жапония', en: 'Japan' } }).ok, true);
  assert.equal(admin(emu, adm, 'teams', { action: 'add', flag: 'jp', name: { ru: 'Япония' } }).error, 'exists');
  assert.equal(admin(emu, adm, 'teams', { action: 'add', flag: 'xx', name: { ru: 'Икс' } }).error, 'bad_flag');
  assert.equal(admin(emu, adm, 'teams', { action: 'add', flag: 'cn', name: { ru: '=IMPORTXML("http://x")' } }).error, 'bad_name');
  assert.equal(admin(emu, adm, 'teams', { action: 'update', id: 'jp', name: { ru: 'Страна восходящего солнца', kk: 'Жапония', en: 'Japan' }, color: '#123456' }).ok, true);
  assert.equal(admin(emu, adm, 'teams', { action: 'delete', id: 'it' }).error, 'has_votes');
  assert.equal(admin(emu, adm, 'teams', { action: 'delete', id: 'jp' }).ok, true);
  st = admin(emu, adm, 'admin_state');
  const ids = st.teams.map((t) => t.id).reverse();
  assert.equal(admin(emu, adm, 'teams', { action: 'order', ids }).ok, true);
  assert.deepEqual(admin(emu, adm, 'screen').teams.map((t) => t.id), ids);
  assert.deepEqual(rows(emu, 'Teams').map((r) => r[0]).slice(0, 10).length, 10);
  // классы и проверка анкеты по новым классам
  assert.equal(admin(emu, adm, 'settings', { classes: { grades: [7, 8], letters: ['A', 'Б'] } }).ok, true);
  assert.deepEqual(emu.post({ a: 'me' }).config.grades, [7, 8]);
  assert.equal(admin(emu, adm, 'settings', { classes: { grades: [] } }).error, 'bad_classes');
  // журнал
  const log = admin(emu, adm, 'admin_state').log.map((e) => e.type);
  for (const k of ['vote:add', 'vote:move', 'vote:remove', 'person:update', 'person:delete', 'team:add', 'team:update', 'team:delete', 'team:order', 'settings']) assert.ok(log.includes(k), k);
  // никаких формул в таблице
  for (const n of Object.keys(SCHEMA)) assert.ok(!JSON.stringify(emu.sheet(emu.ssId, n)).includes('#FORMULA'), n);
});

test('сброс: архив, очистка голосов, настройки и страны остаются, старые билеты недействительны', () => {
  const emu = fresh();
  const adm = login(emu);
  admin(emu, adm, 'settings', { uniqueTeam: false, screenNames: 'first' });
  const p = phone(emu, adm);
  vote(emu, p, { name: 'Айдын Касымов', role: 'student', group: '10А', teamId: 'kz' });
  admin(emu, adm, 'round', { action: 'next' });
  assert.equal(admin(emu, adm, 'reset', { confirm: 'да' }).error, 'confirm');
  assert.equal(admin(emu, adm, 'reset', { confirm: 'СБРОС' }).ok, true);
  assert.equal(rows(emu, 'Votes').length, 0);
  assert.equal(rows(emu, 'Participants').length, 0);
  assert.equal(rows(emu, 'Teams').length, 10);
  const names = emu.sheetNames(emu.ssId);
  assert.ok(names.some((n) => /^Архив .* · Голоса$/.test(n)));
  assert.ok(names.some((n) => /^Архив .* · Участники$/.test(n)));
  const arch = emu.sheet(emu.ssId, names.find((n) => /Голоса$/.test(n)));
  assert.equal(arch.length, 2);
  const st = admin(emu, adm, 'admin_state');
  assert.equal(st.settings.round, 1);
  assert.equal(st.settings.uniqueTeam, false);
  assert.equal(st.settings.screenNames, 'first');
  assert.equal(st.totals.total, 0);
  // старое устройство больше не считается проголосовавшим, старый билет недействителен
  const me = emu.post({ a: 'me', dev: p.dev, tk: p.tk });
  assert.equal(me.person, null);
  assert.equal(me.ticket, false);
  scan(emu, adm, p);
  assert.equal(vote(emu, p, { name: 'Айдын Касымов', role: 'student', group: '10А', teamId: 'kz' }).ok, true);
  assert.ok(rows(emu, 'AuditLog').some((r) => r[2] === 'reset'));
});

test('выгрузка совпадает с листом Votes', () => {
  const emu = fresh();
  const adm = login(emu);
  for (const [name, teamId] of [['Айдын Касымов', 'kz'], ['Мадина Ахметова', 'se']]) vote(emu, phone(emu, adm), { name, role: 'student', group: '10А', teamId });
  admin(emu, adm, 'add', { name: 'Сауле Омарова', role: 'teacher', teamId: 'it' });
  const ex = admin(emu, adm, 'export');
  assert.equal(ex.ok, true);
  const V = rows(emu, 'Votes');
  assert.equal(ex.votes.length, V.length);
  ex.votes.forEach((v, i) => {
    assert.deepEqual([v[0], v[1], v[2], v[3], v[4], v[5], v[6]], [V[i][0], V[i][1], V[i][2], V[i][3], V[i][4], V[i][5], V[i][6].getTime()]);
  });
  assert.equal(ex.people.length, rows(emu, 'Participants').length);
  assert.ok(ex.log.length > 0);
  assert.ok(!JSON.stringify(ex).includes('device') && !JSON.stringify(ex).match(/h_[A-Za-z0-9_-]{27}/), 'хеши устройств не выгружаются');
});

test('утечки: в ответах нет секретов, ID таблицы, хеша пароля и чужих данных', () => {
  const emu = fresh();
  const adm = login(emu);
  const p = phone(emu, adm);
  const out = [];
  out.push(vote(emu, p, { name: 'Айдын Касымов', role: 'student', group: '10А', teamId: 'kz' }));
  out.push(emu.post({ a: 'me', dev: p.dev }), emu.post({ a: 'scan', dev: p.dev, key: 'bbbbbbbbbb' }), emu.post({ a: 'ping' }), JSON.parse(emu.get({}).body));
  out.push(emu.post({ a: 'login', password: 'x' }), emu.post({ a: 'screen', adm: 'x.y' }), emu.post({ a: 'vote', dev: 'garbage', rid: 'a'.repeat(20), teamId: 'kz' }));
  out.push(admin(emu, adm, 'screen'));
  const props = emu.props();
  const all = JSON.stringify(out);
  for (const secret of [props.SECRET_KEY, props.ADMIN_PASSWORD_HASH, props.SESSION_EPOCH, emu.ssId, PASSWORD]) {
    assert.ok(!all.includes(secret), 'утечка: ' + secret.slice(0, 6) + '…');
  }
  // таблица не содержит пароль, токены и ключ подписи
  const sheets = JSON.stringify(Object.keys(SCHEMA).map((n) => emu.sheet(emu.ssId, n)));
  for (const secret of [props.SECRET_KEY, props.ADMIN_PASSWORD_HASH, PASSWORD, p.dev, p.tk, adm]) assert.ok(!sheets.includes(secret));
  // ID таблицы видит только администратор (ссылка на закрытую таблицу в админ-панели)
  assert.ok(JSON.stringify(admin(emu, adm, 'admin_state')).includes(emu.ssId));
});

test('квота свойств скрипта: не больше одного чтения за запрос; блокировку входа можно снять', () => {
  const emu = fresh();
  const adm = login(emu);
  const p = phone(emu, adm);
  const PS = emu.ctx.PropertiesService;
  const orig = PS.getScriptProperties;
  let reads = 0;
  PS.getScriptProperties = function () {
    const real = orig.call(PS);
    return Object.assign(Object.create(real), {
      getProperty(k) { reads++; return real.getProperty(k); },
      getProperties() { reads++; return real.getProperties(); },
      setProperty(k, v) { return real.setProperty(k, v); },
      deleteProperty(k) { return real.deleteProperty(k); },
    });
  };
  try {
    for (const body of [
      { a: 'screen', adm }, { a: 'admin_state', adm }, { a: 'me', dev: p.dev }, { a: 'ping' },
      { a: 'vote', dev: p.dev, tk: p.tk, rid: rid(), name: 'Айдын Касымов', role: 'student', group: '10А', teamId: 'kz' },
    ]) {
      reads = 0;
      const r = emu.post(body);
      assert.ok(r.ok, JSON.stringify(r));
      assert.equal(reads, 1, `${body.a}: чтений свойств ${reads}`);
    }
  } finally {
    PS.getScriptProperties = orig;
  }
  // 30 неверных паролей блокируют вход для всех; unlockAdminLogin() снимает общую блокировку
  for (let i = 0; i < 30; i++) emu.post({ a: 'login', password: 'wrong-' + i, dev: 'd' + i });
  assert.equal(emu.post({ a: 'login', password: PASSWORD }).error, 'rate_login');
  emu.run('unlockAdminLogin');
  assert.ok(emu.post({ a: 'login', password: PASSWORD }).ok);
});
