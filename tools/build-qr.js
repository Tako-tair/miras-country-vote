'use strict';
/*
 * Собирает генератор QR-кодов для браузера (docs/assets/js/qrcode.js) из пакета npm «qrcode» (MIT)
 * без сборщиков: модули CommonJS заворачиваются в один файл.
 * Запуск: node tools/build-qr.js   (нужен npm install)
 */
const fs = require('fs');
const path = require('path');

const NM = path.join(__dirname, '..', 'node_modules');
const ENTRY = path.join(NM, 'qrcode', 'lib', 'core', 'qrcode.js');
const OUT = path.join(__dirname, '..', 'docs', 'assets', 'js', 'qrcode.js');

const mods = new Map();
function idOf(file) { return path.relative(NM, file).replace(/\\/g, '/'); }
function resolve(from, req) {
  if (req === 'dijkstrajs') return path.join(NM, 'dijkstrajs', 'dijkstra.js');
  let f = path.resolve(path.dirname(from), req);
  if (!f.endsWith('.js')) f += '.js';
  if (!fs.existsSync(f)) throw new Error('не найден модуль ' + req + ' из ' + from);
  return f;
}
function add(file) {
  const id = idOf(file);
  if (mods.has(id)) return;
  mods.set(id, null);
  let src = fs.readFileSync(file, 'utf8');
  src = src.replace(/require\((['"])([^'"]+)\1\)/g, (m, q, req) => {
    const dep = resolve(file, req);
    add(dep);
    return `require(${JSON.stringify(idOf(dep))})`;
  });
  mods.set(id, src);
}
add(ENTRY);

const pkg = JSON.parse(fs.readFileSync(path.join(NM, 'qrcode', 'package.json'), 'utf8'));
const dpkg = JSON.parse(fs.readFileSync(path.join(NM, 'dijkstrajs', 'package.json'), 'utf8'));
let out = `/*! Генератор QR-кодов для браузера. Собран из npm-пакетов qrcode ${pkg.version} (MIT, (c) 2012 Ryan Day)
 *  и dijkstrajs ${dpkg.version} (MIT, (c) Thomas Cort) скриптом tools/build-qr.js. Не редактировать вручную. */
(function () {
  'use strict';
  var defs = {};
  var cache = {};
  function require(id) {
    if (cache[id]) return cache[id].exports;
    var module = cache[id] = { exports: {} };
    defs[id](module, module.exports, require);
    return module.exports;
  }
`;
for (const [id, src] of mods) {
  out += `  defs[${JSON.stringify(id)}] = function (module, exports, require) {\n${src}\n};\n`;
}
out += `
  var QR = require(${JSON.stringify(idOf(ENTRY))});
  // matrix(text) → { size, bits ('0'/'1' по строкам), version } — тот же формат, что отдавал сервер прошлой версии
  window.MCVQR = {
    matrix: function (text, level) {
      var q = QR.create(text, { errorCorrectionLevel: level || 'H' });
      var n = q.modules.size;
      var bits = '';
      for (var i = 0; i < n * n; i++) bits += q.modules.data[i] ? '1' : '0';
      return { size: n, bits: bits, version: q.version };
    },
  };
})();
`;
fs.writeFileSync(OUT, out);
console.log('записан', path.relative(process.cwd(), OUT), (out.length / 1024).toFixed(1) + ' КБ,', mods.size, 'модулей');
