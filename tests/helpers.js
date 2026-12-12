'use strict';
const { create } = require('../tools/gas-emulator');

const PASSWORD = 'test-password-1';

// Новый «проект Apps Script» с таблицей, свойствами и выполненным setup()
function fresh(opts = {}) {
  const emu = create(opts);
  const ss = emu.newSpreadsheet('Голосование (тест)');
  emu.setProps({ SPREADSHEET_ID: ss.getId(), ADMIN_PASSWORD: opts.password || PASSWORD });
  if (opts.setup !== false) emu.run('setup');
  emu.ssId = ss.getId();
  // поддельные часы внутри «Apps Script»
  emu.offset = 0;
  emu.shift = (ms) => { emu.offset += ms; emu.setClockOffset(emu.offset); };
  return emu;
}

function login(emu, password = PASSWORD) {
  const r = emu.post({ a: 'login', password });
  if (!r.ok) throw new Error('login failed: ' + JSON.stringify(r));
  return r.token;
}

function admin(emu, adm, action, data) { return emu.post(Object.assign({ a: action, adm }, data || {})); }

// Телефон: устройство + билет из текущего QR-кода
function phone(emu, adm) {
  const me = emu.post({ a: 'me' });
  const p = { dev: me.dev, tk: null, last: me };
  if (adm) scan(emu, adm, p);
  return p;
}
function scan(emu, adm, p) {
  const scr = admin(emu, adm, 'screen');
  const r = emu.post({ a: 'scan', dev: p.dev, key: scr.qr.key });
  if (!r.ok) throw new Error('scan failed: ' + JSON.stringify(r));
  p.dev = r.dev;
  p.tk = r.ticket;
  return r;
}
let ridN = 0;
function rid() { return 'rid_' + Date.now().toString(36) + '_' + (++ridN).toString(36).padStart(6, '0'); }
function vote(emu, p, data) {
  const body = Object.assign({ a: 'vote', dev: p.dev, tk: p.tk, rid: rid() }, data);
  const r = emu.post(body);
  if (r.dev) p.dev = r.dev;
  r._rid = body.rid;
  return r;
}

function rows(emu, name) { const all = emu.sheet(emu.ssId, name); return all ? all.slice(1).filter((r) => r[0] !== '') : null; }

module.exports = { fresh, login, admin, phone, scan, vote, rid, rows, PASSWORD };
