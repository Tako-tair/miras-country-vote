'use strict';
const crypto = require('crypto');

const db = require('./db');

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(str) {
  return Buffer.from(String(str).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}
function randomId(bytes = 16) {
  return b64url(crypto.randomBytes(bytes));
}
function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest('hex');
}
function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) {
    // всё равно сравниваем, чтобы время не зависело от длины
    crypto.timingSafeEqual(ba, ba);
    return false;
  }
  return crypto.timingSafeEqual(ba, bb);
}

/* ── Секреты: ключ подписи и пароль администратора (хранятся в базе) ── */
function loadSecrets() {
  let key = db.getMeta('key');
  let adminPassword = db.getMeta('adminPassword');
  if (!key || key.length < 32) { key = randomId(32); db.setMeta('key', key); }
  if (!adminPassword) {
    // читаемый пароль без похожих символов
    const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
    adminPassword = Array.from(crypto.randomBytes(10), (b) => abc[b % abc.length]).join('');
    db.setMeta('adminPassword', adminPassword);
  }
  return { key, adminPassword };
}
const secrets = loadSecrets();
// SECRET_KEY из переменной окружения: ключ не меняется, даже если хостинг стёр базу
// (тогда телефоны, cookie и копия данных на экране остаются действительными).
const ENV_KEY = (process.env.SECRET_KEY || '').trim();
const KEY = ENV_KEY.length >= 32 ? ENV_KEY : secrets.key;
const ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || '').trim() || secrets.adminPassword;

function hmac(data) {
  return crypto.createHmac('sha256', KEY).update(data).digest();
}

/* ── Зашифрованная копия данных: экран хранит её, но прочитать не может (интрига) ── */
const zlib = require('zlib');
const SEAL_KEY = crypto.createHash('sha256').update('seal:' + KEY).digest();
function seal(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', SEAL_KEY, iv);
  const ct = Buffer.concat([c.update(zlib.deflateRawSync(Buffer.from(JSON.stringify(obj)))), c.final()]);
  return b64url(Buffer.concat([iv, c.getAuthTag(), ct]));
}
function unseal(str) {
  try {
    const buf = fromB64url(str);
    if (buf.length < 29) return null;
    const d = crypto.createDecipheriv('aes-256-gcm', SEAL_KEY, buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    const raw = Buffer.concat([d.update(buf.subarray(28)), d.final()]);
    return JSON.parse(zlib.inflateRawSync(raw, { maxOutputLength: 32 * 1024 * 1024 }).toString('utf8'));
  } catch (_) {
    return null;
  }
}

/* ── Подписанные токены (для cookie и квитанций) ── */
function sign(payload) {
  const body = b64url(JSON.stringify(payload));
  return body + '.' + b64url(hmac('tok:' + body));
}
function verify(token, type) {
  if (typeof token !== 'string' || token.length > 600) return null;
  const i = token.indexOf('.');
  if (i < 1) return null;
  const body = token.slice(0, i);
  const sig = token.slice(i + 1);
  if (!safeEqual(sig, b64url(hmac('tok:' + body)))) return null;
  let p;
  try { p = JSON.parse(fromB64url(body).toString('utf8')); } catch (_) { return null; }
  if (!p || typeof p !== 'object') return null;
  if (type && p.t !== type) return null;
  if (p.exp && Date.now() > p.exp) return null;
  return p;
}

/* ── Ротация QR-ключа ──
 * Ключ зависит от минуты и от номера раунда: в новом раунде старые QR-коды сразу перестают работать. */
const QR_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
function qrKeyForWindow(win, round = 1) {
  const h = hmac(`qr:${round}:${win}`);
  let out = '';
  for (let i = 0; i < 7; i++) out += QR_ALPHABET[h[i] % QR_ALPHABET.length];
  return out;
}
function currentWindow(periodSec) {
  return Math.floor(Date.now() / (periodSec * 1000));
}
function isValidQrKey(key, periodSec, round = 1) {
  if (typeof key !== 'string' || !/^[a-z0-9]{7}$/.test(key)) return false;
  const w = currentWindow(periodSec);
  // текущий и предыдущий период (сравниваем оба, без раннего выхода)
  const a = safeEqual(key, qrKeyForWindow(w, round));
  const b = safeEqual(key, qrKeyForWindow(w - 1, round));
  return a || b;
}

/* ── Cookies ── */
function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (!k || k in out) continue;
    try { out[k] = decodeURIComponent(v); } catch (_) { out[k] = v; }
  }
  return out;
}
function cookieString(name, value, { maxAge, secure, sameSite = 'Lax', httpOnly = true } = {}) {
  let c = `${name}=${encodeURIComponent(value)}; Path=/; SameSite=${sameSite}`;
  if (httpOnly) c += '; HttpOnly';
  if (secure) c += '; Secure';
  if (maxAge != null) c += `; Max-Age=${Math.floor(maxAge)}`;
  return c;
}
function appendCookie(res, str) {
  const prev = res.getHeader('Set-Cookie');
  if (!prev) res.setHeader('Set-Cookie', [str]);
  else res.setHeader('Set-Cookie', [].concat(prev, str));
}

/* ── Ограничение частоты запросов (скользящее окно в памяти) ── */
class RateLimiter {
  constructor() {
    this.hits = new Map();
    setInterval(() => this.cleanup(), 60 * 1000).unref();
  }
  // true — можно, false — превышен лимит
  take(key, limit, windowMs) {
    const now = Date.now();
    let arr = this.hits.get(key);
    if (!arr) { arr = []; this.hits.set(key, arr); }
    while (arr.length && arr[0] <= now - windowMs) arr.shift();
    if (arr.length >= limit) return false;
    arr.push(now);
    return true;
  }
  clear(key) { this.hits.delete(key); }
  cleanup() {
    const now = Date.now();
    for (const [k, arr] of this.hits) {
      if (!arr.length || arr[arr.length - 1] < now - 15 * 60 * 1000) this.hits.delete(k);
    }
  }
}

module.exports = {
  ADMIN_PASSWORD, randomId, sha256, safeEqual, sign, verify, seal, unseal,
  qrKeyForWindow, currentWindow, isValidQrKey, parseCookies, cookieString, appendCookie, RateLimiter,
};
