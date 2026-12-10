'use strict';
const express = require('express');
const os = require('os');
const path = require('path');
const QRCode = require('qrcode');

const config = require('./config');
const db = require('./lib/db');
const sec = require('./lib/security');
const { validateName } = require('./lib/validate');
const countries = require('./lib/countries');
const xlsx = require('./lib/xlsx');
const logtext = require('./lib/logtext');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
// Публичный адрес сайта. На Render он берётся автоматически из RENDER_EXTERNAL_URL.
const PUBLIC_URL = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
const PUBLIC_DIR = path.join(__dirname, 'public');
const ROTATE = Math.max(20, Number(config.qrRotateSeconds) || 60);
const TICKET_MS = Math.max(5, Number(config.ticketMinutes) || 30) * 60 * 1000;
const TZ = process.env.TZ || 'Asia/Almaty';

const LANGS = ['ru', 'kk', 'en'];
const MIN_TEAMS = 2;
const MAX_TEAMS = 20;
// цвета подсветки для новых стран
const PALETTE = [
  '#22D3EE', '#FFD43B', '#2EE59D', '#7B72FF', '#FF8A3D', '#FF4D6A', '#C06BFF', '#4F9DFF', '#A8E63A', '#FF5CC8',
  '#5EEAD4', '#FDBA74', '#F472B6', '#93C5FD', '#FDE047', '#86EFAC', '#C4B5FD', '#FCA5A5', '#67E8F9', '#BEF264',
];

function sanitizeClasses(c) {
  if (!c || typeof c !== 'object') return null;
  const grades = Array.isArray(c.grades) ? [...new Set(c.grades.filter((g) => Number.isInteger(g) && g >= 1 && g <= 12))].sort((a, b) => a - b) : [];
  const letters = Array.isArray(c.letters)
    ? [...new Set(c.letters.map((l) => String(l).trim().toLocaleUpperCase('ru')).filter((l) => /^\p{L}$/u.test(l)))].slice(0, 12)
    : [];
  return grades.length ? { grades, letters } : null;
}

/*
 * Настройки хранятся в базе и переживают перезапуск:
 *   open       — принимаются ли голоса
 *   stage      — 'vote' (идёт голосование) или 'results' (церемония объявления)
 *   round      — номер текущего раунда (у каждого раунда свой QR-код, голоса всех раундов складываются)
 *   uniqueTeam — за одну страну человек может проголосовать только один раз за всё мероприятие
 *   maxPerTeam — максимум голосов за страну (0 — без ограничения)
 *   classes    — номера и буквы классов
 *   lang       — язык большого экрана: auto | ru | kk | en
 *   results    — «снимок» итогов на момент начала церемонии
 *   reveal     — сколько шагов церемонии уже показано
 *   auto       — церемония идёт сама (без нажатий)
 *   deadline   — время автоматического закрытия приёма голосов (таймер) или null
 */
const settings = db.getSettings({
  open: true,
  stage: 'vote',
  round: 1,
  uniqueTeam: config.uniqueTeam !== false,
  maxPerTeam: Number(config.maxPerTeam) || 0,
  classes: sanitizeClasses({ grades: config.grades, letters: config.letters }) || { grades: [9, 10, 11, 12], letters: [] },
  lang: LANGS.includes(config.screenLang) ? config.screenLang : 'auto',
  results: null,
  reveal: 0,
  auto: false,
  deadline: null,
});
function fixSettings() {
  if (!Number.isInteger(settings.round) || settings.round < 1) settings.round = 1;
  settings.classes = sanitizeClasses(settings.classes) || sanitizeClasses({ grades: config.grades, letters: config.letters });
  if (!db.rounds().some((r) => r.no === settings.round)) db.startRound(settings.round);
}
fixSettings();
function saveSettings(patch) {
  db.setSettings(patch);
  Object.assign(settings, patch);
}
const rl = new sec.RateLimiter();

/* Страны: хранятся в базе, при первом запуске берутся из config.js */
db.seedTeams(config.teams);
let TEAMS = [];
let TEAM_BY_ID = new Map();
let TEAM_INDEX = new Map();
function loadTeams() {
  TEAMS = db.teams();
  TEAM_BY_ID = new Map(TEAMS.map((t) => [t.id, t]));
  TEAM_INDEX = new Map(TEAMS.map((t, i) => [t.id, i]));
}
loadTeams();
function teamName(id) {
  const t = TEAM_BY_ID.get(id);
  return t ? t.name.ru : null;
}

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
  const key = sec.qrKeyForWindow(win, settings.round);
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
  return Object.assign({}, q, { round: settings.round, nextAt: (win + 1) * ROTATE * 1000, period: ROTATE * 1000 });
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
// Билет на голосование выдаётся при сканировании QR и действует только в своём раунде:
// 'ok' — можно голосовать, 'old' — билет от прошлого раунда, null — билета нет
function ticketState(req, did) {
  const p = sec.verify(req.cookies.mt_tk, 'tk');
  if (!p || !did || p.d !== did) return null;
  return p.r === settings.round ? 'ok' : 'old';
}

const ADMIN_TAG = sec.sha256('adm:' + sec.ADMIN_PASSWORD).slice(0, 12);
function isAdmin(req) {
  const p = sec.verify(req.cookies.mt_adm, 'adm');
  return !!(p && p.v === ADMIN_TAG);
}

// То, что видит большой экран о голосе: БЕЗ выбранной страны — интрига до конца
function voterPublic(v) {
  return { id: v.id, name: v.name, role: v.role, group: v.group, no: v.no, at: v.at, round: v.round };
}
function personPublic(p) { return { id: p.id, name: p.name, role: p.role, group: p.group }; }
function votePublic(v) { return { id: v.id, round: v.round, teamId: v.teamId, no: v.no, at: v.at }; }
function receiptFor(p) { return sec.sign({ t: 'rcpt', p: p.id }); }

function findByReceipt(req) {
  const r = sec.verify(req.get('x-receipt'), 'rcpt');
  return r && typeof r.p === 'string' ? db.personById(r.p) : null;
}
// Кто это: по телефону (cookie) или по квитанции (сохранена в браузере)
function identify(req, did) {
  let p = did ? db.personByDevice(deviceHash(did)) : null;
  if (!p) {
    p = findByReceipt(req);
    if (p && did) db.linkDevice(deviceHash(did), p.id);
  }
  return p;
}
// Всё, что человек знает о своих голосах (только свои!)
function ownState(p) {
  const votes = db.votesOf(p.id);
  const cur = votes.find((v) => v.round === settings.round);
  return { person: personPublic(p), receipt: receiptFor(p), vote: cur ? votePublic(cur) : null, votes: votes.map(votePublic) };
}

function teamsPublic() {
  const counts = settings.maxPerTeam > 0 ? db.counts() : {};
  return TEAMS.map((t) => ({
    id: t.id, name: t.name, flag: t.flag, color: t.color,
    full: settings.maxPerTeam > 0 && (counts[t.id] || 0) >= settings.maxPerTeam,
  }));
}
function screenTeams() { return TEAMS.map((t) => ({ id: t.id, name: t.name, flag: t.flag, color: t.color })); }

function groups() {
  const c = settings.classes;
  return c.grades.flatMap((g) => (c.letters.length ? c.letters.map((l) => `${g}${l}`) : [String(g)]));
}

function publicConfig() {
  return {
    title: config.title, subtitle: config.subtitle, label: config.label, logo: config.logo,
    grades: settings.classes.grades, letters: settings.classes.letters,
    requireFullName: !!config.requireFullName,
    uniqueTeam: !!settings.uniqueTeam,
  };
}

function publicSettings() {
  const open = !!settings.open && settings.stage === 'vote';
  return {
    open, stage: settings.stage, lang: settings.lang, auto: !!settings.auto, round: settings.round,
    deadline: open && settings.deadline ? settings.deadline : null, now: Date.now(),
  };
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

// Снимок итогов (сумма всех раундов): места с учётом ничьих и порядок объявления — с последнего места к первому.
// Все страны, разделившие первое место, объявляются вместе последним шагом.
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
  return { at: Date.now(), total, rounds: settings.round, table, steps };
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
function qrToScreens() {
  for (const c of clients) if (c.kind === 'screen') send(c, 'qr', qrFor(c.base));
}
// админкам — только сигнал «что-то изменилось», данные они забирают сами (не чаще 2–3 раз в секунду)
let adminPending = null;
function toAdmins() {
  if (adminPending) return;
  adminPending = setTimeout(() => {
    adminPending = null;
    for (const c of clients) if (c.kind === 'admin') send(c, 'changed', { at: Date.now() });
  }, 400);
}
setInterval(() => { for (const c of clients) { try { c.res.write(': ping\n\n'); } catch (_) { /* */ } } }, 20000).unref();

function scheduleRotation() {
  const next = (sec.currentWindow(ROTATE) + 1) * ROTATE * 1000;
  setTimeout(() => {
    qrToScreens();
    scheduleRotation();
  }, Math.max(100, next - Date.now() + 30)).unref();
}
scheduleRotation();

// новый голос: на экран летит имя и золотая звёздочка (страна не передаётся)
function announce(v) {
  canRestore = false;
  if (v.round === settings.round) toScreens('vote', { voter: voterPublic(v), totals: db.totals(settings.round) });
  else toScreens('totals', { totals: db.totals(settings.round) });
  toAdmins();
}
function teamsChanged() {
  loadTeams();
  toScreens('teams', { teams: screenTeams() });
  toAdmins();
}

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

const jsonSmall = express.json({ limit: '8kb', strict: true });
// восстановление копии принимает большое тело — у него свой разборщик (только после входа админа)
app.use('/api', (req, res, next) => (req.path === '/admin/restore' ? next() : jsonSmall(req, res, next)));
app.use('/api', (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
// Лимиты по IP щедрые: в школьной Wi-Fi все телефоны часто выходят с одного IP.
// Основная защита — лимиты на конкретное устройство (см. /api/vote).
app.use('/api', limit('api', 3000, 60 * 1000));

/* Страницы */
app.get('/', (req, res) => (isAdmin(req) ? sendPage(res, 'screen.html') : res.redirect(302, '/login?next=/')));
app.get('/admin', (req, res) => (isAdmin(req) ? sendPage(res, 'admin.html') : res.redirect(302, '/login?next=/admin')));
app.get('/login', (req, res) => sendPage(res, 'login.html'));
app.get('/join', (req, res) => sendPage(res, 'join.html'));

/* Вход по QR: проверяем ключ (он зависит от минуты и от раунда) и выдаём «билет» на этот раунд */
app.get('/j/:key', limit('scan', 1500, 60 * 1000), (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const did = ensureDevice(req, res);
  // один телефон не может «долбить» QR-код: больше 20 сканирований в минуту — пауза
  if (!rl.take('scandev:' + did, 20, 60 * 1000)) return res.redirect(302, '/join?e=rate');
  const key = String(req.params.key || '').toLowerCase();
  if (sec.isValidQrKey(key, ROTATE, settings.round)) {
    const tk = sec.sign({ t: 'tk', d: did, r: settings.round, exp: Date.now() + TICKET_MS });
    sec.appendCookie(res, sec.cookieString('mt_tk', tk, { maxAge: TICKET_MS / 1000, secure: req.secure }));
    return res.redirect(302, '/join');
  }
  return res.redirect(302, '/join?e=expired');
});

/* Состояние для телефона */
app.get('/api/me', (req, res) => {
  const did = getDevice(req);
  const p = identify(req, did);
  const rv = resultsView();
  const ps = publicSettings();
  const t = db.totals(settings.round);
  const tk = ticketState(req, did);
  res.json(Object.assign(
    { person: null, receipt: null, vote: null, votes: [] },
    p ? ownState(p) : null,
    {
      round: settings.round,
      ticket: tk === 'ok',
      ticketOld: tk === 'old',
      open: ps.open,
      deadline: ps.deadline,
      now: ps.now,
      stage: settings.stage,
      winners: rv.active && rv.final ? rv.winners : null,
      // полная таблица — только после объявления победителя
      standings: rv.active && rv.final ? settings.results.table.map((e) => ({ id: e.id, count: e.count, rank: e.rank })) : null,
      // сколько голосов уже отдано (это число и так видно на большом экране)
      voters: settings.stage === 'vote' ? t.total : null,
      roundVoters: settings.stage === 'vote' ? t.round : null,
      teams: teamsPublic(),
      config: publicConfig(),
    },
  ));
});

/* Анкета нового человека (для телефона и для ручного добавления админом). Учителю класс не нужен. */
function checkPerson(b) {
  b = b && typeof b === 'object' ? b : {};
  const v = validateName(b.name, { requireFullName: config.requireFullName });
  if (!v.ok) return { error: v.error, status: 400 };
  const role = b.role;
  if (role !== 'student' && role !== 'teacher') return { error: 'bad_request', status: 400 };
  let group = '';
  if (role === 'student') {
    group = String(b.group || '');
    if (!groups().includes(group)) return { error: 'bad_group', status: 400 };
  }
  return { name: v.name, uniq: `${v.key}|${role}|${group}`, role, group };
}

function voteOpts(round, teamId, via, deviceHashValue) {
  return {
    round, teamId, via, deviceHash: deviceHashValue,
    uniqueTeam: !!settings.uniqueTeam, maxPerTeam: settings.maxPerTeam, voteId: sec.randomId(9),
  };
}

app.post('/api/vote', limit('reg', 1500, 60 * 1000), sameOrigin, (req, res) => {
  const did = getDevice(req);
  if (!did) return err(res, 400, 'cookies');
  if (!rl.take('regdev:' + did, 12, 60 * 1000)) return err(res, 429, 'rate');
  const dh = deviceHash(did);

  // Этот телефон (или эта квитанция) уже голосовал в этом раунде?
  const known = identify(req, did);
  if (known && db.voteOf(known.id, settings.round)) {
    return res.status(409).json(Object.assign({ error: 'already' }, ownState(known)));
  }
  const tk = ticketState(req, did);
  if (tk !== 'ok') return err(res, 403, tk === 'old' ? 'new_round' : 'expired');
  if (!publicSettings().open) return err(res, 403, 'closed');

  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const team = TEAM_BY_ID.get(String(b.teamId || ''));
  if (!team) return err(res, 409, 'team_gone');
  let person = null;
  if (!known) {
    const f = checkPerson(b);
    if (f.error) return err(res, f.status, f.error);
    person = Object.assign({ id: sec.randomId(9) }, f);
  }
  const r = db.castVote(person, known ? known.id : null, voteOpts(settings.round, team.id, 'qr', dh));
  if (r.error === 'already') return res.status(409).json(Object.assign({ error: 'already' }, ownState(db.personById(r.vote.personId))));
  if (r.error) return err(res, 409, r.error);
  // билет использован
  sec.appendCookie(res, sec.cookieString('mt_tk', '', { maxAge: 0, secure: req.secure }));
  announce(r.vote);
  const t = db.totals(settings.round);
  res.json(Object.assign({ ok: true }, ownState(db.personById(r.vote.personId)), { voters: t.total, roundVoters: t.round }));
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
      teams: screenTeams(),
      settings: publicSettings(),
      totals: db.totals(settings.round),
      voters: db.recent(settings.round, 24).reverse().map(voterPublic),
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
  if (sealCache.rev !== rev) sealCache = { rev, blob: sec.seal(Object.assign({ v: 2, at: Date.now() }, db.exportData())) };
  out.blob = sealCache.blob;
  res.json(out);
});

// копия от прошлой версии сайта (одна таблица participants) → люди + голоса первого раунда
function fromV1(d) {
  const people = [];
  const votes = [];
  let first = null;
  const seen = new Set();
  for (const r of Array.isArray(d.participants) ? d.participants : []) {
    if (!Array.isArray(r) || r.length < 9) continue;
    const [id, name, uniq, role, grp, team, via, no, at] = r;
    const teacher = role === 'teacher';
    // раньше учитель выбирал предмет; теперь предмета нет. Если один учитель голосовал
    // под двумя предметами, оставляем обе записи, чтобы не потерять голос.
    let u = teacher ? String(uniq).split('|')[0] + '|teacher|' : String(uniq);
    if (seen.has(u)) u += '~' + id;
    seen.add(u);
    people.push([id, name, u, role, teacher ? '' : grp, via, at]);
    votes.push(['v' + id, id, 1, team, no, via, at]);
    if (Number.isInteger(at) && (first == null || at < first)) first = at;
  }
  return { people, votes, devices: d.devices, rounds: first ? [[1, first]] : [], settings: d.settings };
}

app.post('/api/admin/restore', requireAdmin, sameOrigin, express.json({ limit: '16mb', strict: true }), (req, res) => {
  if (!canRestore || db.totals().total > 0) return err(res, 409, 'not_empty');
  let data = sec.unseal(String((req.body || {}).blob || ''));
  if (!data || (data.v !== 1 && data.v !== 2)) return err(res, 400, 'bad_snapshot');
  const at = data.at;
  if (data.v === 1) data = fromV1(data);
  let n;
  try { n = db.importData(data); } catch (e) { return err(res, 409, 'not_empty'); }
  canRestore = false;
  Object.assign(settings, db.getSettings(settings));
  fixSettings();
  loadTeams();
  console.log(`[restore] Восстановлено голосов: ${n} (копия от ${new Date(at).toISOString()})`);
  scheduleAuto();
  scheduleDeadline();
  // экраны и админки переподключатся и получат свежее состояние
  setTimeout(() => { for (const c of clients) { try { c.res.end(); } catch (_) { /* */ } } }, 50);
  res.json({ ok: true, n });
});

/* ── Админка ── */
function adminLog(action, info) { db.log('admin', Object.assign({ action }, info || {})); }

/* Возможные двойники: одинаковое имя в разных классах или очень похожее имя (опечатка, лишнее слово) */
function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
function similarWords(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    const rest = b.slice();
    const diff = [];
    for (const w of a) {
      const i = rest.indexOf(w);
      if (i >= 0) rest.splice(i, 1); else diff.push(w);
    }
    if (diff.length !== 1) return false;
    const x = diff[0];
    const y = rest[0];
    const max = Math.min(x.length, y.length) >= 6 ? 2 : 1;
    return Math.min(x.length, y.length) >= 3 && editDistance(x, y, max) <= max;
  }
  // у одного есть лишнее слово (например, отчество)
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  if (s.length < 2) return false;
  const rest = l.slice();
  for (const w of s) {
    const i = rest.indexOf(w);
    if (i < 0) return false;
    rest.splice(i, 1);
  }
  return true;
}
let dupCache = { rev: -1, map: {} };
function duplicates(people) {
  const rev = db.getRev();
  if (dupCache.rev === rev) return dupCache.map;
  const map = {};
  const add = (a, b, kind) => {
    (map[a] = map[a] || []).push({ id: b, kind });
    (map[b] = map[b] || []).push({ id: a, kind });
  };
  const info = people.map((p) => {
    const key = db.nameKey(p.uniq);
    return { id: p.id, key, words: key.split(' ') };
  });
  const byWord = new Map();
  info.forEach((x, i) => {
    for (const w of new Set(x.words)) {
      if (!byWord.has(w)) byWord.set(w, []);
      byWord.get(w).push(i);
    }
  });
  const seen = new Set();
  for (const list of byWord.values()) {
    if (list.length < 2 || list.length > 400) continue;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = info[list[i]];
        const b = info[list[j]];
        const k = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id;
        if (seen.has(k)) continue;
        seen.add(k);
        if (a.key === b.key) add(a.id, b.id, 'same');
        else if (similarWords(a.words, b.words)) add(a.id, b.id, 'similar');
      }
    }
  }
  dupCache = { rev, map };
  return map;
}

function excelToken() { return db.getMeta('excelToken') || null; }
function excelInfo(req) {
  const tok = excelToken();
  if (!tok) return { live: false };
  const base = `${baseUrlFor(req)}/excel/${tok}`;
  return { live: true, xlsx: `${base}/golosa.xlsx`, people: `${base}/people.csv`, votes: `${base}/votes.csv`, results: `${base}/results.csv`, classes: `${base}/classes.csv` };
}

app.get('/api/admin/state', requireAdmin, (req, res) => {
  const counts = db.counts();
  const byRound = db.countsByRound();
  const people = db.people();
  const votesBy = {};
  for (const v of db.allVotes()) (votesBy[v.personId] = votesBy[v.personId] || []).push({ id: v.id, round: v.round, teamId: v.teamId, no: v.no, at: v.at, via: v.via });
  const dup = duplicates(people);
  res.json({
    settings: Object.assign(publicSettings(), {
      openFlag: !!settings.open, uniqueTeam: !!settings.uniqueTeam, maxPerTeam: settings.maxPerTeam, classes: settings.classes,
    }),
    results: settings.results ? {
      at: settings.results.at, total: settings.results.total, table: settings.results.table, n: settings.results.steps.length, reveal: settings.reveal,
    } : null,
    teams: TEAMS.map((t) => {
      const br = {};
      for (const [r, c] of Object.entries(byRound)) if (c[t.id]) br[r] = c[t.id];
      return Object.assign({}, t, { count: counts[t.id] || 0, byRound: br });
    }),
    totals: db.totals(settings.round),
    rounds: db.rounds().map((r) => ({ no: r.no, at: r.at, total: Object.values(byRound[r.no] || {}).reduce((s, n) => s + n, 0) })),
    people: people.map((p) => ({
      id: p.id, name: p.name, role: p.role, group: p.group, via: p.via, at: p.at,
      votes: votesBy[p.id] || [], dup: dup[p.id] || null,
    })),
    groups: groups(),
    log: db.recentLog(100).map((e) => Object.assign(e, { text: logtext.describe(e, teamName) })),
    joinBase: baseUrlFor(req),
    excel: excelInfo(req),
    limits: { minTeams: MIN_TEAMS, maxTeams: MAX_TEAMS },
    config: publicConfig(),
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
  if (typeof b.uniqueTeam === 'boolean') patch.uniqueTeam = b.uniqueTeam;
  if (b.maxPerTeam !== undefined) {
    if (!Number.isInteger(b.maxPerTeam) || b.maxPerTeam < 0 || b.maxPerTeam > 100000) return err(res, 400, 'bad_request');
    patch.maxPerTeam = b.maxPerTeam;
  }
  if (b.classes !== undefined) {
    const c = sanitizeClasses(b.classes);
    if (!c) return err(res, 400, 'bad_classes');
    patch.classes = c;
  }
  if (!Object.keys(patch).length) return err(res, 400, 'bad_request');
  saveSettings(patch);
  scheduleDeadline();
  adminLog('settings', patch);
  toScreens('settings', publicSettings());
  if (patch.classes || 'uniqueTeam' in patch) toScreens('config', publicConfig());
  toAdmins();
  res.json({ ok: true, settings: publicSettings() });
});

/* Раунды: новый раунд = новый QR-код. Каждый может проголосовать ещё раз (по одному голосу в раунде). */
app.post('/api/admin/round', requireAdmin, sameOrigin, (req, res) => {
  const action = String((req.body || {}).action || '');
  if (settings.stage !== 'vote') return err(res, 409, 'results_active');
  const inRound = db.totals(settings.round).round;
  if (action === 'next') {
    // защита от двойного нажатия: пустой раунд не закрываем
    if (inRound === 0) return err(res, 409, 'round_empty');
    const no = settings.round + 1;
    db.startRound(no);
    saveSettings({ round: no, open: true, deadline: null });
  } else if (action === 'prev') {
    if (settings.round <= 1) return err(res, 409, 'no_round');
    if (inRound > 0) return err(res, 409, 'round_has_votes');
    db.dropRound(settings.round);
    saveSettings({ round: settings.round - 1, deadline: null });
  } else return err(res, 400, 'bad_request');
  scheduleDeadline();
  adminLog('round:' + action, { round: settings.round });
  toScreens('round', {
    round: settings.round, totals: db.totals(settings.round),
    voters: db.recent(settings.round, 24).reverse().map(voterPublic), direction: action,
  });
  qrToScreens();
  toScreens('settings', publicSettings());
  toAdmins();
  res.json({ ok: true, round: settings.round });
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

/* ── Страны ── */
app.get('/api/admin/catalog', requireAdmin, (req, res) => {
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.json({ countries: countries.list() });
});

function cleanText(s, max) {
  return String(s == null ? '' : s).normalize('NFC').replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, max);
}
function teamNames(input, fallback) {
  const out = {};
  for (const l of LANGS) {
    const v = cleanText(input && input[l], 40);
    out[l] = v || (fallback && fallback[l]) || '';
  }
  if (!out.ru) return null;
  if (!out.kk) out.kk = out.ru;
  if (!out.en) out.en = out.ru;
  return out;
}
const COLOR_RE = /^#[0-9a-f]{6}$/i;

app.post('/api/admin/teams', requireAdmin, sameOrigin, (req, res) => {
  const b = req.body || {};
  // во время церемонии список стран зафиксирован
  if (settings.stage !== 'vote') return err(res, 409, 'results_active');
  const action = String(b.action || '');
  if (action === 'add') {
    if (TEAMS.length >= MAX_TEAMS) return err(res, 409, 'too_many');
    const flag = String(b.flag || '');
    const cat = countries.list().find((c) => c.code === flag);
    if (!cat) return err(res, 400, 'bad_flag');
    if (TEAMS.some((t) => t.flag === flag)) return err(res, 409, 'exists');
    const name = teamNames(b.name, cat.name);
    if (!name) return err(res, 400, 'bad_name');
    let id = flag;
    for (let k = 2; TEAM_BY_ID.has(id); k++) id = `${flag}-${k}`;
    const used = new Set(TEAMS.map((t) => t.color.toUpperCase()));
    const color = COLOR_RE.test(b.color || '') ? b.color.toUpperCase() : (PALETTE.find((c) => !used.has(c)) || PALETTE[TEAMS.length % PALETTE.length]);
    db.addTeam({ id, flag, color, name });
    adminLog('team:add', { team: id, name: name.ru });
  } else if (action === 'update') {
    const t = TEAM_BY_ID.get(String(b.id || ''));
    if (!t) return err(res, 404, 'not_found');
    const flag = b.flag == null ? t.flag : String(b.flag);
    const cat = countries.list().find((c) => c.code === flag);
    if (!cat) return err(res, 400, 'bad_flag');
    if (flag !== t.flag && TEAMS.some((x) => x.flag === flag)) return err(res, 409, 'exists');
    const name = teamNames(b.name || t.name, flag !== t.flag ? cat.name : t.name);
    if (!name) return err(res, 400, 'bad_name');
    const color = b.color == null ? t.color : String(b.color);
    if (!COLOR_RE.test(color)) return err(res, 400, 'bad_color');
    db.updateTeam({ id: t.id, flag, color: color.toUpperCase(), name });
    adminLog('team:update', { team: t.id, name: name.ru });
  } else if (action === 'delete') {
    const t = TEAM_BY_ID.get(String(b.id || ''));
    if (!t) return err(res, 404, 'not_found');
    if (TEAMS.length <= MIN_TEAMS) return err(res, 409, 'too_few');
    if (!db.deleteTeam(t.id)) return err(res, 409, 'has_votes');
    adminLog('team:delete', { team: t.id, name: t.name.ru });
  } else if (action === 'order') {
    const ids = Array.isArray(b.ids) ? b.ids.map(String) : [];
    if (ids.length !== TEAMS.length || new Set(ids).size !== ids.length || !ids.every((id) => TEAM_BY_ID.has(id))) return err(res, 400, 'bad_request');
    db.orderTeams(ids);
    adminLog('team:order');
  } else return err(res, 400, 'bad_request');
  teamsChanged();
  res.json({ ok: true, teams: screenTeams() });
});

/* ── Голоса и участники (ручные исправления) ── */
function editable(res) {
  if (settings.stage !== 'vote') { err(res, 409, 'results_active'); return false; }
  return true;
}

app.post('/api/admin/add', requireAdmin, sameOrigin, (req, res) => {
  if (!editable(res)) return;
  const b = req.body || {};
  const team = TEAM_BY_ID.get(String(b.teamId || ''));
  if (!team) return err(res, 400, 'bad_request');
  const round = b.round == null ? settings.round : b.round;
  if (!Number.isInteger(round) || round < 1 || round > settings.round) return err(res, 400, 'bad_round');
  let person = null;
  let known = null;
  if (b.personId) {
    const p = db.personById(String(b.personId));
    if (!p) return err(res, 404, 'not_found');
    known = p.id;
  } else {
    const f = checkPerson(b);
    if (f.error) return err(res, f.status, f.error);
    person = Object.assign({ id: sec.randomId(9) }, f);
  }
  const r = db.castVote(person, known, voteOpts(round, team.id, 'admin', null));
  if (r.error) return err(res, 409, r.error);
  announce(r.vote);
  res.json({ ok: true, vote: votePublic(r.vote) });
});

app.post('/api/admin/move', requireAdmin, sameOrigin, (req, res) => {
  if (!editable(res)) return;
  const b = req.body || {};
  const team = TEAM_BY_ID.get(String(b.teamId || ''));
  if (!team) return err(res, 400, 'bad_request');
  const v = db.voteById(String(b.id || ''));
  if (!v) return err(res, 404, 'not_found');
  if (settings.uniqueTeam && db.votesOf(v.personId).some((x) => x.id !== v.id && x.teamId === team.id)) return err(res, 409, 'team_used');
  db.moveVote(v.id, team.id);
  toAdmins();
  res.json({ ok: true });
});

app.post('/api/admin/remove', requireAdmin, sameOrigin, (req, res) => {
  if (!editable(res)) return;
  const v = db.removeVote(String((req.body || {}).id || ''));
  if (!v) return err(res, 404, 'not_found');
  toScreens('unvote', { id: v.id, totals: db.totals(settings.round) });
  toAdmins();
  res.json({ ok: true });
});

app.post('/api/admin/person', requireAdmin, sameOrigin, (req, res) => {
  if (!editable(res)) return;
  const b = req.body || {};
  const id = String(b.id || '');
  if (b.action === 'delete') {
    const r = db.deletePerson(id);
    if (!r) return err(res, 404, 'not_found');
    for (const v of r.votes) toScreens('unvote', { id: v.id, totals: db.totals(settings.round) });
    toAdmins();
    return res.json({ ok: true });
  }
  if (b.action !== 'update') return err(res, 400, 'bad_request');
  const f = checkPerson(b);
  if (f.error) return err(res, f.status, f.error);
  const r = db.updatePerson(id, f);
  if (r.error) return err(res, r.error === 'not_found' ? 404 : 409, r.error);
  // исправленное имя сразу меняется и на большом экране
  const ids = db.votesOf(id).filter((v) => v.round === settings.round).map((v) => v.id);
  if (ids.length) toScreens('rename', { ids, name: r.person.name, role: r.person.role, group: r.person.group });
  toAdmins();
  res.json({ ok: true, person: personPublic(r.person) });
});

app.post('/api/admin/reset', requireAdmin, sameOrigin, (req, res) => {
  if ((req.body || {}).confirm !== 'СБРОС') return err(res, 400, 'confirm');
  db.reset();
  canRestore = false;
  saveSettings({ open: true, stage: 'vote', round: 1, results: null, reveal: 0, auto: false, deadline: null });
  db.startRound(1);
  scheduleDeadline();
  scheduleAuto();
  toScreens('reset', { totals: db.totals(settings.round), round: 1 });
  qrToScreens();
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

/* ───────────────────────── Excel ───────────────────────── */

const ROLE_RU = { student: 'Ученик', teacher: 'Учитель' };
const VIA_RU = { qr: 'QR-код', admin: 'Вручную' };
function groupSort(a, b) {
  const ga = parseInt(a, 10) || 0;
  const gb = parseInt(b, 10) || 0;
  return ga - gb || String(a).localeCompare(String(b), 'ru');
}

// Все данные в виде таблиц: одни и те же для файла .xlsx и для CSV-ссылок
function excelSheets() {
  const people = db.people();
  const votes = db.allVotes();
  const maxRound = Math.max(settings.round, ...votes.map((v) => v.round), 1);
  const roundNos = Array.from({ length: maxRound }, (_, i) => i + 1);
  const tn = (id) => teamName(id) || id;
  const byPerson = new Map();
  for (const v of votes) {
    if (!byPerson.has(v.personId)) byPerson.set(v.personId, []);
    byPerson.get(v.personId).push(v);
  }

  // 1. Участники: кто, сколько раз и за кого голосовал
  const sortedPeople = people.slice().sort((a, b) => (a.role === b.role ? 0 : a.role === 'student' ? -1 : 1)
    || groupSort(a.group, b.group) || a.name.localeCompare(b.name, 'ru'));
  const peopleSheet = {
    name: 'Участники',
    columns: [
      { title: '№', width: 6, type: 'number' }, { title: 'Имя', width: 28 }, { title: 'Роль', width: 10 }, { title: 'Класс', width: 8 },
      { title: 'Сколько раз голосовал', width: 12, type: 'number' },
      ...roundNos.map((n) => ({ title: `Раунд ${n}`, width: 18 })),
      { title: 'Первый голос', width: 20, type: 'date' }, { title: 'Последний голос', width: 20, type: 'date' },
      { title: 'Способ', width: 11 },
    ],
    rows: sortedPeople.map((p, i) => {
      const vs = byPerson.get(p.id) || [];
      const pick = {};
      for (const v of vs) pick[v.round] = tn(v.teamId);
      const times = vs.map((v) => v.at);
      return [
        i + 1, p.name, ROLE_RU[p.role], p.role === 'teacher' ? '—' : p.group, vs.length,
        ...roundNos.map((n) => pick[n] || ''),
        times.length ? Math.min(...times) : '', times.length ? Math.max(...times) : '',
        vs.some((v) => v.via === 'admin') ? 'Есть вручную' : VIA_RU.qr,
      ];
    }),
  };

  // 2. Голоса: каждая строка — один голос
  const votesSheet = {
    name: 'Голоса',
    columns: [
      { title: '№ голоса', width: 9, type: 'number' }, { title: 'Время', width: 20, type: 'date' }, { title: 'Раунд', width: 8, type: 'number' },
      { title: 'Имя', width: 28 }, { title: 'Роль', width: 10 }, { title: 'Класс', width: 8 }, { title: 'Страна', width: 20 }, { title: 'Способ', width: 11 },
    ],
    rows: votes.map((v) => [v.no, v.at, v.round, v.name, ROLE_RU[v.role], v.role === 'teacher' ? '—' : v.group, tn(v.teamId), VIA_RU[v.via] || v.via]),
  };

  // 3. Итоги по странам: всего и по раундам, от учеников и учителей
  const total = votes.length;
  const agg = new Map(TEAMS.map((t) => [t.id, { all: 0, s: 0, t: 0, r: {} }]));
  for (const v of votes) {
    const a = agg.get(v.teamId);
    if (!a) continue;
    a.all++;
    if (v.role === 'teacher') a.t++; else a.s++;
    a.r[v.round] = (a.r[v.round] || 0) + 1;
  }
  const order = TEAMS.slice().sort((a, b) => agg.get(b.id).all - agg.get(a.id).all || TEAM_INDEX.get(a.id) - TEAM_INDEX.get(b.id));
  let rank = 0;
  let prev = null;
  const resultsSheet = {
    name: 'Итоги',
    columns: [
      { title: 'Место', width: 7, type: 'number' }, { title: 'Страна', width: 22 }, { title: 'Всего голосов', width: 12, type: 'number' },
      { title: 'Доля, %', width: 9, type: 'number' },
      ...roundNos.map((n) => ({ title: `Раунд ${n}`, width: 10, type: 'number' })),
      { title: 'От учеников', width: 11, type: 'number' }, { title: 'От учителей', width: 11, type: 'number' },
    ],
    rows: order.map((t, i) => {
      const a = agg.get(t.id);
      if (a.all !== prev) { rank = i + 1; prev = a.all; }
      return [rank, t.name.ru, a.all, total ? Math.round((a.all / total) * 1000) / 10 : 0, ...roundNos.map((n) => a.r[n] || 0), a.s, a.t];
    }),
  };

  // 4. Классы × страны
  const grpOf = (v) => (v.role === 'teacher' ? 'Учителя' : v.group);
  const grpList = [...new Set(votes.filter((v) => v.role === 'student').map((v) => v.group))].sort(groupSort);
  if (votes.some((v) => v.role === 'teacher')) grpList.push('Учителя');
  const peopleIn = new Map();
  for (const p of people) {
    const g = p.role === 'teacher' ? 'Учителя' : p.group;
    peopleIn.set(g, (peopleIn.get(g) || 0) + 1);
  }
  const classSheet = {
    name: 'Классы',
    columns: [
      { title: 'Класс', width: 10 }, { title: 'Людей', width: 8, type: 'number' }, { title: 'Голосов', width: 9, type: 'number' },
      ...TEAMS.map((t) => ({ title: t.name.ru, width: Math.max(9, Math.min(18, t.name.ru.length + 2)), type: 'number' })),
    ],
    rows: grpList.map((g) => {
      const vs = votes.filter((v) => grpOf(v) === g);
      return [g, peopleIn.get(g) || 0, vs.length, ...TEAMS.map((t) => vs.filter((v) => v.teamId === t.id).length)];
    }),
  };

  // 5. Раунды
  const roundRows = db.rounds();
  const roundsSheet = {
    name: 'Раунды',
    columns: [
      { title: 'Раунд', width: 8, type: 'number' }, { title: 'Начало', width: 20, type: 'date' }, { title: 'Голосов', width: 9, type: 'number' },
      { title: 'Учеников', width: 10, type: 'number' }, { title: 'Учителей', width: 10, type: 'number' },
    ],
    rows: roundRows.map((r) => {
      const vs = votes.filter((v) => v.round === r.no);
      return [r.no, r.at, vs.length, vs.filter((v) => v.role === 'student').length, vs.filter((v) => v.role === 'teacher').length];
    }),
  };

  // 6. Журнал
  const logSheet = {
    name: 'Журнал',
    columns: [{ title: 'Время', width: 20, type: 'date' }, { title: 'Событие', width: 70 }],
    rows: db.allLog().slice(-5000).map((e) => [e.at, logtext.describe(e, teamName)]),
  };

  return [peopleSheet, votesSheet, resultsSheet, classSheet, roundsSheet, logSheet];
}

function fileStamp() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}_${p.hour}-${p.minute}`;
}
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
function sendXlsx(res, filename) {
  const buf = xlsx.build(excelSheets());
  res.setHeader('Content-Type', XLSX_TYPE);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(buf);
}

// CSV для «живой» ссылки (Excel → Данные → Из Интернета, Google Таблицы → IMPORTDATA)
const dtfCsv = new Intl.DateTimeFormat('sv-SE', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
function toCsv(sheet) {
  const esc = (v, type) => {
    if (v == null || v === '') return '';
    let s = type === 'date' ? dtfCsv.format(new Date(v)) : String(v);
    if (type !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; // защита от формул
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [sheet.columns.map((c) => esc(c.title)).join(',')];
  for (const r of sheet.rows) lines.push(sheet.columns.map((c, i) => esc(r[i], c.type)).join(','));
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

app.get('/api/admin/excel.xlsx', requireAdmin, (req, res) => {
  adminLog('export');
  sendXlsx(res, `golosovanie_${fileStamp()}.xlsx`);
});

app.post('/api/admin/excel-link', requireAdmin, sameOrigin, (req, res) => {
  const action = String((req.body || {}).action || '');
  if (action === 'on' || action === 'new') db.setMeta('excelToken', sec.randomId(18));
  else if (action === 'off') db.setMeta('excelToken', '');
  else return err(res, 400, 'bad_request');
  adminLog('excel:' + action);
  toAdmins();
  res.json({ ok: true, excel: excelInfo(req) });
});

// Живая ссылка: без входа в админку, но только с секретным ключом (его можно сменить или выключить)
const CSV_SHEETS = { 'people.csv': 0, 'votes.csv': 1, 'results.csv': 2, 'classes.csv': 3 };
app.get('/excel/:token/:file', limit('excel', 120, 60 * 1000), (req, res) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const tok = excelToken();
  if (!tok || !sec.safeEqual(String(req.params.token), tok)) return res.status(404).type('text').send('Страница не найдена');
  const file = String(req.params.file);
  if (file === 'golosa.xlsx') return sendXlsx(res, 'golosa.xlsx');
  if (file in CSV_SHEETS) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `inline; filename="${file}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.send(toCsv(excelSheets()[CSV_SHEETS[file]]));
  }
  return res.status(404).type('text').send('Страница не найдена');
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
  console.log(`  База данных:     ${db.DB_FILE}  (голосов: ${t.total}, раунд ${settings.round})`);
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
