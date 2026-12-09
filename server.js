'use strict';
const express = require('express');
const os = require('os');
const path = require('path');
const QRCode = require('qrcode');

const config = require('./config');
const db = require('./lib/db');
const sec = require('./lib/security');
const { validateName } = require('./lib/validate');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
// Публичный адрес сайта. На Render он берётся автоматически из RENDER_EXTERNAL_URL.
const PUBLIC_URL = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
const PUBLIC_DIR = path.join(__dirname, 'public');
const ROTATE = Math.max(20, Number(config.qrRotateSeconds) || 60);
const TICKET_MS = Math.max(5, Number(config.ticketMinutes) || 30) * 60 * 1000;

const LANGS = ['ru', 'kk', 'en'];
const TEAMS = config.teams;
const TEAM_BY_ID = new Map(TEAMS.map((t) => [t.id, t]));
const TEAM_INDEX = new Map(TEAMS.map((t, i) => [t.id, i]));
const SUBJECT_BY_ID = new Map(config.subjects.map((s) => [s.id, s]));
const GROUPS = config.grades.flatMap((g) => (config.letters.length ? config.letters.map((l) => `${g}${l}`) : [String(g)]));
const MAX_PER_TEAM = Number(config.maxPerTeam) || 0;

/*
 * Настройки хранятся в базе и переживают перезапуск:
 *   open    — принимаются ли голоса
 *   stage   — 'vote' (идёт голосование) или 'results' (церемония объявления)
 *   lang    — язык большого экрана: auto | ru | kk | en
 *   results — «снимок» итогов на момент начала церемонии
 *   reveal  — сколько шагов церемонии уже показано
 *   auto    — церемония идёт сама (без нажатий)
 *   deadline — время автоматического закрытия приёма голосов (таймер) или null
 */
const settings = db.getSettings({
  open: true,
  stage: 'vote',
  lang: LANGS.includes(config.screenLang) ? config.screenLang : 'auto',
  results: null,
  reveal: 0,
  auto: false,
  deadline: null,
});
function saveSettings(patch) {
  db.setSettings(patch);
  Object.assign(settings, patch);
}
const rl = new sec.RateLimiter();

// Защита от потери голосов на бесплатном хостинге (Render стирает диск при перезапуске):
// большой экран и админка держат у себя зашифрованную копию данных (прочитать её не могут),
// а если сервер поднялся с пустой базой — возвращают её обратно.
const BOOT = sec.randomId(6);
let canRestore = db.FRESH && db.totals().total === 0;

/* ───────────────────────── helpers ───────────────────────── */

function lanAddress() {
  const list = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal || a.address.startsWith('169.254.')) continue;
      list.push({ name, address: a.address });
    }
  }
  const priv = list.find((x) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(x.address));
  return (priv || list[0] || {}).address || null;
}

function isTrustedProxy(req) {
  try { return req.app.get('trust proxy fn')(req.socket.remoteAddress, 0); } catch (_) { return false; }
}

// Базовый адрес сайта, который попадёт в QR-код
function baseUrlFor(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  let host = (isTrustedProxy(req) && req.headers['x-forwarded-host']) || req.headers.host || `localhost:${PORT}`;
  host = String(host).split(',')[0].trim();
  if (!/^[a-z0-9.\-:[\]]{1,255}$/i.test(host)) host = `localhost:${PORT}`;
  const hostname = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (['localhost', '127.0.0.1', '::1', '0.0.0.0'].includes(hostname)) {
    const lan = lanAddress();
    if (lan) {
      const port = (host.match(/:(\d+)$/) || [])[1] || String(PORT);
      host = port === '80' ? lan : `${lan}:${port}`;
    }
  }
  return `${req.protocol}://${host}`;
}

const qrCache = new Map();
function qrFor(base) {
  const win = sec.currentWindow(ROTATE);
  const key = sec.qrKeyForWindow(win);
  const url = `${base}/j/${key}`;
  let q = qrCache.get(url);
  if (!q) {
    const qr = QRCode.create(url, { errorCorrectionLevel: 'H' });
    const size = qr.modules.size;
    let bits = '';
    for (let i = 0; i < size * size; i++) bits += qr.modules.data[i] ? '1' : '0';
    q = { url, short: url.replace(/^https?:\/\//, ''), size, bits, version: qr.version };
    if (qrCache.size > 50) qrCache.clear();
    qrCache.set(url, q);
  }
  return Object.assign({}, q, { nextAt: (win + 1) * ROTATE * 1000, period: ROTATE * 1000 });
}

function deviceHash(id) { return sec.sha256('dev:' + id); }

function getDevice(req) {
  const p = sec.verify(req.cookies.mt_did, 'did');
  return p && typeof p.id === 'string' ? p.id : null;
}
function ensureDevice(req, res) {
  let id = getDevice(req);
  if (!id) {
    id = sec.randomId(16);
    const tok = sec.sign({ t: 'did', id });
    sec.appendCookie(res, sec.cookieString('mt_did', tok, { maxAge: 400 * 86400, secure: req.secure }));
    req.cookies.mt_did = tok;
  }
  return id;
}
function hasTicket(req, did) {
  const p = sec.verify(req.cookies.mt_tk, 'tk');
  return !!(p && did && p.d === did);
}

const ADMIN_TAG = sec.sha256('adm:' + sec.ADMIN_PASSWORD).slice(0, 12);
function isAdmin(req) {
  const p = sec.verify(req.cookies.mt_adm, 'adm');
  return !!(p && p.v === ADMIN_TAG);
}

// То, что видит большой экран о голосующем: БЕЗ выбранной страны — интрига до конца
function voterPublic(p) {
  return { id: p.id, name: p.name, role: p.role, group: p.group, no: p.no, at: p.at };
}
// То, что видит сам голосующий на своём телефоне
function ownPublic(p) {
  return Object.assign(voterPublic(p), { teamId: p.teamId });
}
function receiptFor(p) { return sec.sign({ t: 'rcpt', p: p.id }); }

function findByReceipt(req) {
  const r = sec.verify(req.get('x-receipt'), 'rcpt');
  return r && typeof r.p === 'string' ? db.byId(r.p) : null;
}

function teamsPublic() {
  const counts = MAX_PER_TEAM > 0 ? db.counts() : {};
  return TEAMS.map((t) => ({
    id: t.id, name: t.name, flag: t.flag, color: t.color,
    full: MAX_PER_TEAM > 0 && (counts[t.id] || 0) >= MAX_PER_TEAM,
  }));
}

function publicConfig() {
  return {
    title: config.title, subtitle: config.subtitle, label: config.label, logo: config.logo,
    grades: config.grades, letters: config.letters,
    subjects: config.subjects.map((s) => ({ id: s.id, name: s.name })),
    requireFullName: !!config.requireFullName,
  };
}

function publicSettings() {
  const open = !!settings.open && settings.stage === 'vote';
  return { open, stage: settings.stage, lang: settings.lang, auto: !!settings.auto, deadline: open && settings.deadline ? settings.deadline : null, now: Date.now() };
}

/* Таймер: приём голосов закрывается сам в заданное время (переживает перезапуск сервера) */
let deadlineTimer = null;
function scheduleDeadline() {
  clearTimeout(deadlineTimer);
  deadlineTimer = null;
  if (!settings.deadline) return;
  if (!settings.open || settings.stage !== 'vote') { saveSettings({ deadline: null }); return; }
  deadlineTimer = setTimeout(() => {
    if (!settings.deadline || !settings.open) return;
    saveSettings({ open: false, deadline: null });
    db.log('admin', { action: 'timer-closed' });
    toScreens('settings', publicSettings());
    toAdmins();
  }, Math.max(0, settings.deadline - Date.now()));
}

function err(res, status, code) { return res.status(status).json({ error: code }); }

/* Проверка «запрос пришёл с нашей же страницы» для всех изменяющих запросов (защита от CSRF) */
function sameOrigin(req, res, next) {
  const ct = String(req.headers['content-type'] || '');
  if (!ct.startsWith('application/json')) return err(res, 415, 'bad_request');
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return err(res, 403, 'forbidden');
  const origin = req.headers.origin;
  if (origin) {
    let host = '';
    try { host = new URL(origin).host; } catch (_) { return err(res, 403, 'forbidden'); }
    const allowed = [req.headers.host, isTrustedProxy(req) && req.headers['x-forwarded-host']].filter(Boolean);
    if (!allowed.includes(host)) return err(res, 403, 'forbidden');
  }
  next();
}

function ip(req) { return req.ip || req.socket.remoteAddress || 'unknown'; }
function limit(name, max, windowMs, keyFn = ip) {
  return (req, res, next) => {
    if (!rl.take(`${name}:${keyFn(req)}`, max, windowMs)) return err(res, 429, 'rate');
    next();
  };
}
function requireAdmin(req, res, next) {
  if (!isAdmin(req)) return err(res, 401, 'auth');
  next();
}

/* ───────────────────── итоги и церемония ───────────────────── */

// Снимок итогов: места (с учётом ничьих) и порядок объявления — с последнего места к первому.
// Все команды, разделившие первое место, объявляются вместе последним шагом.
function computeResults() {
  const counts = db.counts();
  const table = TEAMS.map((t) => ({ id: t.id, count: counts[t.id] || 0 }));
  table.sort((a, b) => b.count - a.count || TEAM_INDEX.get(a.id) - TEAM_INDEX.get(b.id));
  let rank = 0;
  let prev = null;
  table.forEach((e, i) => {
    if (e.count !== prev) { rank = i + 1; prev = e.count; }
    e.rank = rank;
    e.pos = i;
  });
  const winners = table.filter((e) => e.rank === 1).map((e) => e.id);
  const steps = table.filter((e) => e.rank !== 1).reverse().map((e) => [e.id]);
  steps.push(winners);
  const total = table.reduce((s, e) => s + e.count, 0);
  return { at: Date.now(), total, table, steps };
}

// Что видит большой экран: только уже объявленные места
function resultsView() {
  const r = settings.results;
  if (settings.stage !== 'results' || !r) return { active: false };
  const n = r.steps.length;
  const k = Math.max(0, Math.min(settings.reveal, n));
  const stepOf = new Map();
  r.steps.forEach((s, i) => s.forEach((id) => stepOf.set(id, i)));
  const revealed = r.table.filter((e) => stepOf.get(e.id) < k).map((e) => Object.assign({ step: stepOf.get(e.id) }, e));
  return {
    active: true, at: r.at, n, reveal: k, total: r.total, places: r.table.length, revealed,
    final: k === n, winners: k === n ? r.steps[n - 1] : null, auto: !!settings.auto,
  };
}

let autoTimer = null;
function scheduleAuto() {
  clearTimeout(autoTimer);
  autoTimer = null;
  if (!settings.auto || settings.stage !== 'results' || !settings.results) return;
  const n = settings.results.steps.length;
  const k = settings.reveal;
  if (k >= n) { saveSettings({ auto: false }); pushResults(); return; }
  // пауза = время анимации предыдущего шага на экране + немного тишины
  const prevBig = k > 0 && n - (k - 1) <= 3; // 3-е и 2-е места показываются дольше (барабанная дробь)
  const delay = k === 0 ? 3500 : prevBig ? 12500 : 8500;
  autoTimer = setTimeout(() => {
    if (!settings.auto) return;
    saveSettings({ reveal: Math.min(n, settings.reveal + 1) });
    db.log('admin', { action: 'results:auto-step', reveal: settings.reveal });
    pushResults();
    scheduleAuto();
  }, delay);
  autoTimer.unref();
}

function pushResults() {
  toScreens('results', resultsView());
  toScreens('settings', publicSettings());
  toAdmins();
}

/* ───────────────────── live-обновления (SSE) ───────────────────── */

const clients = new Set();
function send(client, event, data) {
  try { client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch (_) { /* закрыт */ }
}
function toScreens(event, data) {
  for (const c of clients) if (c.kind === 'screen') send(c, event, data);
}
// админкам — только сигнал «что-то изменилось», данные они забирают сами (не чаще 3 раз в секунду)
let adminPending = null;
function toAdmins() {
  if (adminPending) return;
  adminPending = setTimeout(() => {
    adminPending = null;
    for (const c of clients) if (c.kind === 'admin') send(c, 'changed', { at: Date.now() });
  }, 300);
}
setInterval(() => { for (const c of clients) { try { c.res.write(': ping\n\n'); } catch (_) { /* */ } } }, 20000).unref();

function scheduleRotation() {
  const next = (sec.currentWindow(ROTATE) + 1) * ROTATE * 1000;
  setTimeout(() => {
    for (const c of clients) if (c.kind === 'screen') send(c, 'qr', qrFor(c.base));
    scheduleRotation();
  }, Math.max(100, next - Date.now() + 30)).unref();
}
scheduleRotation();

/* ───────────────────────── app ───────────────────────── */

const app = express();
app.disable('x-powered-by');
const tp = process.env.TRUST_PROXY;
app.set('trust proxy', tp ? (/^\d+$/.test(tp) ? Number(tp) : tp === 'true' ? true : tp) : 'loopback');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  req.cookies = sec.parseCookies(req.headers.cookie);
  next();
});

const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "font-src 'self'",
  "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'",
].join('; ');
function sendPage(res, file) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(PUBLIC_DIR, file));
}

app.use('/assets', express.static(path.join(PUBLIC_DIR, 'assets'), { maxAge: '1h', index: false, dotfiles: 'ignore' }));
// Проверка, что сервер жив (для хостинга и «будильника» большого экрана)
app.get('/healthz', (req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ ok: true }); });

app.get('/favicon.ico', (req, res) => res.redirect(301, '/assets/img/favicon.svg'));

const jsonSmall = express.json({ limit: '4kb', strict: true });
// восстановление копии принимает большое тело — у него свой разборщик (только после входа админа)
app.use('/api', (req, res, next) => (req.path === '/admin/restore' ? next() : jsonSmall(req, res, next)));
app.use('/api', (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
// Лимиты по IP щедрые: в школьной Wi-Fi все телефоны часто выходят с одного IP.
// Основная защита — лимиты на конкретное устройство (см. /api/register).
app.use('/api', limit('api', 3000, 60 * 1000));

/* Страницы */
app.get('/', (req, res) => (isAdmin(req) ? sendPage(res, 'screen.html') : res.redirect(302, '/login?next=/')));
app.get('/admin', (req, res) => (isAdmin(req) ? sendPage(res, 'admin.html') : res.redirect(302, '/login?next=/admin')));
app.get('/login', (req, res) => sendPage(res, 'login.html'));
app.get('/join', (req, res) => sendPage(res, 'join.html'));

/* Вход по QR: проверяем ключ и выдаём «билет» на заполнение формы */
app.get('/j/:key', limit('scan', 1500, 60 * 1000), (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const did = ensureDevice(req, res);
  const key = String(req.params.key || '').toLowerCase();
  if (sec.isValidQrKey(key, ROTATE)) {
    const tk = sec.sign({ t: 'tk', d: did, exp: Date.now() + TICKET_MS });
    sec.appendCookie(res, sec.cookieString('mt_tk', tk, { maxAge: TICKET_MS / 1000, secure: req.secure }));
    return res.redirect(302, '/join');
  }
  return res.redirect(302, '/join?e=expired');
});

/* Состояние для телефона */
app.get('/api/me', (req, res) => {
  const did = getDevice(req);
  let p = did ? db.byDevice(deviceHash(did)) : null;
  if (!p) {
    p = findByReceipt(req);
    if (p && did) db.linkDevice(deviceHash(did), p.id);
  }
  const rv = resultsView();
  res.json({
    registered: p ? ownPublic(p) : null,
    receipt: p ? receiptFor(p) : null,
    ticket: hasTicket(req, did),
    open: publicSettings().open,
    deadline: publicSettings().deadline,
    now: Date.now(),
    stage: settings.stage,
    winners: rv.active && rv.final ? rv.winners : null,
    // полная таблица — только после объявления победителя
    standings: rv.active && rv.final ? settings.results.table.map((e) => ({ id: e.id, count: e.count, rank: e.rank })) : null,
    // сколько человек уже проголосовало (это число и так видно на большом экране)
    voters: settings.stage === 'vote' ? db.totals().total : null,
    teams: teamsPublic(),
    config: publicConfig(),
  });
});

/* Общая проверка анкеты (для телефона и для ручного добавления админом) */
function checkForm(b) {
  b = b && typeof b === 'object' ? b : {};
  const v = validateName(b.name, { requireFullName: config.requireFullName });
  if (!v.ok) return { error: v.error, status: 400 };
  const role = b.role;
  if (role !== 'student' && role !== 'teacher') return { error: 'bad_request', status: 400 };
  const group = String(b.group || '');
  if (role === 'student' && !GROUPS.includes(group)) return { error: 'bad_request', status: 400 };
  if (role === 'teacher' && !SUBJECT_BY_ID.has(group)) return { error: 'bad_request', status: 400 };
  const team = TEAM_BY_ID.get(String(b.teamId || ''));
  if (!team) return { error: 'bad_request', status: 400 };
  return { name: v.name, uniq: `${v.key}|${role}|${group}`, role, group, teamId: team.id };
}

function announce(p) {
  canRestore = false;
  toScreens('vote', { voter: voterPublic(p), totals: db.totals() });
  toAdmins();
}

app.post('/api/register', limit('reg', 1500, 60 * 1000), sameOrigin, (req, res) => {
  const did = getDevice(req);
  if (!did) return err(res, 400, 'cookies');
  if (!rl.take('regdev:' + did, 12, 60 * 1000)) return err(res, 429, 'rate');
  const dh = deviceHash(did);

  // Это устройство уже голосовало?
  const existing = db.byDevice(dh) || findByReceipt(req);
  if (existing) {
    return res.status(409).json({ error: 'already', participant: ownPublic(existing), receipt: receiptFor(existing) });
  }
  if (!hasTicket(req, did)) return err(res, 403, 'expired');
  if (!publicSettings().open) return err(res, 403, 'closed');

  const f = checkForm(req.body);
  if (f.error) return err(res, f.status, f.error);

  const r = db.register({
    id: sec.randomId(9), name: f.name, uniq: f.uniq, role: f.role, group: f.group, teamId: f.teamId, at: Date.now(), via: 'qr',
  }, dh, MAX_PER_TEAM);
  if (r.error === 'already') return res.status(409).json({ error: 'already', participant: ownPublic(r.participant), receipt: receiptFor(r.participant) });
  if (r.error) return err(res, 409, r.error);
  announce(r.participant);
  res.json({ ok: true, participant: ownPublic(r.participant), receipt: receiptFor(r.participant), voters: db.totals().total });
});

/* Вход администратора */
app.post('/api/login', limit('login', 10, 10 * 60 * 1000), sameOrigin, (req, res) => {
  const pw = req.body && typeof req.body.password === 'string' ? req.body.password : '';
  if (!pw || pw.length > 200 || !sec.safeEqual(pw, sec.ADMIN_PASSWORD)) {
    db.log('login-failed', null);
    return setTimeout(() => err(res, 401, 'wrong'), 600);
  }
  rl.clear('login:' + ip(req)); // успешный вход не расходует лимит попыток
  db.log('login', null);
  const tok = sec.sign({ t: 'adm', v: ADMIN_TAG, exp: Date.now() + 3 * 86400 * 1000 });
  sec.appendCookie(res, sec.cookieString('mt_adm', tok, { maxAge: 3 * 86400, secure: req.secure }));
  res.json({ ok: true });
});
app.post('/api/logout', sameOrigin, (req, res) => {
  sec.appendCookie(res, sec.cookieString('mt_adm', '', { maxAge: 0, secure: req.secure }));
  res.json({ ok: true });
});

/* Поток событий для большого экрана (?for=screen) и админки (?for=admin) */
app.get('/api/stream', requireAdmin, (req, res) => {
  if (clients.size >= 40) return err(res, 503, 'busy');
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 2000\n\n');
  const client = { res, kind: req.query.for === 'admin' ? 'admin' : 'screen', base: baseUrlFor(req) };
  clients.add(client);
  if (client.kind === 'screen') {
    send(client, 'init', {
      config: publicConfig(),
      teams: TEAMS.map((t) => ({ id: t.id, name: t.name, flag: t.flag, color: t.color })),
      settings: publicSettings(),
      totals: db.totals(),
      voters: db.recent(24).reverse().map(voterPublic),
      results: resultsView(),
      qr: qrFor(client.base),
      now: Date.now(),
    });
  } else {
    send(client, 'changed', { at: Date.now() });
  }
  req.on('close', () => clients.delete(client));
});

/* ── Копия данных для экрана/админки и восстановление ── */
let sealCache = { rev: -1, blob: '' };
app.get('/api/admin/snapshot', requireAdmin, (req, res) => {
  const rev = db.getRev();
  const out = { boot: BOOT, rev, total: db.totals().total, canRestore };
  if (req.query.boot === BOOT && String(req.query.rev) === String(rev)) return res.json(out);
  if (sealCache.rev !== rev) sealCache = { rev, blob: sec.seal(Object.assign({ v: 1, at: Date.now() }, db.exportData())) };
  out.blob = sealCache.blob;
  res.json(out);
});

app.post('/api/admin/restore', requireAdmin, sameOrigin, express.json({ limit: '16mb', strict: true }), (req, res) => {
  if (!canRestore || db.totals().total > 0) return err(res, 409, 'not_empty');
  const data = sec.unseal(String((req.body || {}).blob || ''));
  if (!data || data.v !== 1) return err(res, 400, 'bad_snapshot');
  let n;
  try { n = db.importData(data); } catch (e) { return err(res, 409, 'not_empty'); }
  canRestore = false;
  Object.assign(settings, db.getSettings(settings));
  console.log(`[restore] Восстановлено голосов: ${n} (копия от ${new Date(data.at).toISOString()})`);
  scheduleAuto();
  scheduleDeadline();
  // экраны и админки переподключатся и получат свежее состояние
  setTimeout(() => { for (const c of clients) { try { c.res.end(); } catch (_) { /* */ } } }, 50);
  res.json({ ok: true, n });
});

/* ── Админка ── */
function adminLog(action, info) { db.log('admin', Object.assign({ action }, info || {})); }

app.get('/api/admin/state', requireAdmin, (req, res) => {
  const counts = db.counts();
  res.json({
    settings: Object.assign(publicSettings(), { openFlag: !!settings.open }),
    results: settings.results ? { at: settings.results.at, total: settings.results.total, table: settings.results.table, n: settings.results.steps.length, reveal: settings.reveal } : null,
    teams: TEAMS.map((t) => ({ id: t.id, name: t.name, flag: t.flag, color: t.color, count: counts[t.id] || 0 })),
    totals: db.totals(),
    config: publicConfig(),
    participants: db.all().map((p) => Object.assign(ownPublic(p), { via: p.via })),
    log: db.recentLog(60),
    joinBase: baseUrlFor(req),
  });
});

app.post('/api/admin/settings', requireAdmin, sameOrigin, (req, res) => {
  const b = req.body || {};
  const patch = {};
  if (typeof b.open === 'boolean') {
    if (b.open && settings.stage !== 'vote') return err(res, 409, 'results_active');
    patch.open = b.open;
    if (settings.deadline) patch.deadline = null; // ручное переключение отменяет таймер
  }
  // таймер в секундах: 0 — отменить, 10…7200 — закрыть приём голосов через это время
  if (Number.isInteger(b.timer)) {
    if (b.timer === 0) patch.deadline = null;
    else if (b.timer >= 10 && b.timer <= 7200) {
      if (settings.stage !== 'vote') return err(res, 409, 'results_active');
      patch.open = true;
      patch.deadline = Date.now() + b.timer * 1000;
    } else return err(res, 400, 'bad_request');
  }
  if (b.lang === 'auto' || LANGS.includes(b.lang)) patch.lang = b.lang;
  if (!Object.keys(patch).length) return err(res, 400, 'bad_request');
  saveSettings(patch);
  scheduleDeadline();
  adminLog('settings', patch);
  toScreens('settings', publicSettings());
  toAdmins();
  res.json({ ok: true, settings: publicSettings() });
});

app.post('/api/admin/results', requireAdmin, sameOrigin, (req, res) => {
  const action = String((req.body || {}).action || '');
  const r = settings.results;
  const active = settings.stage === 'results' && r;
  switch (action) {
    case 'start': {
      const snap = computeResults();
      if (!snap.total) return err(res, 409, 'no_votes');
      saveSettings({ open: false, stage: 'results', results: snap, reveal: 0, auto: false, deadline: null });
      scheduleDeadline();
      break;
    }
    case 'next':
      if (!active) return err(res, 409, 'not_started');
      if (settings.reveal >= r.steps.length) return res.json({ ok: true, results: resultsView() });
      saveSettings({ reveal: settings.reveal + 1 });
      break;
    case 'prev':
      if (!active) return err(res, 409, 'not_started');
      saveSettings({ reveal: Math.max(0, settings.reveal - 1), auto: false });
      break;
    case 'all':
      if (!active) return err(res, 409, 'not_started');
      saveSettings({ reveal: r.steps.length, auto: false });
      break;
    case 'auto':
      if (!active) return err(res, 409, 'not_started');
      saveSettings({ auto: !settings.auto && settings.reveal < r.steps.length });
      break;
    case 'stop':
      saveSettings({ stage: 'vote', results: null, reveal: 0, auto: false });
      break;
    default:
      return err(res, 400, 'bad_request');
  }
  adminLog('results:' + action, { reveal: settings.reveal });
  scheduleAuto();
  pushResults();
  res.json({ ok: true, results: resultsView() });
});

app.post('/api/admin/add', requireAdmin, sameOrigin, (req, res) => {
  const f = checkForm(req.body);
  if (f.error) return err(res, f.status, f.error);
  const r = db.register({
    id: sec.randomId(9), name: f.name, uniq: f.uniq, role: f.role, group: f.group, teamId: f.teamId, at: Date.now(), via: 'admin',
  }, null, MAX_PER_TEAM);
  if (r.error) return err(res, 409, r.error);
  announce(r.participant);
  res.json({ ok: true, participant: ownPublic(r.participant) });
});

app.post('/api/admin/move', requireAdmin, sameOrigin, (req, res) => {
  const b = req.body || {};
  const team = TEAM_BY_ID.get(String(b.teamId || ''));
  if (!team) return err(res, 400, 'bad_request');
  const p = db.move(String(b.id || ''), team.id);
  if (!p) return err(res, 404, 'not_found');
  toAdmins();
  res.json({ ok: true });
});

app.post('/api/admin/remove', requireAdmin, sameOrigin, (req, res) => {
  const p = db.remove(String((req.body || {}).id || ''));
  if (!p) return err(res, 404, 'not_found');
  toScreens('unvote', { id: p.id, totals: db.totals() });
  toAdmins();
  res.json({ ok: true });
});

app.post('/api/admin/reset', requireAdmin, sameOrigin, (req, res) => {
  if ((req.body || {}).confirm !== 'СБРОС') return err(res, 400, 'confirm');
  db.reset();
  canRestore = false;
  saveSettings({ open: true, stage: 'vote', results: null, reveal: 0, auto: false, deadline: null });
  scheduleDeadline();
  scheduleAuto();
  toScreens('reset', { totals: db.totals() });
  toScreens('results', resultsView());
  toScreens('settings', publicSettings());
  toAdmins();
  res.json({ ok: true });
});

app.post('/api/admin/backup', requireAdmin, sameOrigin, (req, res) => {
  db.backup('manual');
  adminLog('backup');
  toAdmins();
  res.json({ ok: true });
});

app.get('/api/admin/export.csv', requireAdmin, (req, res) => {
  const esc = (v) => {
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // защита от формул в Excel
    return '"' + s.replace(/"/g, '""') + '"';
  };
  const rows = [['№', 'Имя', 'Роль', 'Класс / предмет', 'Голос за', 'Время', 'Способ']];
  for (const p of db.all()) {
    const team = TEAM_BY_ID.get(p.teamId);
    const group = p.role === 'teacher' ? (SUBJECT_BY_ID.get(p.group) || { name: { ru: p.group } }).name.ru : p.group;
    rows.push([
      p.no, p.name, p.role === 'teacher' ? 'Учитель' : 'Ученик', group, team ? team.name.ru : p.teamId,
      new Date(p.at).toLocaleString('ru-RU', { timeZone: process.env.TZ || 'Asia/Almaty' }), p.via === 'admin' ? 'Вручную' : 'QR',
    ]);
  }
  adminLog('export');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="votes.csv"');
  res.send('﻿' + rows.map((r) => r.map(esc).join(';')).join('\r\n'));
});

app.use('/api', (req, res) => err(res, 404, 'not_found'));
app.use((req, res) => res.status(404).type('text').send('Страница не найдена'));
// eslint-disable-next-line no-unused-vars
app.use((e, req, res, next) => {
  if (e && (e.type === 'entity.parse.failed' || e.type === 'entity.too.large')) return err(res, 400, 'bad_request');
  console.error(e);
  err(res, 500, 'server');
});

// после перезапуска сервера автоматическая церемония и таймер продолжаются с того же места
scheduleAuto();
scheduleDeadline();

const server = app.listen(PORT, HOST, () => {
  const lan = lanAddress();
  const t = db.totals();
  const line = '─'.repeat(58);
  console.log(`\n${line}`);
  console.log('  Голосование запущено');
  console.log(line);
  console.log(`  Большой экран:   http://localhost:${PORT}/`);
  console.log(`  Админ-панель:    http://localhost:${PORT}/admin`);
  if (PUBLIC_URL) console.log(`  Публичный адрес: ${PUBLIC_URL}`);
  else if (lan) console.log(`  Адрес в сети:    http://${lan}:${PORT}/  (для телефонов)`);
  console.log(`  Пароль админа:   ${process.env.ADMIN_PASSWORD ? '(из переменной ADMIN_PASSWORD)' : sec.ADMIN_PASSWORD}`);
  console.log(`  База данных:     ${db.DB_FILE}  (голосов: ${t.total})`);
  console.log(`${line}\n`);
});
server.keepAliveTimeout = 65 * 1000;

function shutdown() {
  for (const c of clients) { try { c.res.end(); } catch (_) { /* */ } }
  server.close();
  db.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
