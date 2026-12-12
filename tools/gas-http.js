'use strict';
/*
 * Локальная имитация опубликованного веб-приложения Apps Script + статический сайт (как GitHub Pages).
 * Только для проверок на компьютере разработчика.
 *
 *   POST/GET  http://localhost:<api>/macros/s/<id>/exec
 *       → выполняется doPost/doGet из apps-script/*.gs (в нескольких процессах параллельно,
 *         с настоящей блокировкой LockService между ними)
 *       → ответ 302 на ДРУГОЙ адрес http://127.0.0.1:<echo>/macros/echo?user_content_key=…
 *         (так делает Google: script.google.com → script.googleusercontent.com)
 *   GET  http://127.0.0.1:<echo>/macros/echo?... → JSON + Access-Control-Allow-Origin: *
 *   OPTIONS → 405 без CORS-заголовков (как у Apps Script: предварительные запросы не поддерживаются)
 *   /macros/s/NOACCESS/exec → 302 на страницу входа без CORS (так выглядит доступ не «Все»)
 *
 *   Сайт: http://127.0.0.1:<site>/ — файлы из docs/, в assets/js/config.js подставляется адрес API.
 *
 * Запуск вручную:  node tools/gas-http.js  (адреса печатаются в консоль)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { fork } = require('child_process');

const ROOT = path.join(__dirname, '..');

/* ───────────── процесс-исполнитель ───────────── */
if (process.argv[2] === '--worker') {
  const emu = require('./gas-emulator').create({ dir: process.argv[3], latency: Number(process.argv[4] || 0), maxSleep: 50 });
  process.on('message', (m) => {
    let out;
    try {
      if (m.kind === 'post') {
        const o = emu.ctx.doPost({ postData: { contents: m.body, length: m.body.length, type: 'text/plain' }, parameter: m.params || {}, parameters: {} });
        out = { content: o.getContent(), mime: o.getMimeType() };
      } else {
        const o = emu.ctx.doGet({ parameter: m.params || {}, parameters: {} });
        out = { content: o.getContent(), mime: o.getMimeType() };
      }
    } catch (e) {
      // так выглядит необработанная ошибка Apps Script: HTML-страница, а не JSON
      out = { content: '<!DOCTYPE html><html><body>Error: ' + String(e && e.message) + '</body></html>', mime: 'text/html', crash: true };
    }
    process.send({ id: m.id, out });
  });
  return;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function listen(server, port) {
  return new Promise((res, rej) => { server.once('error', rej); server.listen(port || 0, '127.0.0.1', () => res(server.address().port)); });
}

async function start(opts = {}) {
  const dir = opts.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'gasemu-'));
  const workersN = opts.workers || 4;
  const emu = require('./gas-emulator').create({ dir, maxSleep: 50 });
  // таблица и свойства скрипта (как шаги A–C инструкции)
  let meta = {};
  const metaFile = path.join(dir, 'meta.json');
  if (fs.existsSync(metaFile)) meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  if (!meta.ssId) {
    meta.ssId = emu.newSpreadsheet('Голосование (тест)').getId();
    fs.writeFileSync(metaFile, JSON.stringify(meta));
    emu.setProps({ SPREADSHEET_ID: meta.ssId, ADMIN_PASSWORD: opts.password || 'test-password-1' });
    if (opts.setup !== false) emu.run('setup');
  }

  const workers = [];
  const idle = [];
  const queue = [];
  const pending = new Map();
  let seq = 0;
  for (let i = 0; i < workersN; i++) {
    const w = fork(__filename, ['--worker', dir, String(opts.latency || 0)], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    w.on('message', (m) => {
      const cb = pending.get(m.id);
      pending.delete(m.id);
      idle.push(w);
      pump();
      if (cb) cb(m.out);
    });
    workers.push(w);
    idle.push(w);
  }
  function pump() {
    while (idle.length && queue.length) {
      const w = idle.shift();
      const job = queue.shift();
      pending.set(job.msg.id, job.cb);
      w.send(job.msg);
    }
  }
  function run(kind, body, params) {
    return new Promise((resolve) => { queue.push({ msg: { id: ++seq, kind, body, params }, cb: resolve }); pump(); });
  }

  const echoStore = new Map();
  const stats = { post: 0, get: 0, options: 0, echo: 0 };
  let echoPort = 0;
  const cors = { 'Access-Control-Allow-Origin': '*' };

  const echo = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/macros/echo') {
      stats.echo++;
      const item = echoStore.get(u.searchParams.get('user_content_key'));
      if (!item) { res.writeHead(404, Object.assign({ 'Content-Type': 'text/html' }, cors)); return res.end('Not found'); }
      res.writeHead(200, Object.assign({ 'Content-Type': (item.mime || 'application/json') + '; charset=utf-8', 'Cache-Control': 'no-cache, no-store' }, item.crash ? {} : cors));
      return res.end(item.content);
    }
    if (u.pathname === '/accounts/login') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>Sign in</html>'); }
    res.writeHead(404); res.end();
  });
  echoPort = await listen(echo, opts.echoPort);

  const api = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (req.method === 'OPTIONS') { stats.options++; res.writeHead(405, { 'Content-Type': 'text/html' }); return res.end('Method not allowed'); }
    const m = /^\/macros\/s\/([^/]+)\/exec$/.exec(u.pathname);
    if (!m) { res.writeHead(404); return res.end(); }
    if (m[1] === 'NOACCESS') {
      res.writeHead(302, { Location: `http://127.0.0.1:${echoPort}/accounts/login` });
      return res.end();
    }
    const params = Object.fromEntries(u.searchParams);
    const done = (out) => {
      const key = crypto.randomBytes(16).toString('hex');
      echoStore.set(key, out);
      setTimeout(() => echoStore.delete(key), 120000).unref();
      res.writeHead(302, Object.assign({ Location: `http://127.0.0.1:${echoPort}/macros/echo?user_content_key=${key}&lib=emu` }, cors));
      res.end();
    };
    if (req.method === 'GET') { stats.get++; return run('get', null, params).then(done); }
    if (req.method === 'POST') {
      stats.post++;
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        stats.lastContentType = req.headers['content-type'];
        stats.lastCookie = req.headers.cookie || null;
        run('post', body, params).then(done);
      });
      return undefined;
    }
    res.writeHead(405); return res.end();
  });
  const apiPort = await listen(api, opts.apiPort);
  const apiUrl = `http://localhost:${apiPort}/macros/s/EMULATED/exec`;

  let site = null;
  let sitePort = 0;
  if (opts.site !== false) {
    const docRoot = opts.root || path.join(ROOT, 'docs');
    site = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      let p = decodeURIComponent(u.pathname);
      if (p.endsWith('/')) p += 'index.html';
      const file = path.normalize(path.join(docRoot, p));
      if (!file.startsWith(docRoot)) { res.writeHead(403); return res.end(); }
      fs.readFile(file, (e, buf) => {
        if (e) { res.writeHead(404, { 'Content-Type': 'text/html' }); return res.end('404'); }
        if (p === '/assets/js/config.js') buf = Buffer.concat([buf, Buffer.from(`\n;window.MCV_CONFIG.apiUrl = ${JSON.stringify(opts.siteApiUrl || apiUrl)};\n`)]);
        // CSP страниц разрешает связь только с Apps Script; здесь вместо Google — локальная имитация
        if (file.endsWith('.html')) {
          buf = Buffer.from(buf.toString('utf8').replace('https://script.google.com https://script.googleusercontent.com',
            `http://localhost:${apiPort} http://127.0.0.1:${echoPort}`));
        }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
        res.end(buf);
      });
      return undefined;
    });
    sitePort = await listen(site, opts.sitePort);
  }

  return {
    dir, ssId: meta.ssId, emu, stats, apiUrl, apiPort, echoPort,
    siteUrl: site ? `http://127.0.0.1:${sitePort}/` : null,
    noAccessUrl: `http://localhost:${apiPort}/macros/s/NOACCESS/exec`,
    close() {
      workers.forEach((w) => w.kill());
      echo.close(); api.close(); if (site) site.close();
    },
  };
}

module.exports = { start };

if (require.main === module) {
  start({ apiPort: Number(process.env.API_PORT) || 8790, echoPort: Number(process.env.ECHO_PORT) || 8791, sitePort: Number(process.env.SITE_PORT) || 8780, dir: process.env.STATE_DIR })
    .then((s) => {
      console.log('API (имитация Apps Script):', s.apiUrl);
      console.log('Сайт (имитация GitHub Pages):', s.siteUrl);
      console.log('Пароль администратора: test-password-1');
      console.log('Данные:', s.dir);
    });
}
