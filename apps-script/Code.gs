/**
 * ════════════════════════════════════════════════════════════════════════
 *  MIRAS · Голосование за страны — серверная часть (Google Apps Script)
 * ════════════════════════════════════════════════════════════════════════
 *
 *  Этот файл вставляется в редактор Apps Script целиком (файл Code.gs).
 *  Он работает как веб-приложение между сайтом на GitHub Pages и закрытой
 *  Google Таблицей. Таблицу видит только организатор.
 *
 *  Как устроен обмен данными (одинаково для всех запросов):
 *    сайт → fetch(POST, Content-Type: text/plain, JSON в теле, без cookie)
 *    Apps Script → JSON-ответ { ok: true, ... } или { ok: false, error: 'код' }
 *  HTTP-статусы и заголовки Apps Script задавать не умеет, поэтому ошибки
 *  передаются кодом в теле ответа. JSONP не используется.
 *
 *  Секреты (ключ подписи, хеш пароля администратора) хранятся ТОЛЬКО
 *  в «Свойствах скрипта» (Script Properties). В таблицу, на сайт и в ответы
 *  они не попадают.
 *
 *  Самый простой путь: вставить этот код через «Расширения → Apps Script» в самой
 *  таблице, сохранить, обновить вкладку таблицы и выбрать в её меню
 *  «🗳 Голосование → Настроить и задать пароль». Свойства скрипта заполнятся сами.
 *
 *  Свойства скрипта:
 *    SPREADSHEET_ID   — ID Google Таблицы. Если код вставлен из самой таблицы,
 *                       setup() запишет его сама                       [автоматически]
 *    ADMIN_PASSWORD   — ВРЕМЕННО: новый пароль администратора           [по желанию]
 *                       (функция setup() или первый вход превращают его
 *                        в хеш и удаляют открытый текст; проще — меню таблицы)
 *    ADMIN_PASSWORD_HASH, SECRET_KEY, SESSION_EPOCH                   [создаются автоматически]
 *
 *  Функции, которые организатор запускает вручную (меню «Выполнить» в редакторе
 *  или меню «🗳 Голосование» в таблице):
 *    setup()               — создать/проверить листы, ключи и пароль (можно запускать повторно)
 *    checkSetup()          — только проверить, ничего не меняя
 *    logoutAllAdmins()     — завершить все входы администратора
 *    unlockAdminLogin()    — снять блокировку входа после множества неверных паролей
 * ════════════════════════════════════════════════════════════════════════
 */

/* ═════════════════════════ 1. Константы ═════════════════════════ */

var APP_VERSION = '4.1.0';
var SCHEMA_VERSION = '1';

var LIMITS = {
  maxBody: 16000,          // максимальный размер запроса, символов
  minTeams: 2,
  maxTeams: 20,
  lockMs: 25000,           // сколько ждать очередь на запись
  adminHours: 12,          // срок входа администратора
  pubTtl: 300,             // сколько секунд живёт кэш публичного состояния
  passwordIterations: 3000,
};

var SCHEMA = {
  Settings: ['key', 'value', 'updated_at', 'description'],
  Teams: ['team_id', 'flag_code', 'name_ru', 'name_kk', 'name_en', 'color', 'sort_order', 'active'],
  Participants: ['participant_id', 'display_name', 'name_key', 'role', 'class', 'registered_at', 'device_hash', 'source'],
  Votes: ['vote_id', 'participant_id', 'round', 'team_id', 'vote_no', 'source', 'created_at', 'request_id'],
  AuditLog: ['at', 'actor', 'action', 'details', 'data'],
};
var DATE_FMT = 'yyyy-mm-dd hh:mm:ss';
var FORMATS = {
  Settings: ['@', '@', DATE_FMT, '@'],
  Teams: ['@', '@', '@', '@', '@', '@', '0', '@'],
  Participants: ['@', '@', '@', '@', '@', DATE_FMT, '@', '@'],
  Votes: ['@', '@', '0', '@', '0', '@', DATE_FMT, '@'],
  AuditLog: [DATE_FMT, '@', '@', '@', '@'],
};

// Настройки мероприятия: ключ, значение по умолчанию, пояснение для организатора
var SETTINGS = [
  ['schema_version', SCHEMA_VERSION, 'Версия структуры таблицы. Не менять.'],
  ['round', '1', 'Текущий раунд (меняется кнопкой «Новый раунд» в админке).'],
  ['open', 'TRUE', 'Принимаются ли голоса: TRUE / FALSE.'],
  ['stage', 'vote', 'Этап: vote — голосование, results — церемония итогов.'],
  ['deadline', '', 'Таймер: время автоматического закрытия приёма голосов (ISO) или пусто.'],
  ['lang', 'auto', 'Язык большого экрана: auto (по очереди) / ru / kk / en.'],
  ['unique_team', 'TRUE', 'TRUE — за одну страну человек голосует только один раз за всё мероприятие.'],
  ['max_per_team', '0', 'Максимум голосов за одну страну (0 — без ограничения).'],
  ['grades', '9,10,11,12', 'Номера классов через запятую.'],
  ['letters', 'А,Б,В,Г', 'Буквы классов через запятую (пусто — классы без букв).'],
  ['require_full_name', 'TRUE', 'Требовать имя и фамилию (два слова).'],
  ['screen_login', 'FALSE', 'TRUE — большой экран с QR-кодом открывается только после входа организатора; FALSE — без пароля.'],
  ['screen_names', 'first_class', 'Имена на большом экране: first_class (имя + класс), first (только имя), initial (имя и буква фамилии), full (полное имя), none (без имён).'],
  ['qr_rotate_seconds', '60', 'Как часто меняется QR-код, секунд (20–600).'],
  ['ticket_minutes', '30', 'Сколько минут действует вход по QR-коду на телефоне (5–240).'],
  ['rounds', '', 'Служебное: время начала раундов (JSON).'],
  ['results', '', 'Служебное: снимок итогов на время церемонии (JSON).'],
  ['reveal', '0', 'Служебное: сколько мест уже объявлено.'],
  ['auto_from', '', 'Служебное: время старта автопоказа церемонии (ISO) или пусто.'],
  ['data_epoch', '', 'Служебное: меняется при сбросе голосов. Не менять вручную.'],
];
var SKEY = {
  round: 'round', open: 'open', stage: 'stage', deadline: 'deadline', lang: 'lang', uniqueTeam: 'unique_team',
  maxPerTeam: 'max_per_team', requireFullName: 'require_full_name', screenNames: 'screen_names', screenLogin: 'screen_login', qrRotate: 'qr_rotate_seconds',
  ticketMin: 'ticket_minutes', rounds: 'rounds', results: 'results', reveal: 'reveal', autoFrom: 'auto_from', epoch: 'data_epoch',
};
var SCREEN_NAMES = ['first_class', 'first', 'initial', 'full', 'none'];
var LANGS = ['ru', 'kk', 'en'];

// Начальные страны (как в config.js прошлой версии)
var DEFAULT_TEAMS = [
  ['kz', 'kz', 'Казахстан', 'Қазақстан', 'Kazakhstan', '#22D3EE'],
  ['se', 'se', 'Швеция', 'Швеция', 'Sweden', '#FFD43B'],
  ['it', 'it', 'Италия', 'Италия', 'Italy', '#2EE59D'],
  ['fr', 'fr', 'Франция', 'Франция', 'France', '#7B72FF'],
  ['es', 'es', 'Испания', 'Испания', 'Spain', '#FF8A3D'],
  ['gb', 'gb', 'Великобритания', 'Ұлыбритания', 'United Kingdom', '#FF4D6A'],
  ['no', 'no', 'Норвегия', 'Норвегия', 'Norway', '#C06BFF'],
  ['gr', 'gr', 'Греция', 'Грекия', 'Greece', '#4F9DFF'],
  ['ua', 'ua', 'Украина', 'Украина', 'Ukraine', '#A8E63A'],
  ['de', 'de', 'Германия', 'Германия', 'Germany', '#FF5CC8'],
];
var PALETTE = [
  '#22D3EE', '#FFD43B', '#2EE59D', '#7B72FF', '#FF8A3D', '#FF4D6A', '#C06BFF', '#4F9DFF', '#A8E63A', '#FF5CC8',
  '#5EEAD4', '#FDBA74', '#F472B6', '#93C5FD', '#FDE047', '#86EFAC', '#C4B5FD', '#FCA5A5', '#67E8F9', '#BEF264',
];
// Коды флагов, которые есть на сайте (assets/flags/*.svg)
var FLAG_CODES = ('ad,ae,af,ag,ai,al,am,ao,aq,ar,as,at,au,aw,ax,az,ba,bb,bd,be,bf,bg,bh,bi,bj,bl,bm,bn,bo,bq,br,bs,bt,bv,bw,by,bz,ca,cc,cd,cf,cg,' +
  'ch,ci,ck,cl,cm,cn,co,cp,cr,cu,cv,cw,cx,cy,cz,de,dg,dj,dk,dm,do,dz,ec,ee,eg,eh,er,es,et,eu,fi,fj,fk,fm,fo,fr,ga,gb-eng,gb-nir,gb-sct,gb-wls,' +
  'gb,gd,ge,gf,gg,gh,gi,gl,gm,gn,gp,gq,gr,gs,gt,gu,gw,gy,hk,hm,hn,hr,ht,hu,ic,id,ie,il,im,in,io,iq,ir,is,it,je,jm,jo,jp,ke,kg,kh,ki,km,kn,kp,kr,' +
  'kw,ky,kz,la,lb,lc,li,lk,lr,ls,lt,lu,lv,ly,ma,mc,md,me,mf,mg,mh,mk,ml,mm,mn,mo,mp,mq,mr,ms,mt,mu,mv,mw,mx,my,mz,na,nc,ne,nf,ng,ni,nl,no,np,' +
  'nr,nu,nz,om,pa,pe,pf,pg,ph,pk,pl,pm,pn,pr,ps,pt,pw,py,qa,re,ro,rs,ru,rw,sa,sb,sc,sd,se,sg,sh,si,sj,sk,sl,sm,sn,so,sr,ss,st,sv,sx,sy,sz,tc,' +
  'td,tf,tg,th,tj,tk,tl,tm,tn,to,tr,tt,tv,tw,tz,ua,ug,um,un,us,uy,uz,va,vc,ve,vg,vi,vn,vu,wf,ws,xk,ye,yt,za,zm,zw').split(',');
var COLOR_RE = /^#[0-9a-fA-F]{6}$/;
var ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

/* ═════════════════════════ 2. Вход в веб-приложение ═════════════════════════ */

function doGet(e) {
  freshProps_();
  var p = (e && e.parameter) || {};
  var a = String(p.a || 'ping');
  var out;
  try {
    // через GET доступна только проверка связи — всё остальное только POST
    if (a === 'ping') out = apiPing_('GET');
    else if (a === 'diag_read') out = apiDiagRead_();
    else out = { ok: false, error: 'use_post' };
  } catch (err) {
    out = errorOut_(err);
  }
  out.now = Date.now();
  return json_(out);
}

function doPost(e) {
  freshProps_();
  var out;
  try {
    var raw = e && e.postData && typeof e.postData.contents === 'string' ? e.postData.contents : '';
    if (!raw) out = { ok: false, error: 'bad_request' };
    else if (raw.length > LIMITS.maxBody) out = { ok: false, error: 'too_large' };
    else {
      var body = null;
      try { body = JSON.parse(raw); } catch (x) { body = null; }
      if (!body || typeof body !== 'object' || Array.isArray(body)) out = { ok: false, error: 'bad_json' };
      else out = route_(body);
    }
  } catch (err) {
    out = errorOut_(err);
  }
  out.now = Date.now();
  return json_(out);
}

var PUBLIC_ACTIONS = {
  ping: function () { return apiPing_('POST'); },
  diag_write: function (p) { return apiDiagWrite_(p); },
  diag_read: function () { return apiDiagRead_(); },
  scan: function (p) { return apiScan_(p); },
  me: function (p) { return apiMe_(p); },
  vote: function (p) { return apiVote_(p); },
  login: function (p) { return apiLogin_(p); },
  // большой экран: без пароля, если организатор не включил «экран только после входа»
  screen: function (p) { return apiScreen_(p); },
};
var ADMIN_ACTIONS = {
  admin_state: function (p) { return apiAdminState_(p); },
  settings: function (p) { return apiSettings_(p); },
  round: function (p) { return apiRound_(p); },
  results: function (p) { return apiResults_(p); },
  teams: function (p) { return apiTeams_(p); },
  add: function (p) { return apiAdd_(p); },
  move: function (p) { return apiMove_(p); },
  remove: function (p) { return apiRemove_(p); },
  person: function (p) { return apiPerson_(p); },
  reset: function (p) { return apiReset_(p); },
  export: function (p) { return apiExport_(p); },
  logout_all: function () { return apiLogoutAll_(); },
  refresh: function () { return apiRefresh_(); },
};

function route_(p) {
  var a = String(p.a || '');
  if (Object.prototype.hasOwnProperty.call(PUBLIC_ACTIONS, a)) return PUBLIC_ACTIONS[a](p);
  if (Object.prototype.hasOwnProperty.call(ADMIN_ACTIONS, a)) {
    if (!isAdmin_(p.adm)) return { ok: false, error: 'auth' };
    return ADMIN_ACTIONS[a](p);
  }
  return { ok: false, error: 'unknown_action' };
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function appErr_(code, detail) {
  var e = new Error(detail || code);
  e.appCode = code;
  return e;
}
// Ошибка для браузера — только код. Подробности (имена листов, ID, стек) — в журнал выполнений Apps Script.
function errorOut_(err) {
  if (err && err.appCode) {
    if (err.message && err.message !== err.appCode) console.warn('[' + err.appCode + '] ' + err.message);
    return { ok: false, error: err.appCode };
  }
  console.error((err && err.stack) || String(err));
  return { ok: false, error: 'server' };
}

/* ═════════════════════════ 3. Проверка связи (тестовая страница test.html) ═════════════════════════ */

function apiPing_(method) {
  return {
    ok: true, pong: true, app: 'miras-vote', version: APP_VERSION, method: method,
    // только «да/нет» — без ID таблицы и других настроек
    ready: !!(prop_('SPREADSHEET_ID') && prop_('SECRET_KEY') && (prop_('ADMIN_PASSWORD_HASH') || prop_('ADMIN_PASSWORD'))),
  };
}

// Запись: значение кладётся в кэш скрипта под блокировкой и читается следующим запросом
function apiDiagWrite_(p) {
  var nonce = String(p.nonce || '');
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(nonce)) return { ok: false, error: 'bad_request' };
  if (!rate_('diag', 'all', 120, 60)) return { ok: false, error: 'rate' };
  var t0 = Date.now();
  return withLock_(function () {
    cachePutJson_('diag', { nonce: nonce, at: Date.now() }, 600);
    return { ok: true, stored: nonce, lockWaitMs: Date.now() - t0 };
  }, 10000);
}
function apiDiagRead_() {
  var d = cacheGetJson_('diag');
  return { ok: true, nonce: d ? d.nonce : null, at: d ? d.at : null };
}

/* ═════════════════════════ 4. Мелкие помощники ═════════════════════════ */

// Свойства скрипта читаются один раз за запрос: у Google есть дневная квота на чтение свойств
var PROPS_CACHE_ = null;
function freshProps_() { PROPS_CACHE_ = null; SECRET_MEMO = null; }
function props_() {
  var real = PropertiesService.getScriptProperties();
  return {
    getProperty: function (k) {
      if (!PROPS_CACHE_) PROPS_CACHE_ = real.getProperties() || {};
      return Object.prototype.hasOwnProperty.call(PROPS_CACHE_, k) ? PROPS_CACHE_[k] : null;
    },
    setProperty: function (k, v) { real.setProperty(k, v); if (PROPS_CACHE_) PROPS_CACHE_[k] = String(v); return this; },
    deleteProperty: function (k) { real.deleteProperty(k); if (PROPS_CACHE_) delete PROPS_CACHE_[k]; return this; },
  };
}
function prop_(k) { var v = props_().getProperty(k); return v == null ? '' : String(v); }
function cache_() { return CacheService.getScriptCache(); }
function cacheGetJson_(k) {
  var v = cache_().get(k);
  if (!v) return null;
  try { return JSON.parse(v); } catch (e) { return null; }
}
function cachePutJson_(k, o, ttl) {
  try { cache_().put(k, JSON.stringify(o), ttl); } catch (e) { console.warn('cache put failed: ' + k); }
}
function cacheRemove_(keys) {
  try { cache_().removeAll(keys); } catch (e) { /* кэш — не источник данных */ }
}
function str_(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  return String(v).trim();
}
function bool_(v, def) {
  if (v === true || v === false) return v;
  var s = String(v == null ? '' : v).trim().toUpperCase();
  if (s === 'TRUE' || s === '1' || s === 'ДА' || s === 'YES') return true;
  if (s === 'FALSE' || s === '0' || s === 'НЕТ' || s === 'NO') return false;
  return def;
}
function intIn_(v, min, max, def) {
  var n = Number(v);
  if (String(v).trim() === '' || !isFinite(n) || Math.floor(n) !== n || n < min || n > max) return def;
  return n;
}
// время из ячейки: дата, ISO-строка или миллисекунды → миллисекунды (0, если пусто)
function toMs_(v) {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v > 1e11 ? v : v > 0 ? Math.round((v - 25569) * 86400000) : 0;
  var s = String(v == null ? '' : v).trim();
  if (!s) return 0;
  if (/^\d{12,}$/.test(s)) return Number(s);
  var t = Date.parse(s);
  return isFinite(t) ? t : 0;
}
function iso_(ms) { return ms ? new Date(ms).toISOString() : ''; }
function parseJson_(s, def) {
  if (!s) return def;
  try { return JSON.parse(String(s)); } catch (e) { return def; }
}
function tz_() {
  try { return Session.getScriptTimeZone() || 'Asia/Almaty'; } catch (e) { return 'Asia/Almaty'; }
}
function hhmm_(ms) { return Utilities.formatDate(new Date(ms), tz_(), 'HH:mm:ss'); }
function stamp_(ms) { return Utilities.formatDate(new Date(ms), tz_(), 'yyyy-MM-dd HH-mm-ss'); }
function rangeRe_(pairs, flags) {
  var s = '';
  for (var i = 0; i < pairs.length; i += 2) s += String.fromCharCode(pairs[i]) + (pairs[i + 1] !== pairs[i] ? '-' + String.fromCharCode(pairs[i + 1]) : '');
  return new RegExp('[' + s + ']', flags);
}
// управляющие и невидимые символы (в том числе смена направления текста)
var INVISIBLE_RE = rangeRe_([0x00, 0x1F, 0x7F, 0x9F, 0xAD, 0xAD, 0x200B, 0x200F, 0x2028, 0x202E, 0x2066, 0x2069, 0xFEFF, 0xFEFF], 'g');
function cleanText_(s, max) {
  return String(s == null ? '' : s).normalize('NFC').replace(INVISIBLE_RE, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/* ═════════════════════════ 5. Криптография, токены, пароль ═════════════════════════ */

function b64u_(bytes) { return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, ''); }
function pad64_(s) { while (s.length % 4) s += '='; return s; }
function randomBytes_(n) {
  var out = [];
  while (out.length < n) {
    out = out.concat(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid() + Date.now()));
  }
  return out.slice(0, n);
}
function randomId_(len) { return b64u_(randomBytes_(Math.ceil((len * 3) / 4) + 3)).slice(0, len); }
function randomAlnum_(len) {
  var abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  return randomBytes_(len).map(function (b) { return abc.charAt((b & 0xff) % abc.length); }).join('');
}

var SECRET_MEMO = null;
function secretKey_() {
  if (SECRET_MEMO) return SECRET_MEMO;
  var k = prop_('SECRET_KEY');
  if (k.length < 32) throw appErr_('not_configured', 'SECRET_KEY не задан: запустите setup()');
  SECRET_MEMO = k;
  return k;
}
function hmac_(data) { return b64u_(Utilities.computeHmacSha256Signature(String(data), secretKey_())); }

// сравнение без раннего выхода: время не зависит от того, где строки различаются
function safeEq_(a, b) {
  a = String(a);
  b = String(b);
  var diff = a.length ^ b.length;
  var n = Math.max(a.length, b.length);
  for (var i = 0; i < n; i++) diff |= (a.charCodeAt(i) | 0) ^ (b.charCodeAt(i) | 0);
  return diff === 0;
}

// Подписанный токен: base64url(JSON) + '.' + HMAC. Подпись знает только сервер.
function sign_(obj) {
  var body = b64u_(Utilities.newBlob(JSON.stringify(obj)).getBytes());
  return body + '.' + hmac_('t1.' + body);
}
function verify_(tok, type) {
  if (typeof tok !== 'string' || tok.length < 10 || tok.length > 700) return null;
  var i = tok.indexOf('.');
  if (i < 1) return null;
  var body = tok.slice(0, i);
  if (!/^[A-Za-z0-9_-]+$/.test(body) || !safeEq_(tok.slice(i + 1), hmac_('t1.' + body))) return null;
  var o;
  try { o = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(pad64_(body))).getDataAsString()); } catch (e) { return null; }
  if (!o || typeof o !== 'object' || o.t !== type) return null;
  if (o.x && Number(o.x) < Date.now()) return null;
  return o;
}

/* Устройство: случайный ID, подписанный сервером. В таблицу пишется только его HMAC-хеш. */
function device_(tok) {
  var o = verify_(tok, 'd');
  if (!o || typeof o.i !== 'string' || !/^[A-Za-z0-9_-]{16,32}$/.test(o.i)) return null;
  return { id: o.i, pid: typeof o.p === 'string' ? o.p : '', ep: typeof o.e === 'string' ? o.e : '', dh: devHash_(o.i) };
}
function newDevice_() {
  var id = randomId_(22);
  return { id: id, pid: '', ep: '', dh: devHash_(id), fresh: true };
}
function devToken_(dev, pid, epoch) {
  var o = { t: 'd', i: dev.id };
  if (pid) { o.p = pid; o.e = epoch; }
  return sign_(o);
}
function devHash_(id) { return 'h_' + hmac_('dev.' + id).slice(0, 27); }

/* QR-код: короткий ключ зависит от раунда и минуты, подделать его без ключа подписи нельзя */
function qrWindow_(S, now) { return Math.floor(now / (S.qrRotate * 1000)); }
function qrKey_(S, epoch, win) {
  var h = Utilities.computeHmacSha256Signature('qr.' + epoch + '.' + S.round + '.' + win, secretKey_());
  var abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  var out = '';
  for (var i = 0; i < 10; i++) out += abc.charAt((h[i] & 0xff) % abc.length);
  return out;
}
function qrValid_(key, S, epoch, now) {
  var w = qrWindow_(S, now);
  var a = safeEq_(key, qrKey_(S, epoch, w));
  var b = safeEq_(key, qrKey_(S, epoch, w - 1)); // предыдущий код ещё действует (люди сканируют не мгновенно)
  return a || b;
}
function qrInfo_(S, epoch, now) {
  var w = qrWindow_(S, now);
  var period = S.qrRotate * 1000;
  return { key: qrKey_(S, epoch, w), round: S.round, nextAt: (w + 1) * period, period: period };
}

/* Администратор: пароль хранится только как PBKDF2-хеш в свойствах скрипта */
function pbkdf2_(password, saltBytes, iterations) {
  var P = Utilities.newBlob(String(password)).getBytes();
  var u = Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_256, saltBytes.concat([0, 0, 0, 1]), P);
  var t = u.slice();
  for (var i = 1; i < iterations; i++) {
    u = Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_256, u, P);
    for (var j = 0; j < t.length; j++) t[j] ^= u[j];
  }
  return b64u_(t);
}
function hashPassword_(password) {
  var salt = randomBytes_(16);
  var it = LIMITS.passwordIterations;
  return 'pbkdf2-sha256$' + it + '$' + b64u_(salt) + '$' + pbkdf2_(password, salt, it);
}
function checkPassword_(password, stored) {
  var parts = String(stored).split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256') return false;
  var it = Number(parts[1]);
  if (!(it >= 1000 && it <= 200000)) return false;
  var salt = Utilities.base64DecodeWebSafe(pad64_(parts[2]));
  return safeEq_(pbkdf2_(password, salt, it), parts[3]);
}
// Открытый пароль из ADMIN_PASSWORD превращается в хеш и удаляется. Все прежние входы завершаются.
function applyAdminPassword_() {
  freshProps_(); // внутри блокировки — читаем заново: другой вход мог уже применить пароль
  var pw = prop_('ADMIN_PASSWORD');
  if (!pw) return false;
  if (pw.length < 8) throw appErr_('weak_password', 'ADMIN_PASSWORD короче 8 символов — придумайте пароль длиннее');
  storeAdminPassword_(pw);
  return true;
}
// Сохраняет только хеш нового пароля и завершает все прежние входы
function storeAdminPassword_(pw) {
  var p = props_();
  p.setProperty('ADMIN_PASSWORD_HASH', hashPassword_(pw));
  p.setProperty('SESSION_EPOCH', randomId_(8));
  p.deleteProperty('ADMIN_PASSWORD');
}
function isAdmin_(tok) {
  var o = verify_(tok, 'a');
  return !!(o && o.x && o.e && safeEq_(o.e, prop_('SESSION_EPOCH')));
}

/* Ограничение частоты: счётчики в кэше скрипта (IP-адрес Apps Script не сообщает) */
function rate_(bucket, id, max, windowSec) {
  var w = Math.floor(Date.now() / 1000 / windowSec);
  var k = 'rl:' + bucket + ':' + id + ':' + w;
  var c = cache_();
  var n = Number(c.get(k) || 0);
  if (n >= max) return false;
  try { c.put(k, String(n + 1), windowSec + 10); } catch (e) { /* */ }
  return true;
}

/* ═════════════════════════ 6. Таблица ═════════════════════════ */

function openSs_() {
  var id = prop_('SPREADSHEET_ID').trim();
  if (id) {
    // можно вставить и полный адрес таблицы — достаём из него ID
    var m = /\/d\/([A-Za-z0-9_-]{20,})/.exec(id);
    if (m) id = m[1];
    try { return SpreadsheetApp.openById(id); } catch (e) {
      throw appErr_('not_configured', 'Не удалось открыть таблицу по SPREADSHEET_ID: ' + (e && e.message));
    }
  }
  var a = null;
  try { a = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) { a = null; }
  if (a) return a;
  throw appErr_('not_configured', 'Не задано свойство скрипта SPREADSHEET_ID');
}

function headerProblem_(name, header) {
  var exp = SCHEMA[name];
  for (var i = 0; i < exp.length; i++) {
    if (str_(header[i]) !== exp[i]) {
      return 'Лист «' + name + '»: в столбце ' + (i + 1) + ' ожидается заголовок «' + exp[i] + '», найдено «' + str_(header[i]) + '». ' +
        'Ожидаемые заголовки: ' + exp.join(', ');
    }
  }
  return null;
}

function readSheet_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh) throw appErr_('not_configured', 'В таблице нет листа «' + name + '»: запустите setup()');
  var vals = sh.getDataRange().getValues();
  var bad = headerProblem_(name, vals[0] || []);
  if (bad) throw appErr_('schema', bad);
  return { sh: sh, rows: vals.slice(1) };
}

// Добавить строки в конец листа (с нужным форматом ячеек: текст остаётся текстом)
function appendRows_(sh, name, rows) {
  if (!rows.length) return 0;
  var width = SCHEMA[name].length;
  var last = sh.getLastRow();
  var max = sh.getMaxRows();
  if (last + rows.length > max) sh.insertRowsAfter(max, last + rows.length - max + 100);
  var r = sh.getRange(last + 1, 1, rows.length, width);
  r.setNumberFormats(rows.map(function () { return FORMATS[name]; }));
  r.setValues(rows.map(function (row) { return row.map(safeCell_); }));
  return last + 1;
}
// Защита от формул: значение, похожее на формулу, записывается как текст
function safeCell_(v) {
  if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v;
  return v;
}
function deleteRows_(sh, rowNumbers) {
  rowNumbers.slice().sort(function (a, b) { return b - a; }).forEach(function (r) { sh.deleteRow(r); });
}

/* Загрузка данных. Под блокировкой — для записи, без неё — только для чтения. */
function loadDb_(withPeople) {
  var ss = openSs_();
  var db = { ss: ss, audit: [], changed: false, removeKeys: [] };
  var s = readSheet_(ss, 'Settings');
  db.shSettings = s.sh;
  db.settingsRows = s.rows.filter(function (r) { return str_(r[0]); }).map(function (r) { return [str_(r[0]), r[1], r[2], str_(r[3])]; });
  var map = {};
  db.settingsRows.forEach(function (r) { map[r[0]] = r[1] instanceof Date ? r[1].toISOString() : str_(r[1]); });
  db.S = parseSettings_(map);
  if (str_(map.schema_version) && str_(map.schema_version) !== SCHEMA_VERSION) {
    throw appErr_('schema', 'schema_version в таблице = ' + map.schema_version + ', ожидается ' + SCHEMA_VERSION);
  }
  var t = readSheet_(ss, 'Teams');
  db.shTeams = t.sh;
  db.teamRowCount = t.rows.length;
  db.allTeams = parseTeams_(t.rows);
  db.teams = db.allTeams.filter(function (x) { return x.active; });
  if (withPeople) {
    var p = readSheet_(ss, 'Participants');
    db.shPeople = p.sh;
    db.people = [];
    p.rows.forEach(function (r, i) {
      var id = str_(r[0]);
      if (!id) return;
      db.people.push({
        id: id, name: str_(r[1]), key: str_(r[2]), role: str_(r[3]) === 'teacher' ? 'teacher' : 'student', group: str_(r[4]),
        at: toMs_(r[5]), dh: str_(r[6]), via: str_(r[7]) || 'qr', row: i + 2,
      });
    });
    var v = readSheet_(ss, 'Votes');
    db.shVotes = v.sh;
    db.votes = [];
    v.rows.forEach(function (r, i) {
      var id = str_(r[0]);
      if (!id) return;
      db.votes.push({
        id: id, pid: str_(r[1]), round: Number(r[2]) || 1, teamId: str_(r[3]), no: Number(r[4]) || 0,
        via: str_(r[5]) || 'qr', at: toMs_(r[6]), rid: str_(r[7]), row: i + 2,
      });
    });
    reindex_(db);
  }
  return db;
}
function reindex_(db) {
  db.personById = {};
  db.personByDh = {};
  db.people.forEach(function (p) {
    db.personById[p.id] = p;
    if (p.dh) p.dh.split(',').forEach(function (h) { if (h) db.personByDh[h] = p; });
  });
  db.votesByPid = {};
  db.votes.forEach(function (v) { (db.votesByPid[v.pid] = db.votesByPid[v.pid] || []).push(v); });
}

function parseSettings_(m) {
  var S = {};
  S.round = intIn_(m.round, 1, 10000, 1);
  S.open = bool_(m.open, true);
  S.stage = m.stage === 'results' ? 'results' : 'vote';
  S.deadline = toMs_(m.deadline);
  S.lang = m.lang === 'auto' || LANGS.indexOf(m.lang) >= 0 ? m.lang : 'auto';
  S.uniqueTeam = bool_(m.unique_team, true);
  S.maxPerTeam = intIn_(m.max_per_team, 0, 100000, 0);
  S.classes = sanitizeClasses_(
    String(m.grades || '').split(/[,;\s]+/).filter(Boolean).map(Number),
    String(m.letters || '').split(/[,;\s]+/).filter(Boolean)
  ) || { grades: [9, 10, 11, 12], letters: [] };
  S.requireFullName = bool_(m.require_full_name, true);
  S.screenNames = SCREEN_NAMES.indexOf(m.screen_names) >= 0 ? m.screen_names : 'first_class';
  S.screenLogin = bool_(m.screen_login, false);
  S.qrRotate = intIn_(m.qr_rotate_seconds, 20, 600, 60);
  S.ticketMin = intIn_(m.ticket_minutes, 5, 240, 30);
  var rounds = parseJson_(m.rounds, []);
  S.rounds = Array.isArray(rounds) ? rounds.filter(function (r) { return r && Number(r.no) >= 1; }).map(function (r) { return { no: Number(r.no), at: Number(r.at) || 0 }; }) : [];
  var res = parseJson_(m.results, null);
  S.results = res && Array.isArray(res.table) && Array.isArray(res.steps) && res.steps.length ? res : null;
  S.reveal = intIn_(m.reveal, 0, 1000, 0);
  S.autoFrom = toMs_(m.auto_from);
  S.epoch = String(m.data_epoch || '');
  return S;
}
function sanitizeClasses_(grades, letters) {
  var g = [];
  (grades || []).forEach(function (x) { x = Number(x); if (Math.floor(x) === x && x >= 1 && x <= 12 && g.indexOf(x) < 0) g.push(x); });
  g.sort(function (a, b) { return a - b; });
  var l = [];
  (letters || []).forEach(function (x) {
    x = String(x).trim().toUpperCase();
    if (/^[A-ZА-ЯЁӘҒҚҢӨҰҮҺІ]$/.test(x) && l.indexOf(x) < 0) l.push(x);
  });
  return g.length ? { grades: g, letters: l.slice(0, 12) } : null;
}
function settingValue_(k, v) {
  if (k === 'deadline' || k === 'autoFrom') return v ? iso_(v) : '';
  if (k === 'rounds' || k === 'results') return v ? JSON.stringify(v) : '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return v == null ? '' : String(v);
}
// Записать изменения настроек (одним обращением к листу)
function saveSettings_(db, patch) {
  var now = new Date();
  var setRow = function (key, value) {
    for (var i = 0; i < db.settingsRows.length; i++) {
      if (db.settingsRows[i][0] === key) { db.settingsRows[i][1] = value; db.settingsRows[i][2] = now; return; }
    }
    var desc = '';
    SETTINGS.forEach(function (d) { if (d[0] === key) desc = d[2]; });
    db.settingsRows.push([key, value, now, desc]);
  };
  Object.keys(patch).forEach(function (k) {
    if (k === 'classes') {
      setRow('grades', patch.classes.grades.join(','));
      setRow('letters', patch.classes.letters.join(','));
    } else if (SKEY[k]) {
      setRow(SKEY[k], settingValue_(k, patch[k]));
    }
    db.S[k] = patch[k];
  });
  var rows = db.settingsRows.map(function (r) { return [r[0], String(r[1] == null ? '' : r[1]), r[2] instanceof Date ? r[2] : (toMs_(r[2]) ? new Date(toMs_(r[2])) : ''), r[3]]; });
  var range = db.shSettings.getRange(2, 1, rows.length, 4);
  range.setNumberFormats(rows.map(function () { return FORMATS.Settings; }));
  range.setValues(rows.map(function (r) { return r.map(safeCell_); }));
  db.changed = true;
}

function parseTeams_(rows) {
  var list = [];
  rows.forEach(function (r, i) {
    var id = str_(r[0]);
    if (!id) return;
    var ru = str_(r[2]) || id;
    list.push({
      id: id, flag: str_(r[1]).toLowerCase() || id, name: { ru: ru, kk: str_(r[3]) || ru, en: str_(r[4]) || ru },
      color: COLOR_RE.test(str_(r[5])) ? str_(r[5]).toUpperCase() : '#F5CF72', order: Number(r[6]) || 0,
      active: bool_(r[7], true), i: i,
    });
  });
  list.sort(function (a, b) { return a.order - b.order || a.i - b.i; });
  return list;
}
function writeTeams_(db, list) {
  var rows = list.map(function (t, i) { return [t.id, t.flag, t.name.ru, t.name.kk, t.name.en, t.color, i + 1, t.active ? 'TRUE' : 'FALSE']; });
  var sh = db.shTeams;
  if (rows.length) {
    var r = sh.getRange(2, 1, rows.length, 8);
    r.setNumberFormats(rows.map(function () { return FORMATS.Teams; }));
    r.setValues(rows.map(function (row) { return row.map(safeCell_); }));
  }
  if (db.teamRowCount > rows.length) sh.getRange(rows.length + 2, 1, db.teamRowCount - rows.length, 8).clearContent();
  db.teamRowCount = rows.length;
  db.allTeams = list.map(function (t, i) { return Object.assign({}, t, { order: i + 1, i: i }); });
  db.teams = db.allTeams.filter(function (t) { return t.active; });
  db.changed = true;
}

function audit_(db, actor, action, text, data) {
  db.audit.push([new Date(), actor, action, text, data ? JSON.stringify(data) : '']);
}
function flushAudit_(db) {
  if (!db.audit.length) return;
  var sh = db.ss.getSheetByName('AuditLog');
  if (sh) appendRows_(sh, 'AuditLog', db.audit);
  db.audit = [];
}

/* Очередь на запись: одна запись за раз, проверки повторяются внутри блокировки */
function withLock_(fn, waitMs) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(waitMs || LIMITS.lockMs)) throw appErr_('busy', 'Не дождались очереди на запись');
  try {
    var r = fn();
    SpreadsheetApp.flush();
    return r;
  } finally {
    lock.releaseLock();
  }
}
// Изменение данных: загрузка под блокировкой → отложенные дела (таймер, автопоказ) → действие → журнал → кэш
function tx_(fn) {
  return withLock_(function () {
    var db = loadDb_(true);
    var now = Date.now();
    normalize_(db, now);
    var out = fn(db, now);
    flushAudit_(db);
    if (db.changed) {
      storePub_(db);
      if (db.removeKeys.length) cacheRemove_(db.removeKeys);
    }
    return out;
  });
}

/* ═════════════════════════ 7. Публичное состояние (кэш) ═════════════════════════ */

// Всё, что нужно для экрана и телефонов. Лежит в кэше скрипта (не в браузере);
// наружу отдаётся только отфильтрованная часть.
function buildPub_(db) {
  var S = db.S;
  var counts = {};
  var totals = { total: 0, students: 0, teachers: 0, people: db.people.length, round: 0 };
  db.votes.forEach(function (v) {
    counts[v.teamId] = (counts[v.teamId] || 0) + 1;
    totals.total++;
    var p = db.personById[v.pid];
    if (p && p.role === 'teacher') totals.teachers++; else totals.students++;
    if (v.round === S.round) totals.round++;
  });
  var recent = db.votes.filter(function (v) { return v.round === S.round; })
    .sort(function (a, b) { return b.no - a.no; }).slice(0, 24)
    .map(function (v) {
      var p = db.personById[v.pid] || { name: '', role: 'student', group: '' };
      return { id: v.id, no: v.no, at: v.at, round: v.round, name: p.name, role: p.role, group: p.group };
    });
  return {
    v: 1, ver: randomId_(12), epoch: S.epoch, S: S,
    teams: db.teams.map(function (t) { return { id: t.id, name: t.name, flag: t.flag, color: t.color }; }),
    counts: counts, totals: totals, recent: recent,
  };
}
function storePub_(db) {
  var pub = buildPub_(db);
  cachePutJson_('pub1', pub, LIMITS.pubTtl);
  return pub;
}
function getPub_() {
  var p = cacheGetJson_('pub1');
  if (p && p.v === 1) return p;
  // кэша нет: собираем под блокировкой, чтобы не положить в кэш устаревшую копию
  return withLock_(function () {
    var again = cacheGetJson_('pub1');
    if (again && again.v === 1) return again;
    return storePub_(loadDb_(true));
  }, 15000);
}

function effReveal_(S, now) {
  var r = S.results;
  if (S.stage !== 'results' || !r) return { k: 0, auto: false, at: 0 };
  var n = r.steps.length;
  var k = Math.min(S.reveal, n);
  if (!S.autoFrom) return { k: k, auto: false, at: 0 };
  var t = S.autoFrom;
  while (k < n) {
    var d = autoDelay_(k, n);
    if (t + d > now) break;
    t += d;
    k++;
  }
  return { k: k, auto: k < n, at: t };
}
// пауза между шагами автопоказа = длительность анимации на экране + немного тишины
function autoDelay_(k, n) {
  if (k === 0) return 3500;
  return n - (k - 1) <= 3 ? 12500 : 8500; // 3-е и 2-е места показываются дольше (барабанная дробь)
}
function effOpen_(S, now) {
  return !!(S.open && S.stage === 'vote' && !(S.deadline && now >= S.deadline));
}
function publicSettings_(S, now) {
  var open = effOpen_(S, now);
  var e = effReveal_(S, now);
  return { open: open, stage: S.stage, lang: S.lang, auto: e.auto, round: S.round, deadline: open && S.deadline ? S.deadline : null, now: now };
}
function pubConfig_(S) {
  return {
    grades: S.classes.grades, letters: S.classes.letters, requireFullName: S.requireFullName,
    uniqueTeam: S.uniqueTeam, screenNames: S.screenNames,
  };
}
// Что видит экран: только уже объявленные места
function resultsView_(S, now) {
  var r = S.results;
  if (S.stage !== 'results' || !r) return { active: false };
  var n = r.steps.length;
  var e = effReveal_(S, now);
  var k = e.k;
  var stepOf = {};
  r.steps.forEach(function (s, i) { s.forEach(function (id) { stepOf[id] = i; }); });
  var revealed = r.table.filter(function (x) { return stepOf[x.id] < k; }).map(function (x) {
    return { step: stepOf[x.id], id: x.id, count: x.count, rank: x.rank, pos: x.pos };
  });
  return {
    active: true, at: r.at, n: n, reveal: k, total: r.total, places: r.table.length, revealed: revealed,
    final: k === n, winners: k === n ? r.steps[n - 1] : null, auto: e.auto,
  };
}
// Снимок итогов (сумма всех раундов): места с учётом ничьих; объявление — с последнего места,
// все страны, разделившие первое место, объявляются вместе последним шагом
function computeResults_(db, now) {
  var counts = {};
  db.votes.forEach(function (v) { counts[v.teamId] = (counts[v.teamId] || 0) + 1; });
  var idx = {};
  db.teams.forEach(function (t, i) { idx[t.id] = i; });
  var table = db.teams.map(function (t) { return { id: t.id, count: counts[t.id] || 0 }; });
  table.sort(function (a, b) { return b.count - a.count || idx[a.id] - idx[b.id]; });
  var rank = 0;
  var prev = null;
  table.forEach(function (e, i) {
    if (e.count !== prev) { rank = i + 1; prev = e.count; }
    e.rank = rank;
    e.pos = i;
  });
  var winners = table.filter(function (e) { return e.rank === 1; }).map(function (e) { return e.id; });
  var steps = table.filter(function (e) { return e.rank !== 1; }).reverse().map(function (e) { return [e.id]; });
  steps.push(winners);
  var total = table.reduce(function (s, e) { return s + e.count; }, 0);
  return { at: now, total: total, rounds: db.S.round, table: table, steps: steps };
}

// Отложенные изменения: таймер закрытия и автопоказ считаются по времени,
// а записываются в таблицу при ближайшем обращении на запись или опросе админки
function needsNormalize_(S, now) {
  if (S.open && S.stage === 'vote' && S.deadline && now >= S.deadline) return true;
  if (S.autoFrom) {
    var e = effReveal_(S, now);
    if (e.k !== S.reveal || !e.auto) return true;
  }
  return false;
}
function normalize_(db, now) {
  var S = db.S;
  var patch = {};
  if (S.open && S.stage === 'vote' && S.deadline && now >= S.deadline) {
    patch.open = false;
    patch.deadline = 0;
    audit_(db, 'system', 'timer-closed', 'Таймер: приём голосов закрыт автоматически');
  } else if (S.deadline && (!S.open || S.stage !== 'vote')) {
    patch.deadline = 0;
  }
  if (S.autoFrom) {
    var e = effReveal_(S, now);
    if (e.k !== S.reveal) {
      patch.reveal = e.k;
      audit_(db, 'system', 'results:auto-step', 'Церемония: автопоказ — объявлено мест: ' + e.k + ' из ' + S.results.steps.length);
    }
    if (!e.auto) patch.autoFrom = 0;
    else if (e.k !== S.reveal) patch.autoFrom = e.at;
  }
  if (Object.keys(patch).length) saveSettings_(db, patch);
}

function displayName_(v, mode) {
  var words = String(v.name || '').split(' ').filter(Boolean);
  if (mode === 'full') return v.name;
  if (mode === 'none') return '№ ' + v.no;
  if (mode === 'initial') return words.length > 1 ? words[0] + ' ' + words[1].charAt(0) + '.' : (words[0] || '');
  return words[0] || '';
}
// Голос для экрана: БЕЗ выбранной страны и (по умолчанию) без фамилии
function voterPublic_(v, S) {
  var mode = S.screenNames;
  var showGroup = mode === 'first_class' || mode === 'initial' || mode === 'full';
  return {
    id: v.id, no: v.no, at: v.at, round: v.round, role: v.role,
    name: displayName_(v, mode), group: v.role === 'student' && showGroup ? v.group : '',
  };
}
function phoneTeams_(pub) {
  var S = pub.S;
  return pub.teams.map(function (t) {
    return {
      id: t.id, name: t.name, flag: t.flag, color: t.color,
      full: S.maxPerTeam > 0 && (pub.counts[t.id] || 0) >= S.maxPerTeam,
    };
  });
}
function groups_(S) {
  var out = [];
  S.classes.grades.forEach(function (g) {
    if (S.classes.letters.length) S.classes.letters.forEach(function (l) { out.push(g + l); });
    else out.push(String(g));
  });
  return out;
}

/* ═════════════════════════ 8. Проверка имени ═════════════════════════ */

// Латинские буквы, похожие на кириллицу: для поиска дублей («Aйдын» с латинской A = «Айдын»)
var HOMOGLYPHS = { a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', i: 'і', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у' };
var BAD_ROOTS_CYR = ['хуй', 'хуя', 'хуе', 'пизд', 'пезд', 'ебат', 'ебан', 'ебал', 'ебуч', 'еблан', 'ебло', 'выеб', 'заеб', 'уебк',
  'уебан', 'долбоеб', 'бляд', 'блят', 'мудак', 'мудил', 'гандон', 'пидор', 'пидар', 'пидр', 'педик', 'залуп',
  'шлюх', 'дроч', 'говн', 'жопа', 'жопу', 'срак', 'сран'];
var BAD_ROOTS_LAT = ['fuck', 'shit', 'bitch', 'dick', 'cunt', 'porn', 'pussy', 'nigg', 'fagg', 'whore', 'slut', 'penis', 'vagina', 'asshole'];
var BAD_WORDS = ['сука', 'суки', 'лох', 'чмо', 'дебил', 'даун', 'тупой', 'тупая', 'козел', 'гей', 'член', 'кал', 'какашка',
  'шиза', 'нуб', 'бот', 'админ', 'тест', 'test', 'asdf', 'qwerty', 'йцукен', 'sex', 'ass', 'gay', 'noob', 'admin',
  'көт', 'аноним', 'anonymous', 'никто', 'nobody', 'имя', 'фамилия', 'name'];
var CYR = 'Ѐ-ԯ';
var LAT = 'A-Za-zÀ-ÖØ-öø-ɏ';
var NAME_ALLOWED_RE = new RegExp('^[' + CYR + LAT + ' \\-’]+$');
var CYR_RE = new RegExp('[' + CYR + ']');
var LAT_RE = new RegExp('[' + LAT + ']');

function cleanName_(raw) {
  return String(raw == null ? '' : raw).normalize('NFC').replace(INVISIBLE_RE, '')
    .replace(/['`ʼ‘]/g, '’').replace(/[‐‑‒–—]/g, '-').replace(/\s+/g, ' ').trim();
}
function capWord_(w) {
  return w.split('-').map(function (p) { return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : p; }).join('-');
}
function keyForm_(s) {
  return s.toLowerCase().replace(/ё/g, 'е').replace(/[a-z]/g, function (ch) { return HOMOGLYPHS[ch] || ch; });
}
function tripleLetter_(w) {
  for (var i = 0; i + 2 < w.length; i++) {
    var c = w.charAt(i);
    if (c !== '-' && c !== '’' && c === w.charAt(i + 1) && c === w.charAt(i + 2)) return true;
  }
  return false;
}
// { ok, name, key } или { ok: false, error: 'name_invalid' | 'name_full' | 'name_bad' }
function validateName_(raw, requireFullName) {
  if (typeof raw !== 'string' || raw.length > 120) return { ok: false, error: 'name_invalid' };
  var name = cleanName_(raw);
  if (name.length < 2 || name.length > 40) return { ok: false, error: 'name_invalid' };
  if (!NAME_ALLOWED_RE.test(name)) return { ok: false, error: 'name_invalid' };
  var words = name.split(' ');
  if (words.length > 4) return { ok: false, error: 'name_invalid' };
  for (var i = 0; i < words.length; i++) {
    var w = words[i];
    if (w.replace(/[-’]/g, '').length < 2) return { ok: false, error: 'name_full' };
    if (/^[-’]|[-’]$|[-’]{2,}/.test(w)) return { ok: false, error: 'name_invalid' };
    if (CYR_RE.test(w) && LAT_RE.test(w)) return { ok: false, error: 'name_invalid' };
    if (tripleLetter_(w.toLowerCase())) return { ok: false, error: 'name_bad' };
  }
  if (requireFullName && words.length < 2) return { ok: false, error: 'name_full' };
  var lower = name.toLowerCase().replace(/ё/g, 'е');
  var mapped = keyForm_(name);
  var flat = mapped.replace(/[\s\-’]/g, '');
  var flatLat = lower.replace(/[\s\-’]/g, '');
  if (BAD_ROOTS_CYR.some(function (r) { return flat.indexOf(r) >= 0; })) return { ok: false, error: 'name_bad' };
  if (BAD_ROOTS_LAT.some(function (r) { return flatLat.indexOf(r) >= 0; })) return { ok: false, error: 'name_bad' };
  var parts = lower.split(/[\s\-]/);
  for (var j = 0; j < parts.length; j++) {
    if (BAD_WORDS.indexOf(parts[j]) >= 0 || BAD_WORDS.indexOf(keyForm_(parts[j])) >= 0) return { ok: false, error: 'name_bad' };
  }
  var pretty = words.map(capWord_).join(' ');
  // ключ для поиска дублей: без учёта регистра, ё/е, порядка слов и латинских «двойников»
  var key = mapped.replace(/[-’]/g, '').split(' ').sort().join(' ');
  return { ok: true, name: pretty, key: key };
}
// Анкета: имя, роль, класс (учителю класс не нужен)
function checkPerson_(p, S) {
  var v = validateName_(p.name, S.requireFullName);
  if (!v.ok) return { error: v.error };
  var role = p.role;
  if (role !== 'student' && role !== 'teacher') return { error: 'bad_request' };
  var group = '';
  if (role === 'student') {
    group = typeof p.group === 'string' ? p.group.trim().toUpperCase() : '';
    if (groups_(S).indexOf(group) < 0) return { error: 'bad_group' };
  }
  return { name: v.name, key: v.key, role: role, group: group };
}

/* ═════════════════════════ 9. Телефон: QR, состояние, голос ═════════════════════════ */

function ensureDevice_(p) { return device_(p.dev) || newDevice_(); }

function ticketState_(tok, dev, S, epoch) {
  var o = verify_(tok, 'k');
  if (!o || o.d !== dev.id || o.e !== epoch) return null;
  return o.r === S.round ? 'ok' : 'old';
}

// Сканирование QR: ключ из адреса меняется каждую минуту → выдаём «билет» на этот раунд
function apiScan_(p) {
  var dev = ensureDevice_(p);
  var pub = getPub_();
  var S = pub.S;
  var now = Date.now();
  var devTok = devToken_(dev, dev.ep === pub.epoch ? dev.pid : '', pub.epoch);
  if (!rate_('scan', dev.dh, 20, 60)) return { ok: false, error: 'rate', dev: devTok };
  var key = String(p.key || '').toLowerCase();
  if (!/^[a-z0-9]{10}$/.test(key) || !qrValid_(key, S, pub.epoch, now)) return { ok: false, error: 'expired', dev: devTok };
  var tk = sign_({ t: 'k', d: dev.id, r: S.round, e: pub.epoch, x: now + S.ticketMin * 60000 });
  return { ok: true, dev: devTok, ticket: tk, round: S.round };
}

// Свои голоса человека: из кэша (обновляется при каждой записи) или из таблицы
function personState_(epoch, pid) {
  var k = 'pm:' + epoch + ':' + pid;
  var c = cacheGetJson_(k);
  if (c) return c.none ? null : c;
  var db = loadDb_(true);
  if (db.S.epoch !== epoch) return null;
  var st = personStateFromDb_(db, pid);
  cachePutJson_(k, st || { none: true }, 60);
  return st;
}
function personStateFromDb_(db, pid) {
  var p = db.personById[pid];
  if (!p) return null;
  var votes = (db.votesByPid[pid] || []).slice().sort(function (a, b) { return a.round - b.round; });
  return { person: { id: p.id, name: p.name, role: p.role, group: p.group }, votes: votes.map(votePublic_) };
}
function votePublic_(v) { return { id: v.id, round: v.round, teamId: v.teamId, no: v.no, at: v.at }; }
function cachePerson_(db, pid) {
  var st = personStateFromDb_(db, pid);
  cachePutJson_('pm:' + db.S.epoch + ':' + pid, st || { none: true }, 21600);
  return st;
}

function phoneState_(pub, ps, now) {
  var S = pub.S;
  var rv = resultsView_(S, now);
  var fin = rv.active && rv.final;
  var cur = null;
  if (ps) ps.votes.forEach(function (v) { if (v.round === S.round) cur = v; });
  var open = effOpen_(S, now);
  return {
    person: ps ? ps.person : null, vote: cur, votes: ps ? ps.votes : [],
    round: S.round, open: open, deadline: open && S.deadline ? S.deadline : null, stage: S.stage,
    winners: fin ? rv.winners : null,
    // полная таблица — только после объявления победителя
    standings: fin ? S.results.table.map(function (e) { return { id: e.id, count: e.count, rank: e.rank }; }) : null,
    voters: S.stage === 'vote' ? pub.totals.total : null,
    roundVoters: S.stage === 'vote' ? pub.totals.round : null,
    teams: phoneTeams_(pub), config: pubConfig_(S),
  };
}

function apiMe_(p) {
  var dev = ensureDevice_(p);
  if (!rate_('me', dev.dh, 40, 60)) return { ok: false, error: 'rate' };
  var pub = getPub_();
  var now = Date.now();
  var pid = dev.pid && dev.ep === pub.epoch ? dev.pid : '';
  if (!pid) pid = cache_().get('dvp:' + pub.epoch + ':' + dev.dh) || '';
  var ps = pid ? personState_(pub.epoch, pid) : null;
  var tk = ticketState_(p.tk, dev, pub.S, pub.epoch);
  var out = phoneState_(pub, ps, now);
  out.ok = true;
  out.ticket = tk === 'ok';
  out.ticketOld = tk === 'old';
  out.dev = devToken_(dev, ps ? ps.person.id : '', pub.epoch);
  return out;
}

function apiVote_(p) {
  var dev = device_(p.dev);
  if (!dev) return { ok: false, error: 'device' };
  var rid = String(p.rid || '');
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(rid)) return { ok: false, error: 'bad_request' };
  var teamId = String(p.teamId || '');
  if (!ID_RE.test(teamId)) return { ok: false, error: 'bad_request' };
  if (p.name != null && (typeof p.name !== 'string' || p.name.length > 120)) return { ok: false, error: 'name_invalid' };
  if (p.group != null && (typeof p.group !== 'string' || p.group.length > 8)) return { ok: false, error: 'bad_group' };

  // повтор того же запроса (двойное нажатие, перезагрузка, пропавший ответ) — тот же результат
  var prev = cacheGetJson_('rq:' + rid);
  if (prev && prev.dh === dev.dh) return prev.out;
  if (prev) return { ok: false, error: 'bad_request' };
  if (!rate_('vote', dev.dh, 12, 60)) return { ok: false, error: 'rate' };

  // быстрые отказы без очереди (внутри блокировки всё проверяется ещё раз)
  var pub0 = getPub_();
  var now0 = Date.now();
  var tk0 = ticketState_(p.tk, dev, pub0.S, pub0.epoch);
  var knownHint = !!(dev.pid && dev.ep === pub0.epoch);
  if (!knownHint && tk0 !== 'ok') return { ok: false, error: tk0 === 'old' ? 'new_round' : 'expired' };
  if (!knownHint && !effOpen_(pub0.S, now0)) return { ok: false, error: 'closed' };

  return tx_(function (db, now) {
    var S = db.S;
    var epoch = S.epoch;
    var state = function (pid) {
      var ps = cachePerson_(db, pid);
      cache_().put('dvp:' + epoch + ':' + dev.dh, pid, 21600);
      return ps;
    };
    // 1. Этот запрос уже записан? (ответ мог потеряться в сети)
    for (var i = db.votes.length - 1; i >= 0; i--) {
      var ev = db.votes[i];
      if (ev.rid !== rid) continue;
      var owner = db.personById[ev.pid];
      if (!owner || owner.dh.split(',').indexOf(dev.dh) < 0) return { ok: false, error: 'bad_request' };
      var ps0 = state(owner.id);
      var out0 = Object.assign({ ok: true, repeat: true }, ps0, { vote: votePublic_(ev), dev: devToken_(dev, owner.id, epoch),
        voters: db.votes.length, roundVoters: countRound_(db, S.round) });
      cachePutJson_('rq:' + rid, { dh: dev.dh, out: out0 }, 21600);
      return out0;
    }
    // 2. Кто это: телефон уже знаком?
    var known = db.personByDh[dev.dh] || (dev.pid && dev.ep === epoch ? db.personById[dev.pid] : null) || null;
    if (known && !db.personByDh[dev.dh] && known.dh.split(',').indexOf(dev.dh) < 0) known = null;
    if (known) {
      var curVote = (db.votesByPid[known.id] || []).filter(function (v) { return v.round === S.round; })[0];
      if (curVote) {
        var psA = state(known.id);
        return Object.assign({ ok: false, error: 'already' }, psA, { vote: votePublic_(curVote), dev: devToken_(dev, known.id, epoch) });
      }
    }
    // 3. Билет этого раунда и открыт ли приём
    var tk = ticketState_(p.tk, dev, S, epoch);
    if (tk !== 'ok') return { ok: false, error: tk === 'old' ? 'new_round' : 'expired' };
    if (!effOpen_(S, now)) return { ok: false, error: 'closed' };
    var team = null;
    db.teams.forEach(function (t) { if (t.id === teamId) team = t; });
    if (!team) return { ok: false, error: 'team_gone' };
    // 4. Новый человек — проверяем анкету
    var person = known;
    if (!person) {
      var f = checkPerson_(p, S);
      if (f.error) return { ok: false, error: f.error };
      // человек с таким именем уже есть (в любом классе): с другого телефона голосовать нельзя
      for (var j = 0; j < db.people.length; j++) {
        if (db.people[j].key === f.key) return { ok: false, error: 'name_taken' };
      }
      person = { id: 'p_' + randomId_(12), name: f.name, key: f.key, role: f.role, group: f.group, at: now, dh: dev.dh, via: 'qr' };
    }
    // 5. Правила
    var mine = db.votesByPid[person.id] || [];
    if (S.uniqueTeam && mine.some(function (v) { return v.teamId === team.id; })) return { ok: false, error: 'team_used' };
    if (S.maxPerTeam > 0 && db.votes.filter(function (v) { return v.teamId === team.id; }).length >= S.maxPerTeam) return { ok: false, error: 'team_full' };
    // 6. Запись
    if (!known) {
      person.row = appendRows_(db.shPeople, 'Participants', [[person.id, person.name, person.key, person.role, person.group, new Date(now), person.dh, 'qr']]);
      db.people.push(person);
    }
    var no = db.votes.reduce(function (m, v) { return Math.max(m, v.no); }, 0) + 1;
    var vote = { id: 'v_' + randomId_(12), pid: person.id, round: S.round, teamId: team.id, no: no, via: 'qr', at: now, rid: rid };
    vote.row = appendRows_(db.shVotes, 'Votes', [[vote.id, vote.pid, vote.round, vote.teamId, vote.no, 'qr', new Date(now), rid]]);
    db.votes.push(vote);
    reindex_(db);
    db.changed = true;
    var ps = state(person.id);
    var out = Object.assign({ ok: true }, ps, { vote: votePublic_(vote), dev: devToken_(dev, person.id, epoch),
      voters: db.votes.length, roundVoters: countRound_(db, S.round) });
    cachePutJson_('rq:' + rid, { dh: dev.dh, out: out }, 21600);
    return out;
  });
}
function countRound_(db, round) { return db.votes.filter(function (v) { return v.round === round; }).length; }

/* ═════════════════════════ 10. Вход администратора ═════════════════════════ */

function apiLogin_(p) {
  var pw = typeof p.password === 'string' ? p.password : '';
  var dev = device_(p.dev);
  var who = dev ? dev.dh : 'anon';
  // лимиты неудачных попыток: на устройство и общий (защита от подбора)
  var fails = cache_();
  var kDev = 'lf:' + who;
  var kAll = 'lf:all';
  if (Number(fails.get(kDev) || 0) >= 6 || Number(fails.get(kAll) || 0) >= 30) return { ok: false, error: 'rate_login' };
  if (prop_('ADMIN_PASSWORD')) {
    try { withLock_(applyAdminPassword_, 15000); } catch (e) {
      if (e.appCode === 'weak_password') return { ok: false, error: 'no_password' };
      throw e;
    }
  }
  var stored = prop_('ADMIN_PASSWORD_HASH');
  if (!stored) return { ok: false, error: 'no_password' };
  var good = pw.length > 0 && pw.length <= 200 && checkPassword_(pw, stored);
  if (!good) {
    fails.put(kDev, String(Number(fails.get(kDev) || 0) + 1), 600);
    fails.put(kAll, String(Number(fails.get(kAll) || 0) + 1), 600);
    logLater_('admin', 'login-failed', 'Неверный пароль администратора');
    Utilities.sleep(700);
    return { ok: false, error: 'wrong' };
  }
  fails.remove(kDev);
  if (!prop_('SESSION_EPOCH')) props_().setProperty('SESSION_EPOCH', randomId_(8));
  logLater_('admin', 'login', 'Вход в панель администратора');
  var exp = Date.now() + LIMITS.adminHours * 3600 * 1000;
  return { ok: true, token: sign_({ t: 'a', x: exp, e: prop_('SESSION_EPOCH'), n: randomId_(8) }), exp: exp };
}
// запись в журнал без общей очереди (appendRow безопасен при одновременных вызовах)
function logLater_(actor, action, text) {
  try {
    var sh = openSs_().getSheetByName('AuditLog');
    if (sh) sh.appendRow([new Date(), actor, action, text, '']);
  } catch (e) { console.warn('audit failed: ' + (e && e.message)); }
}

function apiLogoutAll_() {
  props_().setProperty('SESSION_EPOCH', randomId_(8));
  logLater_('admin', 'logout-all', 'Завершены все входы администратора');
  return { ok: true };
}
function apiRefresh_() {
  cacheRemove_(['pub1']);
  getPub_();
  return { ok: true };
}

/* ═════════════════════════ 11. Большой экран ═════════════════════════ */

function apiScreen_(p) {
  var pub = getPub_();
  var S = pub.S;
  var now = Date.now();
  // Экран показывает только то, что и так видно в зале: QR-код, страны, общий счётчик,
  // имена (по настройке screen_names) и уже объявленные места. Голоса по странам сюда не попадают.
  if (S.screenLogin && !isAdmin_(p && p.adm)) return { ok: false, error: 'auth' };
  return {
    ok: true, epoch: pub.epoch, ver: pub.ver,
    config: pubConfig_(S),
    teams: pub.teams,
    settings: publicSettings_(S, now),
    totals: pub.totals,
    voters: pub.recent.slice().reverse().map(function (v) { return voterPublic_(v, S); }),
    results: resultsView_(S, now),
    qr: qrInfo_(S, pub.epoch, now),
  };
}

/* ═════════════════════════ 12. Админ-панель: состояние ═════════════════════════ */

function liveSig_(S, now) {
  var e = effReveal_(S, now);
  return (effOpen_(S, now) ? 1 : 0) + '.' + e.k + '.' + (e.auto ? 1 : 0);
}

function apiAdminState_(p) {
  var now = Date.now();
  var pub = getPub_();
  if (needsNormalize_(pub.S, now)) {
    tx_(function () { return null; });
    pub = getPub_();
  }
  var sig = pub.ver + ':' + liveSig_(pub.S, now);
  if (p.ver && p.ver === sig) return { ok: true, same: true, ver: sig };
  var db = loadDb_(true);
  var S = db.S;
  var counts = {};
  var byRound = {};
  db.votes.forEach(function (v) {
    counts[v.teamId] = (counts[v.teamId] || 0) + 1;
    byRound[v.round] = byRound[v.round] || {};
    byRound[v.round][v.teamId] = (byRound[v.round][v.teamId] || 0) + 1;
  });
  var dup = duplicates_(db.people);
  var rv = effReveal_(S, now);
  var tot = buildPub_(db).totals;
  return {
    ok: true, ver: sig,
    settings: Object.assign(publicSettings_(S, now), {
      openFlag: S.open, uniqueTeam: S.uniqueTeam, maxPerTeam: S.maxPerTeam, classes: S.classes, screenNames: S.screenNames,
      screenLogin: S.screenLogin,
    }),
    results: S.results ? { at: S.results.at, total: S.results.total, table: S.results.table, n: S.results.steps.length, reveal: rv.k } : null,
    teams: db.teams.map(function (t) {
      var br = {};
      Object.keys(byRound).forEach(function (r) { if (byRound[r][t.id]) br[r] = byRound[r][t.id]; });
      return { id: t.id, flag: t.flag, color: t.color, name: t.name, count: counts[t.id] || 0, byRound: br };
    }),
    totals: tot,
    rounds: S.rounds.map(function (r) {
      var n = 0;
      Object.keys(byRound[r.no] || {}).forEach(function (k) { n += byRound[r.no][k]; });
      return { no: r.no, at: r.at, total: n };
    }),
    people: db.people.map(function (pp) {
      return {
        id: pp.id, name: pp.name, role: pp.role, group: pp.group, via: pp.via, at: pp.at,
        votes: (db.votesByPid[pp.id] || []).map(function (v) { return { id: v.id, round: v.round, teamId: v.teamId, no: v.no, at: v.at, via: v.via }; }),
        dup: dup[pp.id] || null,
      };
    }),
    groups: groups_(S),
    log: readLog_(db.ss, 100).reverse(),
    limits: { minTeams: LIMITS.minTeams, maxTeams: LIMITS.maxTeams },
    config: pubConfig_(S),
    sheetUrl: db.ss.getUrl(),
  };
}

function readLog_(ss, n) {
  var sh = ss.getSheetByName('AuditLog');
  if (!sh) return [];
  var last = sh.getLastRow();
  if (last < 2) return [];
  var from = n ? Math.max(2, last - n + 1) : 2;
  return sh.getRange(from, 1, last - from + 1, 5).getValues().map(function (r) {
    return { at: toMs_(r[0]), type: str_(r[2]), actor: str_(r[1]), text: str_(r[3]) };
  });
}

/* Возможные двойники: одинаковое имя в разных классах или очень похожее имя (опечатка, лишнее слово) */
function editDistance_(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  var prev = [];
  for (var j = 0; j <= b.length; j++) prev.push(j);
  for (var i = 1; i <= a.length; i++) {
    var cur = [i];
    var best = i;
    for (var k = 1; k <= b.length; k++) {
      cur[k] = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + (a.charAt(i - 1) === b.charAt(k - 1) ? 0 : 1));
      if (cur[k] < best) best = cur[k];
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
function similarWords_(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  var rest;
  if (a.length === b.length) {
    rest = b.slice();
    var diff = [];
    a.forEach(function (w) { var i = rest.indexOf(w); if (i >= 0) rest.splice(i, 1); else diff.push(w); });
    if (diff.length !== 1) return false;
    var x = diff[0];
    var y = rest[0];
    var max = Math.min(x.length, y.length) >= 6 ? 2 : 1;
    return Math.min(x.length, y.length) >= 3 && editDistance_(x, y, max) <= max;
  }
  // у одного есть лишнее слово (например, отчество)
  var s = a.length < b.length ? a : b;
  var l = a.length < b.length ? b : a;
  if (s.length < 2) return false;
  rest = l.slice();
  for (var q = 0; q < s.length; q++) {
    var ix = rest.indexOf(s[q]);
    if (ix < 0) return false;
    rest.splice(ix, 1);
  }
  return true;
}
function duplicates_(people) {
  var map = {};
  var add = function (a, b, kind) {
    (map[a] = map[a] || []).push({ id: b, kind: kind });
    (map[b] = map[b] || []).push({ id: a, kind: kind });
  };
  var info = people.map(function (p) { return { id: p.id, key: p.key, words: p.key.split(' ') }; });
  var byWord = {};
  info.forEach(function (x, i) {
    x.words.forEach(function (w) {
      if (!w) return;
      byWord[w] = byWord[w] || [];
      if (byWord[w][byWord[w].length - 1] !== i) byWord[w].push(i);
    });
  });
  var seen = {};
  Object.keys(byWord).forEach(function (w) {
    var list = byWord[w];
    if (list.length < 2 || list.length > 400) return;
    for (var i = 0; i < list.length; i++) {
      for (var j = i + 1; j < list.length; j++) {
        var a = info[list[i]];
        var b = info[list[j]];
        var k = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id;
        if (seen[k]) continue;
        seen[k] = true;
        if (a.key === b.key) add(a.id, b.id, 'same');
        else if (similarWords_(a.words, b.words)) add(a.id, b.id, 'similar');
      }
    }
  });
  return map;
}

/* ═════════════════════════ 13. Админ-панель: действия ═════════════════════════ */

function err_(code) { return { ok: false, error: code }; }
function teamNameRu_(db, id) {
  var n = id;
  db.allTeams.forEach(function (t) { if (t.id === id) n = t.name.ru; });
  return n;
}

function apiSettings_(b) {
  return tx_(function (db, now) {
    var S = db.S;
    var patch = {};
    var parts = [];
    if (typeof b.open === 'boolean') {
      if (b.open && S.stage !== 'vote') return err_('results_active');
      patch.open = b.open;
      if (S.deadline) patch.deadline = 0; // ручное переключение отменяет таймер
      parts.push(b.open ? 'приём голосов открыт' : 'приём голосов закрыт');
    }
    // таймер в секундах: 0 — отменить, 10…7200 — закрыть приём голосов через это время
    if (b.timer !== undefined) {
      if (b.timer === 0) { patch.deadline = 0; parts.push('таймер отменён'); }
      else if (Math.floor(b.timer) === b.timer && b.timer >= 10 && b.timer <= 7200) {
        if (S.stage !== 'vote') return err_('results_active');
        patch.open = true;
        patch.deadline = now + b.timer * 1000;
        parts.push('таймер до ' + hhmm_(patch.deadline));
      } else return err_('bad_request');
    }
    if (b.lang !== undefined) {
      if (b.lang !== 'auto' && LANGS.indexOf(b.lang) < 0) return err_('bad_request');
      patch.lang = b.lang;
      parts.push('язык экрана: ' + b.lang);
    }
    if (typeof b.uniqueTeam === 'boolean') {
      patch.uniqueTeam = b.uniqueTeam;
      parts.push(b.uniqueTeam ? 'за одну страну — один раз' : 'за страну можно повторно');
    }
    if (b.maxPerTeam !== undefined) {
      if (Math.floor(b.maxPerTeam) !== b.maxPerTeam || b.maxPerTeam < 0 || b.maxPerTeam > 100000) return err_('bad_request');
      patch.maxPerTeam = b.maxPerTeam;
      parts.push(b.maxPerTeam ? 'лимит на страну: ' + b.maxPerTeam : 'без лимита на страну');
    }
    if (b.classes !== undefined) {
      var c = b.classes && typeof b.classes === 'object' ? sanitizeClasses_(b.classes.grades, b.classes.letters) : null;
      if (!c) return err_('bad_classes');
      patch.classes = c;
      parts.push('классы: ' + groups_({ classes: c }).join(', '));
    }
    if (b.screenNames !== undefined) {
      if (SCREEN_NAMES.indexOf(b.screenNames) < 0) return err_('bad_request');
      patch.screenNames = b.screenNames;
      parts.push('имена на экране: ' + b.screenNames);
    }
    if (typeof b.screenLogin === 'boolean') {
      patch.screenLogin = b.screenLogin;
      parts.push(b.screenLogin ? 'большой экран — только после входа' : 'большой экран — без пароля');
    }
    if (!Object.keys(patch).length) return err_('bad_request');
    saveSettings_(db, patch);
    audit_(db, 'admin', 'settings', 'Настройки: ' + parts.join(', '), patch.classes ? { classes: patch.classes } : null);
    return { ok: true, settings: publicSettings_(db.S, now) };
  });
}

/* Раунды: новый раунд = новый QR-код. Каждый может проголосовать ещё раз (по одному голосу в раунде). */
function apiRound_(b) {
  return tx_(function (db, now) {
    var S = db.S;
    var action = String(b.action || '');
    if (S.stage !== 'vote') return err_('results_active');
    var inRound = countRound_(db, S.round);
    var rounds = S.rounds.slice();
    if (action === 'next') {
      if (inRound === 0) return err_('round_empty'); // защита от двойного нажатия
      var no = S.round + 1;
      rounds = rounds.filter(function (r) { return r.no < no; });
      rounds.push({ no: no, at: now });
      saveSettings_(db, { round: no, open: true, deadline: 0, rounds: rounds });
      audit_(db, 'admin', 'round:next', 'Начат новый раунд — № ' + no);
    } else if (action === 'prev') {
      if (S.round <= 1) return err_('no_round');
      if (inRound > 0) return err_('round_has_votes');
      rounds = rounds.filter(function (r) { return r.no < S.round; });
      saveSettings_(db, { round: S.round - 1, deadline: 0, rounds: rounds });
      audit_(db, 'admin', 'round:prev', 'Отмена пустого раунда — теперь № ' + db.S.round);
    } else return err_('bad_request');
    return { ok: true, round: db.S.round };
  });
}

function apiResults_(b) {
  return tx_(function (db, now) {
    var S = db.S;
    var action = String(b.action || '');
    var r = S.results;
    var active = S.stage === 'results' && r;
    var n = r ? r.steps.length : 0;
    var text = '';
    switch (action) {
      case 'start': {
        var snap = computeResults_(db, now);
        if (!snap.total) return err_('no_votes');
        saveSettings_(db, { open: false, stage: 'results', results: snap, reveal: 0, autoFrom: 0, deadline: 0 });
        text = 'Церемония: начата';
        break;
      }
      case 'next':
        if (!active) return err_('not_started');
        if (S.reveal >= n) return { ok: true, results: resultsView_(S, now) };
        saveSettings_(db, { reveal: S.reveal + 1, autoFrom: S.autoFrom ? now : 0 });
        text = 'Церемония: следующее место';
        break;
      case 'prev':
        if (!active) return err_('not_started');
        saveSettings_(db, { reveal: Math.max(0, S.reveal - 1), autoFrom: 0 });
        text = 'Церемония: шаг назад';
        break;
      case 'all':
        if (!active) return err_('not_started');
        saveSettings_(db, { reveal: n, autoFrom: 0 });
        text = 'Церемония: показаны все места';
        break;
      case 'auto':
        if (!active) return err_('not_started');
        saveSettings_(db, { autoFrom: !S.autoFrom && S.reveal < n ? now : 0 });
        text = db.S.autoFrom ? 'Церемония: автопоказ включён' : 'Церемония: автопоказ выключен';
        break;
      case 'stop':
        saveSettings_(db, { stage: 'vote', results: null, reveal: 0, autoFrom: 0 });
        text = 'Церемония: возврат к голосованию';
        break;
      default:
        return err_('bad_request');
    }
    audit_(db, 'admin', 'results:' + action, text + (action !== 'stop' && action !== 'start' ? ' (' + db.S.reveal + ')' : ''));
    return { ok: true, results: resultsView_(db.S, now) };
  });
}

function teamNames_(input, fallback) {
  var out = {};
  for (var i = 0; i < LANGS.length; i++) {
    var l = LANGS[i];
    var v = cleanText_(input && input[l], 40);
    if (v && !/^[A-Za-zА-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі0-9À-ɏ]/.test(v)) return null; // название начинается с буквы или цифры
    out[l] = v || (fallback && fallback[l]) || '';
  }
  if (!out.ru) return null;
  if (!out.kk) out.kk = out.ru;
  if (!out.en) out.en = out.ru;
  return out;
}

function apiTeams_(b) {
  return tx_(function (db) {
    var S = db.S;
    if (S.stage !== 'vote') return err_('results_active'); // во время церемонии список стран зафиксирован
    var action = String(b.action || '');
    var list = db.allTeams.slice();
    var byId = {};
    list.forEach(function (t) { byId[t.id] = t; });
    var active = db.teams;
    if (action === 'add') {
      if (active.length >= LIMITS.maxTeams) return err_('too_many');
      var flag = String(b.flag || '');
      if (FLAG_CODES.indexOf(flag) < 0) return err_('bad_flag');
      if (active.some(function (t) { return t.flag === flag; })) return err_('exists');
      var name = teamNames_(b.name, null);
      if (!name) return err_('bad_name');
      var id = flag;
      for (var k = 2; byId[id]; k++) id = flag + '-' + k;
      var used = {};
      active.forEach(function (t) { used[t.color.toUpperCase()] = true; });
      var color = COLOR_RE.test(String(b.color || '')) ? String(b.color).toUpperCase() : (PALETTE.filter(function (c) { return !used[c]; })[0] || PALETTE[active.length % PALETTE.length]);
      list.push({ id: id, flag: flag, color: color, name: name, active: true });
      writeTeams_(db, list);
      audit_(db, 'admin', 'team:add', 'Страна добавлена: ' + name.ru, { team: id });
    } else if (action === 'update') {
      var t = byId[String(b.id || '')];
      if (!t || !t.active) return err_('not_found');
      var nflag = b.flag == null ? t.flag : String(b.flag);
      if (FLAG_CODES.indexOf(nflag) < 0) return err_('bad_flag');
      if (nflag !== t.flag && active.some(function (x) { return x.flag === nflag; })) return err_('exists');
      var nname = teamNames_(b.name || t.name, t.name);
      if (!nname) return err_('bad_name');
      var ncolor = b.color == null ? t.color : String(b.color);
      if (!COLOR_RE.test(ncolor)) return err_('bad_color');
      list = list.map(function (x) { return x.id === t.id ? Object.assign({}, x, { flag: nflag, name: nname, color: ncolor.toUpperCase() }) : x; });
      writeTeams_(db, list);
      audit_(db, 'admin', 'team:update', 'Страна изменена: ' + nname.ru, { team: t.id });
    } else if (action === 'delete') {
      var d = byId[String(b.id || '')];
      if (!d || !d.active) return err_('not_found');
      if (active.length <= LIMITS.minTeams) return err_('too_few');
      if (db.votes.some(function (v) { return v.teamId === d.id; })) return err_('has_votes');
      writeTeams_(db, list.filter(function (x) { return x.id !== d.id; }));
      audit_(db, 'admin', 'team:delete', 'Страна удалена: ' + d.name.ru, { team: d.id });
    } else if (action === 'order') {
      var ids = Array.isArray(b.ids) ? b.ids.map(String) : [];
      var uniq = {};
      ids.forEach(function (x) { uniq[x] = true; });
      if (ids.length !== active.length || Object.keys(uniq).length !== ids.length || !ids.every(function (x) { return byId[x] && byId[x].active; })) return err_('bad_request');
      var ordered = ids.map(function (x) { return byId[x]; }).concat(list.filter(function (x) { return !x.active; }));
      writeTeams_(db, ordered);
      audit_(db, 'admin', 'team:order', 'Изменён порядок стран');
    } else return err_('bad_request');
    return { ok: true, teams: db.teams.map(function (x) { return { id: x.id, name: x.name, flag: x.flag, color: x.color }; }) };
  });
}

function forgetPerson_(db, pid) { db.removeKeys.push('pm:' + db.S.epoch + ':' + pid); }

// Ручной голос (организатор): существующему человеку или новому
function apiAdd_(b) {
  return tx_(function (db, now) {
    var S = db.S;
    if (S.stage !== 'vote') return err_('results_active');
    var team = null;
    db.teams.forEach(function (t) { if (t.id === String(b.teamId || '')) team = t; });
    if (!team) return err_('bad_request');
    var round = b.round == null ? S.round : b.round;
    if (Math.floor(round) !== round || round < 1 || round > S.round) return err_('bad_round');
    var person = null;
    var isNew = false;
    if (b.personId) {
      person = db.personById[String(b.personId)];
      if (!person) return err_('not_found');
    } else {
      var f = checkPerson_(b, S);
      if (f.error) return err_(f.error);
      db.people.forEach(function (p) { if (p.key === f.key && p.role === f.role && p.group === f.group) person = p; });
      if (!person) {
        person = { id: 'p_' + randomId_(12), name: f.name, key: f.key, role: f.role, group: f.group, at: now, dh: '', via: 'admin' };
        isNew = true;
      }
    }
    var mine = db.votesByPid[person.id] || [];
    if (mine.some(function (v) { return v.round === round; })) return err_('already');
    if (S.uniqueTeam && mine.some(function (v) { return v.teamId === team.id; })) return err_('team_used');
    if (S.maxPerTeam > 0 && db.votes.filter(function (v) { return v.teamId === team.id; }).length >= S.maxPerTeam) return err_('team_full');
    if (isNew) {
      appendRows_(db.shPeople, 'Participants', [[person.id, person.name, person.key, person.role, person.group, new Date(now), '', 'admin']]);
      db.people.push(person);
    }
    var no = db.votes.reduce(function (m, v) { return Math.max(m, v.no); }, 0) + 1;
    var vote = { id: 'v_' + randomId_(12), pid: person.id, round: round, teamId: team.id, no: no, via: 'admin', at: now, rid: 'admin_' + randomId_(12) };
    appendRows_(db.shVotes, 'Votes', [[vote.id, vote.pid, vote.round, vote.teamId, vote.no, 'admin', new Date(now), vote.rid]]);
    db.votes.push(vote);
    reindex_(db);
    db.changed = true;
    forgetPerson_(db, person.id);
    audit_(db, 'admin', 'vote:add', 'Голос добавлен вручную: №' + no + ' ' + person.name + ' — ' + team.name.ru + ' · раунд ' + round, { vote: vote.id, person: person.id });
    return { ok: true, vote: votePublic_(vote) };
  });
}

function apiMove_(b) {
  return tx_(function (db) {
    var S = db.S;
    if (S.stage !== 'vote') return err_('results_active');
    var team = null;
    db.teams.forEach(function (t) { if (t.id === String(b.teamId || '')) team = t; });
    if (!team) return err_('bad_request');
    var v = null;
    db.votes.forEach(function (x) { if (x.id === String(b.id || '')) v = x; });
    if (!v) return err_('not_found');
    if (v.teamId === team.id) return { ok: true };
    if (S.uniqueTeam && (db.votesByPid[v.pid] || []).some(function (x) { return x.id !== v.id && x.teamId === team.id; })) return err_('team_used');
    var from = v.teamId;
    db.shVotes.getRange(v.row, 4).setValue(team.id);
    v.teamId = team.id;
    db.changed = true;
    forgetPerson_(db, v.pid);
    var p = db.personById[v.pid];
    audit_(db, 'admin', 'vote:move', 'Изменён голос №' + v.no + ': ' + (p ? p.name : '') + ' — ' + teamNameRu_(db, from) + ' → ' + team.name.ru + ' · раунд ' + v.round, { vote: v.id, from: from, to: team.id });
    return { ok: true };
  });
}

function apiRemove_(b) {
  return tx_(function (db) {
    if (db.S.stage !== 'vote') return err_('results_active');
    var v = null;
    db.votes.forEach(function (x) { if (x.id === String(b.id || '')) v = x; });
    if (!v) return err_('not_found');
    var p = db.personById[v.pid];
    deleteRows_(db.shVotes, [v.row]);
    var left = (db.votesByPid[v.pid] || []).filter(function (x) { return x.id !== v.id; });
    // у человека не осталось голосов — удаляем и его (можно будет зарегистрироваться заново)
    if (!left.length && p) deleteRows_(db.shPeople, [p.row]);
    db.votes = db.votes.filter(function (x) { return x.id !== v.id; });
    if (!left.length && p) db.people = db.people.filter(function (x) { return x.id !== p.id; });
    reindex_(db);
    db.changed = true;
    forgetPerson_(db, v.pid);
    audit_(db, 'admin', 'vote:remove', 'Удалён голос №' + v.no + ': ' + (p ? p.name : '') + ' — ' + teamNameRu_(db, v.teamId) + ' · раунд ' + v.round, { vote: v.id, person: v.pid });
    return { ok: true };
  });
}

function apiPerson_(b) {
  return tx_(function (db) {
    var S = db.S;
    if (S.stage !== 'vote') return err_('results_active');
    var p = db.personById[String(b.id || '')];
    if (!p) return err_('not_found');
    if (b.action === 'delete') {
      var vs = db.votesByPid[p.id] || [];
      deleteRows_(db.shVotes, vs.map(function (v) { return v.row; }));
      deleteRows_(db.shPeople, [p.row]);
      db.votes = db.votes.filter(function (v) { return v.pid !== p.id; });
      db.people = db.people.filter(function (x) { return x.id !== p.id; });
      reindex_(db);
      db.changed = true;
      forgetPerson_(db, p.id);
      audit_(db, 'admin', 'person:delete', 'Удалён участник: ' + p.name + ' (голосов: ' + vs.length + ')', { person: p.id, votes: vs.map(function (v) { return v.id; }) });
      return { ok: true };
    }
    if (b.action !== 'update') return err_('bad_request');
    var f = checkPerson_(b, S);
    if (f.error) return err_(f.error);
    var clash = db.people.some(function (x) { return x.id !== p.id && x.key === f.key && x.role === f.role && x.group === f.group; });
    if (clash) return err_('name_taken');
    db.shPeople.getRange(p.row, 2, 1, 4).setValues([[f.name, f.key, f.role, f.group]]);
    var from = p.name;
    p.name = f.name;
    p.key = f.key;
    p.role = f.role;
    p.group = f.group;
    db.changed = true;
    forgetPerson_(db, p.id);
    audit_(db, 'admin', 'person:update', 'Исправлено имя: ' + from + ' → ' + f.name + (f.group ? ' (' + f.group + ')' : ''), { person: p.id });
    return { ok: true, person: { id: p.id, name: p.name, role: p.role, group: p.group } };
  });
}

// Сброс тестовых голосов: участники и голоса копируются в листы «Архив …», затем очищаются.
// Страны, настройки и журнал остаются.
function apiReset_(b) {
  if (b.confirm !== 'СБРОС') return err_('confirm');
  return tx_(function (db, now) {
    var stamp = stamp_(now);
    var archived = 0;
    [['Participants', db.shPeople, 'Участники'], ['Votes', db.shVotes, 'Голоса']].forEach(function (x) {
      var last = x[1].getLastRow();
      if (last < 2) return;
      var copy = x[1].copyTo(db.ss);
      copy.setName('Архив ' + stamp + ' · ' + x[2]);
      x[1].getRange(2, 1, last - 1, SCHEMA[x[0]].length).clearContent();
      archived += last - 1;
    });
    saveSettings_(db, {
      open: true, stage: 'vote', round: 1, results: null, reveal: 0, autoFrom: 0, deadline: 0,
      rounds: [{ no: 1, at: now }], epoch: randomId_(10),
    });
    var n = db.votes.length;
    db.votes = [];
    db.people = [];
    reindex_(db);
    db.changed = true;
    audit_(db, 'admin', 'reset', 'Сброс: голосов перенесено в архив — ' + n + (archived ? ' (листы «Архив ' + stamp + '»)' : ''));
    return { ok: true };
  });
}

/* Данные для файла Excel / CSV (файл собирается в браузере администратора) */
function apiExport_() {
  var db = loadDb_(true);
  var log = readLog_(db.ss, 5000);
  logLater_('admin', 'export', 'Скачан файл Excel / CSV');
  return {
    ok: true, tz: tz_(), round: db.S.round,
    teams: db.allTeams.map(function (t) { return { id: t.id, flag: t.flag, name: t.name, active: t.active }; }),
    people: db.people.map(function (p) { return [p.id, p.name, p.role, p.group, p.via, p.at]; }),
    votes: db.votes.map(function (v) { return [v.id, v.pid, v.round, v.teamId, v.no, v.via, v.at]; }),
    rounds: db.S.rounds,
    log: log.map(function (e) { return [e.at, e.text]; }),
  };
}

/* ═════════════════════════ 14. Настройка (запускать вручную из редактора) ═════════════════════════ */

/**
 * Создаёт недостающие листы и настройки, проверяет структуру, ключи и пароль.
 * Повторный запуск безопасен: существующие данные не меняются и не удаляются.
 */
function setup() {
  freshProps_();
  var out = withLock_(function () { return setupImpl_(false); }, 30000);
  Logger.log(out.join('\n'));
  return out;
}
/** Только проверка: ничего не создаёт и не меняет. */
function checkSetup() {
  freshProps_();
  var out = setupImpl_(true);
  Logger.log(out.join('\n'));
  return out;
}
/** Завершить все входы администратора (например, после смены пароля или потери ноутбука). */
function logoutAllAdmins() {
  freshProps_();
  props_().setProperty('SESSION_EPOCH', randomId_(8));
  Logger.log('Все входы администратора завершены. Войдите в админ-панель заново.');
}
/** Снять блокировку входа после множества неверных паролей (иначе она снимается сама через 10 минут). */
function unlockAdminLogin() {
  cache_().removeAll(['lf:all', 'lf:anon']);
  Logger.log('Блокировка входа снята. Если вход всё равно не работает с вашего ноутбука — подождите 10 минут.');
}

/* ─── Меню в Google Таблице: настройка без «Свойств скрипта» ───
   Появляется, если код вставлен через «Расширения → Apps Script» этой таблицы
   (после сохранения кода обновите вкладку таблицы). */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('🗳 Голосование')
    .addItem('Настроить и задать пароль', 'menuSetup')
    .addItem('Сменить пароль организатора', 'menuPassword')
    .addSeparator()
    .addItem('Проверить настройку', 'menuCheck')
    .addItem('Завершить все входы организатора', 'menuLogoutAll')
    .addItem('Снять блокировку входа', 'menuUnlock')
    .addToUi();
}
var DEPLOY_HINT_ = 'Последний шаг — опубликовать сервер:\n' +
  '1) Расширения → Apps Script → кнопка «Начать развертывание» → «Новое развертывание».\n' +
  '2) Шестерёнка → «Веб-приложение». Запуск от имени: «Я». Кто имеет доступ: «Все».\n' +
  '3) «Начать развертывание» → скопируйте URL веб-приложения (заканчивается на /exec)\n' +
  '   и вставьте его в docs/assets/js/config.js → apiUrl (или пришлите тому, кто ведёт сайт).';
function menuSetup() {
  var ui = SpreadsheetApp.getUi();
  freshProps_();
  if (!prop_('ADMIN_PASSWORD_HASH') && !prop_('ADMIN_PASSWORD')) {
    if (!askPassword_(ui, 'Придумайте пароль для панели организатора')) return;
  }
  var out = setup();
  var bad = out.filter(function (x) { return x.charAt(0) === '✗'; });
  ui.alert(bad.length ? 'Настройка: есть замечания' : 'Готово: таблица настроена',
    out.join('\n') + (bad.length ? '' : '\n\n' + DEPLOY_HINT_), ui.ButtonSet.OK);
}
function menuPassword() {
  var ui = SpreadsheetApp.getUi();
  freshProps_();
  if (askPassword_(ui, 'Новый пароль организатора')) {
    ui.alert('Пароль изменён', 'Все прежние входы завершены: экран (если он только после входа) и панель попросят войти заново.', ui.ButtonSet.OK);
  }
}
function menuCheck() {
  var ui = SpreadsheetApp.getUi();
  ui.alert('Проверка настройки', checkSetup().join('\n'), ui.ButtonSet.OK);
}
function menuLogoutAll() {
  var ui = SpreadsheetApp.getUi();
  logoutAllAdmins();
  ui.alert('Готово', 'Все входы организатора завершены.', ui.ButtonSet.OK);
}
function menuUnlock() {
  var ui = SpreadsheetApp.getUi();
  unlockAdminLogin();
  ui.alert('Готово', 'Блокировка входа снята.', ui.ButtonSet.OK);
}
// Спрашивает пароль дважды. В таблицу и журнал пароль не попадает — только хеш в свойствах скрипта.
function askPassword_(ui, title) {
  var hint = 'Не короче 8 символов. Он хранится только в виде хеша в свойствах скрипта.\n' +
    'Окно показывает символы при вводе — убедитесь, что экран никто не видит.';
  var r = ui.prompt(title, hint, ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return false;
  var pw = String(r.getResponseText() || '');
  if (pw.length < 8) { ui.alert('Пароль короче 8 символов', 'Запустите пункт меню ещё раз и придумайте пароль длиннее.', ui.ButtonSet.OK); return false; }
  if (pw.length > 200) { ui.alert('Слишком длинный пароль', 'Не больше 200 символов.', ui.ButtonSet.OK); return false; }
  var r2 = ui.prompt('Повторите пароль', 'Введите тот же пароль ещё раз.', ui.ButtonSet.OK_CANCEL);
  if (r2.getSelectedButton() !== ui.Button.OK) return false;
  if (String(r2.getResponseText() || '') !== pw) { ui.alert('Пароли не совпали', 'Запустите пункт меню ещё раз.', ui.ButtonSet.OK); return false; }
  withLock_(function () {
    freshProps_();
    storeAdminPassword_(pw);
    try {
      var a = openSs_().getSheetByName('AuditLog');
      if (a) a.appendRow([new Date(), 'owner', 'password', 'Пароль организатора изменён (меню таблицы), прежние входы завершены', '']);
    } catch (e) { /* таблица ещё не настроена — журнал появится после setup() */ }
    return null;
  }, 30000);
  return true;
}

function setupImpl_(dry) {
  var log = [];
  var p = props_();
  // 1. Ключ подписи
  if (prop_('SECRET_KEY').length < 32) {
    if (dry) log.push('✗ SECRET_KEY не задан (будет создан функцией setup)');
    else { p.setProperty('SECRET_KEY', randomId_(43)); log.push('✓ Создан SECRET_KEY (ключ подписи QR-кодов и входов)'); }
  } else log.push('✓ SECRET_KEY есть');
  if (!prop_('SESSION_EPOCH') && !dry) p.setProperty('SESSION_EPOCH', randomId_(8));

  // 2. Таблица и структура листов: сначала проверяем ВСЁ, ничего не меняя
  var ss = openSs_();
  log.push('✓ Таблица открыта: «' + ss.getName() + '»');
  // скрипт создан из таблицы (Расширения → Apps Script): запоминаем её, SPREADSHEET_ID вручную не нужен
  if (!prop_('SPREADSHEET_ID').trim() && !dry) p.setProperty('SPREADSHEET_ID', ss.getId());
  var problems = [];
  var missing = [];
  Object.keys(SCHEMA).forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (!sh) { missing.push(name); return; }
    if (sh.getLastRow() === 0 && sh.getLastColumn() === 0) { missing.push(name); return; }
    var header = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), SCHEMA[name].length)).getValues()[0];
    var bad = headerProblem_(name, header);
    if (bad) problems.push(bad);
  });
  if (problems.length) {
    throw new Error('СТРУКТУРА ТАБЛИЦЫ НЕ СОВПАДАЕТ — ничего не изменено, данные не тронуты.\n' + problems.join('\n') +
      '\nИсправьте заголовки вручную (или переименуйте лист, и setup() создаст новый).');
  }
  if (dry) {
    if (missing.length) log.push('✗ Нет листов: ' + missing.join(', '));
    else log.push('✓ Все листы на месте, заголовки верные');
  } else {
    missing.forEach(function (name) {
      var sh = ss.getSheetByName(name) || ss.insertSheet(name);
      var cols = SCHEMA[name].length;
      sh.getRange(1, 1, 1, cols).setValues([SCHEMA[name]]).setFontWeight('bold');
      sh.setFrozenRows(1);
      var rows = Math.max(1, sh.getMaxRows() - 1);
      sh.getRange(2, 1, rows, cols).setNumberFormats(
        Array.apply(null, Array(rows)).map(function () { return FORMATS[name]; })
      );
      log.push('✓ Создан лист «' + name + '»');
    });
    if (!missing.length) log.push('✓ Все листы на месте, заголовки верные');
  }

  // 3. Настройки: добавляем только недостающие ключи
  var shS = ss.getSheetByName('Settings');
  if (shS) {
    var have = {};
    var vals = shS.getDataRange().getValues().slice(1);
    vals.forEach(function (r) { if (str_(r[0])) have[str_(r[0])] = str_(r[1]); });
    var now = Date.now();
    var add = [];
    SETTINGS.forEach(function (d) {
      if (Object.prototype.hasOwnProperty.call(have, d[0])) return;
      var v = d[1];
      if (d[0] === 'rounds') v = JSON.stringify([{ no: 1, at: now }]);
      if (d[0] === 'data_epoch') v = randomId_(10);
      add.push([d[0], v, new Date(now), d[2]]);
    });
    if (add.length && !dry) { appendRows_(shS, 'Settings', add); log.push('✓ Добавлены настройки: ' + add.map(function (r) { return r[0]; }).join(', ')); }
    else if (add.length) log.push('✗ Не хватает настроек: ' + add.map(function (r) { return r[0]; }).join(', '));
    if (have.data_epoch === '' && !dry) {
      var db0 = loadDb_(false);
      saveSettings_(db0, { epoch: randomId_(10) });
    }
  }

  // 4. Страны: только если лист пустой
  var shT = ss.getSheetByName('Teams');
  if (shT && shT.getLastRow() < 2) {
    if (dry) log.push('✗ Список стран пуст (setup добавит 10 стран по умолчанию)');
    else {
      appendRows_(shT, 'Teams', DEFAULT_TEAMS.map(function (t, i) { return [t[0], t[1], t[2], t[3], t[4], t[5], i + 1, 'TRUE']; }));
      log.push('✓ Добавлены страны по умолчанию: ' + DEFAULT_TEAMS.length);
    }
  }

  // 5. Пароль администратора
  if (prop_('ADMIN_PASSWORD')) {
    if (dry) log.push('… ADMIN_PASSWORD задан и будет превращён в хеш при запуске setup()');
    else { applyAdminPassword_(); log.push('✓ Пароль администратора сохранён как хеш, открытый текст ADMIN_PASSWORD удалён, прежние входы завершены'); }
  }
  if (prop_('ADMIN_PASSWORD_HASH')) log.push('✓ Пароль администратора задан');
  else if (!prop_('ADMIN_PASSWORD')) log.push('✗ ПАРОЛЬ НЕ ЗАДАН: в таблице откройте меню «🗳 Голосование» → «Настроить и задать пароль» (или добавьте свойство скрипта ADMIN_PASSWORD и запустите setup() ещё раз)');

  if (!dry) {
    cacheRemove_(['pub1']);
    var a = ss.getSheetByName('AuditLog');
    if (a) a.appendRow([new Date(), 'owner', 'setup', 'Запущена настройка setup() (версия ' + APP_VERSION + ')', '']);
  }
  return log;
}
