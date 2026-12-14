/* Стартовая страница: заголовок на трёх языках по очереди, лента флагов, пометка «демонстрация».
   Ничего не отправляет и не хранит. */
(() => {
  'use strict';
  const C = window.MCV_CONFIG || {};
  const $ = (id) => document.getElementById(id);

  if (C.label) $('label').textContent = C.label;

  // заголовок и подзаголовок: RU → KZ → EN
  const langs = ['ru', 'kk', 'en'].filter((l) => C.title && C.title[l]);
  let li = 0;
  function showLang(animate) {
    const l = langs[li];
    if (!l) return;
    const set = () => {
      $('title').textContent = C.title[l];
      if (C.subtitle && C.subtitle[l]) $('subtitle').textContent = C.subtitle[l];
      document.documentElement.lang = l === 'kk' ? 'kk' : l;
    };
    if (!animate) return set();
    document.body.classList.add('lang-out');
    setTimeout(() => {
      set();
      document.body.classList.remove('lang-out');
    }, 450);
  }
  showLang(false);
  if (langs.length > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    setInterval(() => { li = (li + 1) % langs.length; showLang(true); }, 4500);
  }

  // лента флагов: два ряда навстречу друг другу, каждый ряд повторён дважды для бесшовного круга
  const A = ['kz', 'it', 'fr', 'es', 'gb', 'se', 'no', 'gr', 'ua', 'de', 'jp', 'kr'];
  const B = ['tr', 'us', 'br', 'in', 'cn', 'ca', 'au', 'eg', 'mx', 'ar', 'ch', 'nl'];
  function fill(el, codes) {
    const frag = document.createDocumentFragment();
    for (let k = 0; k < 2; k++) {
      codes.forEach((c, i) => {
        const img = new Image();
        img.src = 'assets/flags/' + c + '.svg';
        img.alt = '';
        img.className = 'hflag';
        img.style.setProperty('--d', (i % 4) * -0.7 + 's');
        frag.append(img);
      });
    }
    el.append(frag);
  }
  fill($('flagsA'), A);
  fill($('flagsB'), B);

  // адрес Apps Script ещё не указан — честно говорим, что это демонстрация
  if (!C.apiUrl) $('demo').hidden = false;
})();
