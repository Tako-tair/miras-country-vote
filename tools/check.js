'use strict';
/*
 * Быстрая проверка перед публикацией:
 *   1) синтаксис всех JavaScript-файлов (сайт docs/, Apps Script, тесты, инструменты, версия на Node.js);
 *   2) JSON-файлы читаются;
 *   3) в публичных файлах сайта (docs/) нет секретов и ссылок на Google Таблицу;
 *   4) анимации сайта не тормозят: только transform и opacity, без размытия фона и наложения.
 * Запуск: node tools/check.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
let bad = 0;
let checked = 0;
const fail = (file, msg) => { bad++; console.log(`✗ ${path.relative(ROOT, file)}: ${msg}`); };

function walk(dir, ext, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, ext, out);
    else if (ext.some((x) => e.name.endsWith(x))) out.push(p);
  }
  return out;
}

// 1. синтаксис: файл компилируется, но не выполняется
const js = [
  ...walk(path.join(ROOT, 'docs'), ['.js']),
  ...walk(path.join(ROOT, 'apps-script'), ['.gs', '.js']),
  ...walk(path.join(ROOT, 'tests'), ['.js']),
  ...walk(path.join(ROOT, 'tools'), ['.js']),
  ...walk(path.join(ROOT, 'lib'), ['.js']),
  ...walk(path.join(ROOT, 'public'), ['.js']),
  path.join(ROOT, 'server.js'),
  path.join(ROOT, 'config.js'),
].filter((f) => fs.existsSync(f));
for (const f of js) {
  checked++;
  let src = fs.readFileSync(f, 'utf8');
  if (src.startsWith('#!')) src = '//' + src;
  try {
    // CommonJS-обёртка позволяет «return» на верхнем уровне (как в модулях Node)
    new vm.Script(f.endsWith('.gs') ? src : `(function (exports, require, module, __filename, __dirname) {${src}\n})`, { filename: f });
  } catch (e) {
    fail(f, e.message);
  }
}

// 2. JSON
for (const f of [...walk(path.join(ROOT, 'apps-script'), ['.json']), ...walk(path.join(ROOT, 'docs'), ['.json']), path.join(ROOT, 'package.json')]) {
  checked++;
  try { JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { fail(f, 'JSON: ' + e.message); }
}
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps-script', 'appsscript.json'), 'utf8'));
if (!manifest.webapp || manifest.webapp.executeAs !== 'USER_DEPLOYING' || manifest.webapp.access !== 'ANYONE_ANONYMOUS') {
  fail(path.join(ROOT, 'apps-script', 'appsscript.json'), 'веб-приложение должно выполняться от имени владельца и быть доступно «Все»');
}
// разрешено только: таблицы и окна меню таблицы (пароль организатора задаётся из меню)
const SCOPES_OK = ['https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/script.container.ui'];
if ((manifest.oauthScopes || []).some((s) => !SCOPES_OK.includes(s))) {
  fail(path.join(ROOT, 'apps-script', 'appsscript.json'), 'лишние разрешения: нужен только доступ к таблицам и окнам меню');
}

// 3. публичный сайт: ничего секретного
const PUBLIC_RULES = [
  [/docs\.google\.com\/spreadsheets/i, 'ссылка на Google Таблицу'],
  [/SECRET_KEY\s*[:=]\s*['"][^'"]+['"]/, 'значение SECRET_KEY'],
  [/ADMIN_PASSWORD\s*[:=]\s*['"][^'"]+['"]/, 'значение ADMIN_PASSWORD'],
  [/SPREADSHEET_ID\s*[:=]\s*['"][^'"]+['"]/, 'значение SPREADSHEET_ID'],
  [/pbkdf2-sha256\$\d+\$/, 'хеш пароля'],
  [/\b1[A-Za-z0-9_-]{43}\b/, 'похоже на ID Google Таблицы'],
  [/AIza[0-9A-Za-z_-]{35}/, 'ключ Google API'],
];
for (const f of walk(path.join(ROOT, 'docs'), ['.js', '.html', '.json', '.css'])) {
  if (f.endsWith('qrcode.js')) continue; // собранная библиотека
  const src = fs.readFileSync(f, 'utf8');
  for (const [re, what] of PUBLIC_RULES) if (re.test(src)) fail(f, 'в публичном файле: ' + what);
  if (f.endsWith('.html') && !/Content-Security-Policy/.test(src)) fail(f, 'нет Content-Security-Policy');
  if (f.endsWith('.html') && /<script>(?!\s*<\/script>)|\son[a-z]+="/i.test(src)) fail(f, 'встроенный скрипт или обработчик (CSP их блокирует)');
  if (f.endsWith('.html') && /\sstyle="/i.test(src)) fail(f, 'встроенный стиль style="…" (CSP style-src \'self\' его блокирует) — используйте класс');
}
// 4. плавность: анимации сайта меняют только transform и opacity (это делает видеокарта, без перерисовки).
//    Размытие фона и режимы наложения пересчитываются каждый кадр — их в стилях сайта нет совсем.
//    Короткие разовые вспышки (подсветка при событии, меньше секунды-двух) перечислены явно.
const ONE_OFF = new Set(['bump', 'catAdd', 'fresh', 'draw', 'vbump', 'mflip', 'fchipglow', 'slotflash', 'rpop']);
for (const f of walk(path.join(ROOT, 'docs'), ['.css'])) {
  const css = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  if (/backdrop-filter\s*:/.test(css)) fail(f, 'backdrop-filter: размытие фона пересчитывается каждый кадр и тормозит телефоны');
  if (/mix-blend-mode\s*:/.test(css)) fail(f, 'mix-blend-mode: режим наложения пересчитывается каждый кадр');
  const kf = /@keyframes\s+([\w-]+)\s*\{/g;
  let k;
  while ((k = kf.exec(css))) {
    let depth = 1;
    let i = kf.lastIndex;
    while (depth && i < css.length) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; i++; }
    const body = css.slice(kf.lastIndex, i - 1).replace(/[^{};]*\{/g, '{');
    const props = new Set((body.match(/[a-z-]+(?=\s*:)/g) || []));
    const extra = [...props].filter((p) => p !== 'transform' && p !== 'opacity');
    if (extra.length && !ONE_OFF.has(k[1])) fail(f, `@keyframes ${k[1]} меняет ${extra.join(', ')} — это перерисовка каждый кадр; анимируйте только transform и opacity`);
  }
}

const cfg = fs.readFileSync(path.join(ROOT, 'docs', 'assets', 'js', 'config.js'), 'utf8');
const m = /apiUrl:\s*'([^']*)'/.exec(cfg);
if (m && m[1] && !/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(m[1])) {
  fail(path.join(ROOT, 'docs', 'assets', 'js', 'config.js'), 'apiUrl должен выглядеть как https://script.google.com/macros/s/…/exec');
}

console.log(bad ? `\nОшибок: ${bad} (проверено файлов: ${checked})` : `✓ Проверено файлов: ${checked}, ошибок нет${m && !m[1] ? ' (apiUrl в docs/assets/js/config.js пока пустой)' : ''}`);
process.exit(bad ? 1 : 0);
