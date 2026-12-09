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
const KEY = secrets.key;
const ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || '').trim() || secrets.adminPassword;

function hmac(data) {
  return crypto.createHmac('sha256', KEY).update(data).digest();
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

/* ── Ротация QR-ключа ── */
const QR_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
function qrKeyForWindow(win) {
  const h = hmac('qr:' + win);
  let out = '';
  for (let i = 0; i < 7; i++) out += QR_ALPHABET[h[i] % QR_ALPHABET.length];
  return out;
}
function currentWindow(periodSec) {
  return Math.floor(Date.now() / (periodSec * 1000));
}
function isValidQrKey(key, periodSec) {
  if (typeof key !== 'string' || !/^[a-z0-9]{7}$/.test(key)) return false;
  const w = currentWindow(periodSec);
  // текущий и предыдущий период (сравниваем оба, без раннего выхода)
  const a = safeEqual(key, qrKeyForWindow(w));
  const b = safeEqual(key, qrKeyForWindow(w - 1));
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
  ADMIN_PASSWORD, randomId, sha256, safeEqual, sign, verify,
  qrKeyForWindow, currentWindow, isValidQrKey, parseCookies, cookieString, appendCookie, RateLimiter,
};
