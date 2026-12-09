'use strict';

// Латинские буквы, похожие на кириллицу: используются для поиска дублей
// («Aйдын» с латинской A и «Айдын» — одно и то же имя).
const HOMOGLYPHS = {
  a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', i: 'і', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у',
};

// Корни, которые не встречаются в нормальных именах
const BAD_ROOTS_CYR = [
  'хуй', 'хуя', 'хуе', 'пизд', 'пезд', 'ебат', 'ебан', 'ебал', 'ебуч', 'еблан', 'ебло', 'выеб', 'заеб', 'уебк',
  'уебан', 'долбоеб', 'бляд', 'блят', 'мудак', 'мудил', 'гандон', 'пидор', 'пидар', 'пидр', 'педик', 'залуп',
  'шлюх', 'дроч', 'говн', 'жопа', 'жопу', 'срак', 'сран',
];
const BAD_ROOTS_LAT = [
  'fuck', 'shit', 'bitch', 'dick', 'cunt', 'porn', 'pussy', 'nigg', 'fagg', 'whore', 'slut', 'penis', 'vagina', 'asshole',
];
// Целые слова, которые не являются именем
const BAD_WORDS = new Set([
  'сука', 'суки', 'лох', 'чмо', 'дебил', 'даун', 'тупой', 'тупая', 'козел', 'гей', 'член', 'кал', 'какашка',
  'шиза', 'нуб', 'бот', 'админ', 'тест', 'test', 'asdf', 'qwerty', 'йцукен', 'sex', 'ass', 'gay', 'noob', 'admin',
  'көт', 'аноним', 'anonymous', 'никто', 'nobody', 'имя', 'фамилия', 'name',
]);

const ALLOWED_RE = /^[\p{Script=Cyrillic}\p{Script=Latin}\s\-’]+$/u;
const CYR_RE = /\p{Script=Cyrillic}/u;
const LAT_RE = /\p{Script=Latin}/u;

function cleanName(raw) {
  return String(raw == null ? '' : raw)
    .normalize('NFC')
    .replace(/[​-‍﻿­]/g, '') // невидимые символы
    .replace(/['`ʼ‘]/g, '’')
    .replace(/[‐‑‒–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function capitalizeWord(w) {
  return w
    .split('-')
    .map((p) => (p ? p.charAt(0).toLocaleUpperCase('ru') + p.slice(1).toLocaleLowerCase('ru') : p))
    .join('-');
}

function toKeyForm(s) {
  return s
    .toLocaleLowerCase('ru')
    .replace(/ё/g, 'е')
    .replace(/[a-z]/g, (ch) => HOMOGLYPHS[ch] || ch);
}

/**
 * Проверяет имя. Возвращает { ok: true, name, key } или { ok: false, error }.
 * error: 'name_invalid' | 'name_full' | 'name_bad'
 */
function validateName(raw, { requireFullName = true } = {}) {
  const name = cleanName(raw);
  if (name.length < 2 || name.length > 40) return { ok: false, error: 'name_invalid' };
  if (!ALLOWED_RE.test(name)) return { ok: false, error: 'name_invalid' };

  const words = name.split(' ');
  if (words.length > 4) return { ok: false, error: 'name_invalid' };
  for (const w of words) {
    const letters = w.replace(/[-’]/g, '');
    if (letters.length < 2) return { ok: false, error: 'name_full' };
    if (/^[-’]|[-’]$|[-’]{2,}/.test(w)) return { ok: false, error: 'name_invalid' };
    // в одном слове нельзя смешивать кириллицу и латиницу
    if (CYR_RE.test(w) && LAT_RE.test(w)) return { ok: false, error: 'name_invalid' };
    if (/(\p{L})\1\1/u.test(w.toLocaleLowerCase('ru'))) return { ok: false, error: 'name_bad' };
  }
  if (requireFullName && words.length < 2) return { ok: false, error: 'name_full' };

  // фильтр нецензурных слов
  const lower = name.toLocaleLowerCase('ru').replace(/ё/g, 'е');
  const mapped = toKeyForm(name);
  const flat = mapped.replace(/[\s\-’]/g, '');
  const flatLat = lower.replace(/[\s\-’]/g, '');
  if (BAD_ROOTS_CYR.some((r) => flat.includes(r))) return { ok: false, error: 'name_bad' };
  if (BAD_ROOTS_LAT.some((r) => flatLat.includes(r))) return { ok: false, error: 'name_bad' };
  for (const w of lower.split(/[\s\-]/)) {
    if (BAD_WORDS.has(w) || BAD_WORDS.has(toKeyForm(w))) return { ok: false, error: 'name_bad' };
  }

  const pretty = words.map(capitalizeWord).join(' ');
  // ключ для поиска дублей: без учёта регистра, ё/е, порядка слов и латинских «двойников»
  const key = mapped
    .replace(/[-’]/g, '')
    .split(' ')
    .sort()
    .join(' ');
  return { ok: true, name: pretty, key };
}

module.exports = { validateName, cleanName };
