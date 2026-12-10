'use strict';
/*
 * Каталог стран для админки: все флаги из public/assets/flags
 * с названиями на русском, казахском и английском (берутся из встроенного в Node.js словаря).
 */
const fs = require('fs');
const path = require('path');

const FLAG_DIR = path.join(__dirname, '..', 'public', 'assets', 'flags');
const EXTRA = {
  'gb-eng': { ru: 'Англия', kk: 'Англия', en: 'England' },
  'gb-sct': { ru: 'Шотландия', kk: 'Шотландия', en: 'Scotland' },
  'gb-wls': { ru: 'Уэльс', kk: 'Уэльс', en: 'Wales' },
  'gb-nir': { ru: 'Северная Ирландия', kk: 'Солтүстік Ирландия', en: 'Northern Ireland' },
};
// короче и привычнее, чем официальные названия
const SHORT = {
  ru: { US: 'США', GB: 'Великобритания', AE: 'ОАЭ', KR: 'Южная Корея', KP: 'Северная Корея', CZ: 'Чехия' },
  kk: { US: 'АҚШ', AE: 'БАӘ' },
  en: { US: 'USA', GB: 'United Kingdom', AE: 'UAE' },
};

let catalog = null;
function list() {
  if (catalog) return catalog;
  const dn = {};
  for (const l of ['ru', 'kk', 'en']) {
    try { dn[l] = new Intl.DisplayNames([l], { type: 'region' }); } catch (_) { dn[l] = null; }
  }
  const files = fs.readdirSync(FLAG_DIR).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4));
  catalog = [];
  for (const code of files) {
    let name = EXTRA[code];
    if (!name) {
      const up = code.toUpperCase();
      name = {};
      for (const l of ['ru', 'kk', 'en']) {
        let n = (SHORT[l] && SHORT[l][up]) || (dn[l] && dn[l].of(up));
        if (!n || n === up) n = (dn.en && dn.en.of(up)) || up;
        name[l] = n;
      }
    }
    catalog.push({ code, name });
  }
  catalog.sort((a, b) => a.name.ru.localeCompare(b.name.ru, 'ru'));
  return catalog;
}
function has(code) { return list().some((c) => c.code === code); }

module.exports = { list, has };
