/* Большой экран: QR-код, живой счётчик голосов (без раскрытия выбора) и церемония объявления результатов.
   Данные — опросом Google Apps Script (assets/js/api.js), QR-код рисуется прямо в браузере. */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const SVGNS = 'http://www.w3.org/2000/svg';
  const LANGS = ['ru', 'kk', 'en'];
  const GOLD = ['#FFF1C4', '#F5CF72', '#E9B949', '#FFE08A'];
  const MILESTONES = [10, 25, 50, 75, 100, 150, 200, 250, 300, 400, 500];

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function svgEl(tag, attrs) {
    const e = document.createElementNS(SVGNS, tag);
    for (const k in attrs || {}) e.setAttribute(k, attrs[k]);
    return e;
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const rnd = (a) => a[(Math.random() * a.length) | 0];
  function shuffle(a) {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  function plural(n, f) {
    const a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return f[2];
    if (b > 1 && b < 5) return f[1];
    if (b === 1) return f[0];
    return f[2];
  }
  function enOrdinal(n) {
    const a = n % 100;
    if (a >= 11 && a <= 13) return n + 'th';
    return n + ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
  }

  const T = {
    ru: {
      scan: 'Наведи камеру на QR-код и проголосуй',
      closed: 'Голосование завершено',
      soon: 'Скоро — объявление результатов',
      votes: (n) => plural(n, ['голос', 'голоса', 'голосов']),
      split: (s, t) => `${s} ${plural(s, ['ученик', 'ученика', 'учеников'])} · ${t} ${plural(t, ['учитель', 'учителя', 'учителей'])}`,
      student: 'ученик', teacher: 'учитель',
      newVote: 'Новый голос', firstVote: 'Первый голос!',
      feed: 'Уже проголосовали', feedEmpty: 'Стань первым — сканируй QR-код!',
      secret: 'Итоги — в финале',
      live: 'LIVE', final: 'ИТОГИ',
      resultsTitle: 'Итоги голосования',
      resultsWait: 'Объявление результатов начинается…',
      resultsSub: 'Объявляем места — от последнего к первому',
      winnerSub: (names, many) => (many ? `Победители — ${names}!` : `Победитель — ${names}!`),
      place: (r) => `${r} место`,
      andWinner: 'И победителем становится…',
      winner: 'Победитель', winners: 'Победители',
      milestone: (n) => plural(n, ['голос!', 'голоса!', 'голосов!']),
      cd: 'До конца голосования', cdLast: 'Последние секунды!',
      roundN: (n) => `Раунд ${n}`,
      roundSub: 'Новый QR-код — каждый может проголосовать ещё раз!',
    },
    kk: {
      scan: 'Камераны QR-кодқа бағыттап, дауыс бер',
      closed: 'Дауыс беру аяқталды',
      soon: 'Жақында — нәтижелерді жариялау',
      votes: () => 'дауыс',
      split: (s, t) => `${s} оқушы · ${t} мұғалім`,
      student: 'оқушы', teacher: 'мұғалім',
      newVote: 'Жаңа дауыс', firstVote: 'Алғашқы дауыс!',
      feed: 'Дауыс бергендер', feedEmpty: 'Бірінші бол — QR-кодты сканерле!',
      secret: 'Қорытынды — финалда',
      live: 'LIVE', final: 'ҚОРЫТЫНДЫ',
      resultsTitle: 'Дауыс беру қорытындысы',
      resultsWait: 'Нәтижелерді жариялау басталады…',
      resultsSub: 'Орындарды соңғысынан бастап жариялаймыз',
      winnerSub: (names, many) => (many ? `Жеңімпаздар — ${names}!` : `Жеңімпаз — ${names}!`),
      place: (r) => `${r}-орын`,
      andWinner: 'Ал жеңімпаз…',
      winner: 'Жеңімпаз', winners: 'Жеңімпаздар',
      milestone: () => 'дауыс!',
      cd: 'Дауыс беру аяқталуына', cdLast: 'Соңғы секундтар!',
      roundN: (n) => `${n}-раунд`,
      roundSub: 'Жаңа QR-код — әркім тағы бір рет дауыс бере алады!',
    },
    en: {
      scan: 'Point your camera at the QR code and vote',
      closed: 'Voting is closed',
      soon: 'Results are coming up soon',
      votes: (n) => (n === 1 ? 'vote' : 'votes'),
      split: (s, t) => `${s} ${s === 1 ? 'student' : 'students'} · ${t} ${t === 1 ? 'teacher' : 'teachers'}`,
      student: 'student', teacher: 'teacher',
      newVote: 'New vote', firstVote: 'First vote!',
      feed: 'Already voted', feedEmpty: 'Be the first — scan the QR code!',
      secret: 'Results at the finale',
      live: 'LIVE', final: 'RESULTS',
      resultsTitle: 'The results',
      resultsWait: 'The results announcement is about to begin…',
      resultsSub: 'Revealing the places — from last to first',
      winnerSub: (names, many) => (many ? `The winners are ${names}!` : `The winner is ${names}!`),
      place: (r) => `${enOrdinal(r)} place`,
      andWinner: 'And the winner is…',
      winner: 'Winner', winners: 'Winners',
      milestone: () => 'votes!',
      cd: 'Voting closes in', cdLast: 'Final seconds!',
      roundN: (n) => `Round ${n}`,
      roundSub: 'New QR code — everyone can vote once more!',
    },
  };

  const S = {
    config: null,
    teams: [],
    teamById: new Map(),
    round: 1,
    settings: { open: true, stage: 'vote', lang: 'auto', auto: false },
    totals: { total: 0, students: 0, teachers: 0 },
    shown: { total: 0, students: 0, teachers: 0 },
    feed: [],
    queue: [],
    busy: false,
    lang: 'ru',
    localLang: null,
    langTimer: null,
    qr: null,
    offset: 0,
    rows: new Map(),
    slots: [],
    mode: 'vote',
    res: null,
    serverRes: { active: false },
    resQueue: [],
    resBusy: false,
    preview: null,
    sound: null,
    started: false,
    ltTimer: null,
  };

  const tr = () => T[S.lang] || T.ru;
  const teamName = (t) => (t && t.name && (t.name[S.lang] || t.name.ru)) || '';
  const flagUrl = (t) => MCV.flagSrc(t.flag);
  function shortName(name) {
    const p = String(name).split(' ');
    return p.length > 1 ? `${p[0]} ${p[1].charAt(0)}.` : name;
  }
  function initials(name) {
    const p = String(name).split(' ').filter(Boolean);
    return ((p[0] || '').charAt(0) + (p[1] || '').charAt(0)).toUpperCase();
  }
  function groupLabel(p) {
    return p.role === 'teacher' ? tr().teacher : p.group;
  }
  function subLine(p) {
    if (p.role === 'teacher') return tr().teacher;
    return p.group ? `${p.group} · ${tr().student}` : tr().student;
  }
  function u() {
    return Math.min(window.innerHeight / 100, window.innerWidth * 0.005625);
  }
  function restart(elm, cls) {
    elm.classList.remove(cls);
    void elm.offsetWidth;
    elm.classList.add(cls);
  }

  // Уменьшает шрифт, если текст не помещается
  function fit(elm, minRatio = 0.55) {
    elm.style.fontSize = '';
    const cw = elm.clientWidth;
    const sw = elm.scrollWidth;
    if (cw > 0 && sw > cw + 1) {
      const base = parseFloat(getComputedStyle(elm).fontSize);
      elm.style.fontSize = Math.max(base * minRatio, base * (cw / sw) * 0.98) + 'px';
    }
  }

  // Плавный счёт чисел; не зависает, даже если вкладка свернута
  function countUp(elm, to, ms, from = 0, onTick) {
    return new Promise((resolve) => {
      const t0 = performance.now();
      let last = from;
      let done = false;
      const finish = () => { if (done) return; done = true; elm.textContent = String(to); resolve(); };
      function f(now) {
        if (done) return;
        const p = Math.min(1, (now - t0) / ms);
        const e = 1 - Math.pow(1 - p, 3);
        const v = Math.round(from + (to - from) * e);
        if (v !== last) { last = v; elm.textContent = String(v); if (onTick) onTick(v); }
        if (p < 1) requestAnimationFrame(f); else finish();
      }
      elm.textContent = String(from);
      requestAnimationFrame(f);
      setTimeout(finish, ms + 400);
    });
  }

  /* ═════════════ режим голосования: строки стран ═════════════ */

  function buildRows() {
    const left = $('#colLeft');
    const right = $('#colRight');
    left.textContent = '';
    right.textContent = '';
    S.rows.clear();
    const perCol = Math.ceil(S.teams.length / 2);
    S.teams.forEach((t, i) => {
      const row = el('div', 'team');
      row.style.setProperty('--c', t.color);
      row.style.setProperty('--d', (Math.random() * 8).toFixed(2) + 's');
      const fw = el('div', 'team__flagwrap');
      const img = new Image();
      img.src = flagUrl(t);
      img.alt = '';
      img.decoding = 'async';
      fw.append(img);
      const body = el('div', 'team__body');
      const no = el('div', 'team__no', String(i + 1).padStart(2, '0'));
      const name = el('div', 'team__name i18n');
      body.append(no, name);
      const box = el('div', 'mystery');
      box.append(el('span', null, '?'));
      box.style.setProperty('--i', String(i));
      row.append(fw, body, box);
      (i < perCol ? left : right).append(row);
      S.rows.set(t.id, { row, name, box });
    });
    // много стран — строки ниже, флаги и шрифт меньше (до 10 строк в колонке)
    const view = $('#viewVote');
    const gap = perCol > 7 ? 0.8 : perCol > 5 ? 1.1 : 1.6;
    const h = Math.min(12.2, (68 - (perCol - 1) * gap) / perCol);
    const k = h / 12.2;
    view.style.setProperty('--team-h', `calc(var(--u) * ${h.toFixed(2)})`);
    view.style.setProperty('--cg', gap);
    view.style.setProperty('--s', Math.min(1, k * 1.08).toFixed(3));
    view.style.setProperty('--sf', Math.max(0.72, Math.min(1, k * 1.15)).toFixed(3));
  }

  function renderRowNames() {
    for (const t of S.teams) {
      const r = S.rows.get(t.id);
      if (!r) continue;
      r.name.textContent = teamName(t);
      requestAnimationFrame(() => fit(r.name));
    }
  }

  function intro() {
    const left = [...$('#colLeft').children];
    const right = [...$('#colRight').children];
    const order = [];
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      if (left[i]) order.push(left[i]);
      if (right[i]) order.push(right[i]);
    }
    order.forEach((r, i) => setTimeout(() => r.classList.add('in'), 250 + i * 130));
    setTimeout(() => $('#qrBox').classList.add('in'), 350 + order.length * 130);
  }

  // «Волна» по всем странам при каждом голосе: видно, что голос пришёл, но не видно — за кого
  function wave() {
    const left = [...$('#colLeft').children];
    const right = [...$('#colRight').children];
    const n = Math.max(left.length, right.length);
    for (let i = 0; i < n; i++) {
      for (const r of [left[i], right[i]]) {
        if (!r) continue;
        setTimeout(() => restart(r, 'wave'), i * 90);
      }
    }
  }

  /* ═════════════ счётчик голосов ═════════════ */

  function setTotals(t, animate) {
    const prev = S.shown.total;
    S.shown = { total: t.total, students: t.students, teachers: t.teachers };
    const num = $('#total');
    if (animate && t.total > prev) {
      restart(num, 'bump');
      countUp(num, t.total, Math.min(900, 250 + (t.total - prev) * 120), prev);
    } else {
      num.textContent = String(t.total);
    }
    renderTotalTexts();
  }
  function renderTotalTexts() {
    const t = S.mode === 'results' && S.res && S.res.active ? S.res.total : S.shown.total;
    if (S.mode === 'results' && S.res && S.res.active) $('#total').textContent = String(t);
    $('#totalTxt').textContent = tr().votes(t);
    // в репетиции итогов числа случайные — разбивку «ученики · учителя» не показываем
    $('#split').textContent = S.mode === 'results' && S.preview ? '' : tr().split(S.shown.students, S.shown.teachers);
    $('#liveTag').textContent = S.mode === 'results' ? tr().final : tr().live;
  }

  /* ═════════════ лента «уже проголосовали» ═════════════ */

  function feedChip(v) {
    const c = el('span', 'fchip' + (v.role === 'teacher' ? ' is-teacher' : ''));
    c.append(el('i', 'fchip__av', initials(v.name)), el('b', null, shortName(v.name)), el('em', null, groupLabel(v)));
    c.dataset.id = v.id;
    return c;
  }
  function renderFeed() {
    const track = $('#feedTrack');
    track.textContent = '';
    if (!S.feed.length) {
      track.append(el('span', 'feed__empty', tr().feedEmpty));
      return;
    }
    for (const v of S.feed.slice(-16).reverse()) track.append(feedChip(v));
  }
  function pushFeed(v) {
    S.feed.push(v);
    if (S.feed.length > 40) S.feed.shift();
    const track = $('#feedTrack');
    const empty = $('.feed__empty', track);
    if (empty) empty.remove();
    const c = feedChip(v);
    c.classList.add('new');
    track.prepend(c);
    while (track.children.length > 16) track.lastElementChild.remove();
  }
  function dropFeed(id) {
    S.feed = S.feed.filter((v) => v.id !== id);
    renderFeed();
  }

  /* ═════════════ QR-код ═════════════ */

  function renderQr(svg, q) {
    const n = q.size;
    const m = 3.4; // «тихая зона» вокруг кода, нужна для надёжного сканирования
    svg.setAttribute('viewBox', `${-m} ${-m} ${n + 2 * m} ${n + 2 * m}`);
    svg.textContent = '';
    const gid = svg.id + 'Grad';
    const defs = svgEl('defs');
    const lg = svgEl('linearGradient', { id: gid, x1: '0', y1: '0', x2: '1', y2: '1' });
    lg.append(svgEl('stop', { offset: '0', 'stop-color': '#2C2F9E' }), svgEl('stop', { offset: '1', 'stop-color': '#08123A' }));
    defs.append(lg);
    svg.append(defs);
    const g = svgEl('g', { class: 'anim-in' });
    const c = (n - 1) / 2;
    const maxD = Math.hypot(c, c);
    const finder = (x, y) => (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7);
    // Модули рисуются слитно (без зазоров), скругляются только «внешние» углы —
    // так код выглядит мягко, но сканируется любым телефоном.
    const dark = (x, y) => x >= 0 && y >= 0 && x < n && y < n && q.bits.charCodeAt(y * n + x) === 49 && !finder(x, y);
    const R = 0.42;
    const E = 0.06;
    const f = (v) => +v.toFixed(3);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (!dark(x, y)) continue;
        const Tp = dark(x, y - 1), Rt = dark(x + 1, y), B = dark(x, y + 1), L = dark(x - 1, y);
        const x0 = x - (L ? E : 0), x1 = x + 1 + (Rt ? E : 0), y0 = y - (Tp ? E : 0), y1 = y + 1 + (B ? E : 0);
        const tl = !Tp && !L ? R : 0, trr = !Tp && !Rt ? R : 0, br = !B && !Rt ? R : 0, bl = !B && !L ? R : 0;
        let d = `M${f(x0 + tl)} ${f(y0)}H${f(x1 - trr)}`;
        if (trr) d += `A${R} ${R} 0 0 1 ${f(x1)} ${f(y0 + trr)}`;
        d += `V${f(y1 - br)}`;
        if (br) d += `A${R} ${R} 0 0 1 ${f(x1 - br)} ${f(y1)}`;
        d += `H${f(x0 + bl)}`;
        if (bl) d += `A${R} ${R} 0 0 1 ${f(x0)} ${f(y1 - bl)}`;
        d += `V${f(y0 + tl)}`;
        if (tl) d += `A${R} ${R} 0 0 1 ${f(x0 + tl)} ${f(y0)}`;
        const p = svgEl('path', { class: 'm', d: d + 'Z' });
        p.style.setProperty('--d', ((Math.hypot(x - c, y - c) / maxD) * 0.55).toFixed(3) + 's');
        g.append(p);
      }
    }
    for (const [fx, fy] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
      const fg = svgEl('g', { class: 'fp' });
      fg.append(
        svgEl('rect', { class: 'f-out', x: fx + 0.5, y: fy + 0.5, width: 6, height: 6, rx: 1.9, 'stroke-width': 1 }),
        svgEl('rect', { x: fx + 2, y: fy + 2, width: 3, height: 3, rx: 0.95, fill: `url(#${gid})` }),
      );
      fg.style.setProperty('--d', '0.6s');
      g.append(fg);
    }
    svg.append(g);
  }

  function showQr(q) {
    S.qr = q;
    renderQr($('#qrSvg'), q);
    $('#qrBadge').hidden = q.version > 6;
    $('#qrUrl').textContent = q.short;
    const bar = $('#qrTimer');
    const rem = Math.max(0, q.nextAt - S.offset - Date.now());
    bar.style.transition = 'none';
    bar.style.transform = `scaleX(${Math.min(1, rem / q.period)})`;
    void bar.offsetWidth;
    bar.style.transition = `transform ${rem}ms linear`;
    bar.style.transform = 'scaleX(0)';
  }

  /* ═════════════ тексты, язык, режимы ═════════════ */

  function winnersNames(ids) {
    return ids.map((id) => teamName(S.teamById.get(id))).join(' · ');
  }

  function applyTexts() {
    const c = S.config;
    document.documentElement.lang = S.lang;
    if (S.mode === 'results') {
      $('#title').textContent = tr().resultsTitle;
      const r = S.res || {};
      let sub = r.reveal ? tr().resultsSub : tr().resultsWait;
      if (r.final && r.winners) sub = tr().winnerSub(winnersNames(r.winners), r.winners.length > 1);
      $('#subtitle').textContent = sub;
      renderBoardTexts();
    } else {
      $('#title').textContent = (c.title && (c.title[S.lang] || c.title.ru)) || '';
      $('#subtitle').textContent = (c.subtitle && (c.subtitle[S.lang] || c.subtitle.ru)) || '';
    }
    $('#scanTxt').textContent = tr().scan;
    $('#closedTxt').textContent = tr().closed;
    $('#soonTxt').textContent = tr().soon;
    $('#cdLabel').textContent = tr().cd;
    if (CD.final) $('#f10txt').textContent = tr().cdLast;
    $('#feedLabel').textContent = S.round > 1 ? `${tr().roundN(S.round)} · ${tr().feed}` : tr().feed;
    renderRound();
    renderTotalTexts();
    renderRowNames();
    renderFeed();
    requestAnimationFrame(() => fit($('#title'), 0.6));
  }

  function setLang(l, instant) {
    if (!LANGS.includes(l)) l = 'ru';
    if (l === S.lang && !instant) return;
    if (instant) { S.lang = l; applyTexts(); return; }
    document.body.classList.add('lang-out');
    setTimeout(() => {
      S.lang = l;
      applyTexts();
      document.body.classList.remove('lang-out');
    }, 380);
  }

  function langMode() { return S.localLang || S.settings.lang || 'auto'; }
  function startLang(instant) {
    clearInterval(S.langTimer);
    const m = langMode();
    if (m === 'auto') {
      setLang(LANGS.includes(S.lang) ? S.lang : 'ru', instant);
      S.langTimer = setInterval(() => {
        if (S.busy || S.resBusy) return; // не менять язык посреди анимации
        setLang(LANGS[(LANGS.indexOf(S.lang) + 1) % LANGS.length]);
      }, 12000);
    } else {
      setLang(m, instant);
    }
  }

  function applyOpen() {
    const open = !!S.settings.open;
    $('#qrClosed').hidden = open;
    $('#qrBadge').style.visibility = open ? '' : 'hidden';
    $('#qrBox .qr__caption').style.visibility = open ? '' : 'hidden';
    $('#qrBox').classList.toggle('is-closed', !open);
  }

  function setMode(mode, instant) {
    if (S.mode === mode && !instant) return;
    S.mode = mode;
    const results = mode === 'results';
    const swap = () => {
      document.body.classList.toggle('mode-results', results);
      document.body.classList.toggle('mode-vote', !results);
      $('#viewVote').hidden = results;
      $('#feed').hidden = results;
      $('#viewResults').hidden = !results;
      applyTexts();
      updateCountdown();
      if (!results) document.querySelectorAll('.col .team').forEach((r) => r.classList.add('in'));
    };
    if (instant) { swap(); return Promise.resolve(); }
    document.body.classList.add('mode-out');
    return wait(450).then(() => {
      swap();
      document.body.classList.remove('mode-out');
    });
  }

  /* ═════════════ новые голоса ═════════════ */

  function makeLowerThird() {
    const lt = el('div', 'lt');
    lt.id = 'lt';
    const av = el('div', 'lt__av');
    const body = el('div', 'lt__body');
    const hello = el('div', 'lt__hello');
    const name = el('div', 'lt__name');
    const sub = el('div', 'lt__sub');
    body.append(hello, name, sub);
    lt.append(av, body);
    lt._ = { av, hello, name, sub };
    $('#qrBox').append(lt);
  }

  async function showLowerThird(v, fast) {
    const lt = $('#lt');
    clearTimeout(S.ltTimer);
    if (lt.classList.contains('show')) {
      lt.classList.remove('show');
      await wait(fast ? 120 : 260);
    }
    lt.classList.toggle('is-teacher', v.role === 'teacher');
    lt._.av.textContent = initials(v.name);
    lt._.hello.textContent = v.no === 1 ? tr().firstVote : `${tr().newVote} · №${v.no}`;
    lt._.name.textContent = v.name;
    lt._.sub.textContent = subLine(v);
    void lt.offsetWidth;
    lt.classList.add('show');
    $('#qrBox').classList.add('has-lt');
    fit(lt._.name, 0.6);
    S.ltTimer = setTimeout(() => { lt.classList.remove('show'); $('#qrBox').classList.remove('has-lt'); }, 4200);
  }

  // Золотой «бюллетень» летит из плашки в общий счётчик
  async function flyToken(fast) {
    const from = $('#lt .lt__av').getBoundingClientRect();
    const to = $('#total').getBoundingClientRect();
    const tok = el('div', 'token');
    tok.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 1.5l2.9 6.8 7.4.7-5.6 4.9 1.7 7.2L12 17.3 5.6 21.1l1.7-7.2L1.7 9l7.4-.7z"/></svg>';
    $('#flyLayer').append(tok);
    const s = tok.offsetWidth;
    const sx = from.left + from.width / 2 - s / 2;
    const sy = from.top + from.height / 2 - s / 2;
    const ex = to.left + to.width / 2 - s / 2;
    const ey = to.top + to.height / 2 - s / 2;
    const mx = sx + (ex - sx) * 0.55;
    const my = Math.min(sy, ey) - u() * 6;
    const anim = tok.animate([
      { transform: `translate(${sx}px, ${sy}px) scale(.3) rotate(0deg)`, opacity: 0 },
      { transform: `translate(${sx}px, ${sy - u() * 4}px) scale(1.25) rotate(90deg)`, opacity: 1, offset: 0.2 },
      { transform: `translate(${mx}px, ${my}px) scale(1) rotate(260deg)`, opacity: 1, offset: 0.65 },
      { transform: `translate(${ex}px, ${ey}px) scale(.55) rotate(400deg)`, opacity: 0.9 },
    ], { duration: fast ? 700 : 1250, easing: 'cubic-bezier(.45,0,.2,1)', fill: 'forwards' });
    await anim.finished.catch(() => {});
    tok.remove();
  }

  function land(v, quiet) {
    const before = S.shown.total;
    setTotals(v.totals, !quiet);
    pushFeed(v);
    if (S.mode === 'vote') launchStar();
    if (!quiet) {
      const r = $('#total').getBoundingClientRect();
      burst(r.left + r.width / 2, r.top + r.height / 2, '#F5CF72', 60);
      const plus = el('span', 'live__plus', '+1');
      $('#live').append(plus);
      setTimeout(() => plus.remove(), 1300);
      wave();
      chime();
    }
    return MILESTONES.concat(Array.from({ length: 20 }, (_, i) => 600 + i * 100))
      .find((m) => before < m && v.totals.total >= m) || 0;
  }

  async function showMilestone(n) {
    const box = $('#milestone');
    $('#msNum').textContent = String(n);
    $('#msTxt').textContent = tr().milestone(n);
    box.hidden = false;
    restart(box, 'show');
    rain(2600);
    fanfare(true);
    await wait(3300);
    box.classList.remove('show');
    await wait(450);
    box.hidden = true;
  }

  function enqueue(v) {
    S.queue.push(v);
    if (!S.busy) runQueue();
  }
  async function runQueue() {
    S.busy = true;
    while (S.queue.length) {
      const v = S.queue.shift();
      if (v.dead) continue;
      const skip = S.queue.length >= 8 || document.hidden || S.mode !== 'vote';
      const fast = S.queue.length >= 2;
      if (skip) {
        land(v, true);
        await wait(40);
        continue;
      }
      await showLowerThird(v, fast);
      await wait(fast ? 120 : 380);
      await flyToken(fast);
      const ms = land(v, false);
      await wait(fast ? 250 : 900);
      if (ms && !fast) await showMilestone(ms);
    }
    // на всякий случай сверяемся с сервером
    if (S.totals.total !== S.shown.total && !S.demoActive) setTotals(S.totals, false);
    S.busy = false;
  }

  /* ═════════════ табло результатов ═════════════ */

  function buildBoard() {
    const board = $('#board');
    board.textContent = '';
    S.slots = [];
    const n = S.teams.length;
    const rows = Math.ceil(n / 2);
    board.style.setProperty('--rows', String(rows));
    const bg = rows > 7 ? 0.9 : rows > 5 ? 1.3 : 1.8;
    const rowH = (78 - (rows - 1) * bg) / rows;
    const bs = Math.min(1, rowH / 12.5);
    board.style.setProperty('--bg', bg);
    board.style.setProperty('--bs', bs.toFixed(3));
    board.style.setProperty('--bsf', Math.max(0.7, Math.min(1, bs * 1.1)).toFixed(3));
    for (let i = 0; i < n; i++) {
      const slot = el('div', 'slot is-q');
      slot.style.setProperty('--i', String(i));
      const place = el('div', 'slot__place', String(i + 1));
      const card = el('div', 'slot__card');
      const flag = el('div', 'slot__flag');
      const img = new Image();
      img.alt = '';
      const q = el('span', 'slot__q', '?');
      flag.append(img, q);
      const body = el('div', 'slot__body');
      const name = el('div', 'slot__name');
      const meta = el('div', 'slot__meta');
      body.append(name, meta);
      const count = el('div', 'slot__count');
      const num = el('b');
      const lbl = el('span');
      count.append(num, lbl);
      const crown = el('div', 'slot__crown');
      crown.innerHTML = '<svg viewBox="0 0 64 40"><path d="M4 34 0 8l17 12L32 0l15 20L64 8l-4 26z"/><rect x="4" y="35" width="56" height="5" rx="2"/></svg>';
      card.append(flag, body, count, crown);
      slot.append(place, card);
      board.append(slot);
      S.slots.push({ slot, place, card, img, name, meta, num, lbl, entry: null });
    }
  }

  function fillSlot(s, e, state) {
    s.entry = e;
    // класс 'in' (видимость ячейки) сохраняем: без него ячейка табло прозрачна
    s.slot.className = s.slot.classList.contains('in') ? 'slot in' : 'slot';
    s.slot.style.setProperty('--i', String(S.slots.indexOf(s)));
    if (!e) {
      s.slot.classList.add('is-q');
      s.place.textContent = String(S.slots.indexOf(s) + 1);
      s.img.removeAttribute('src');
      s.name.textContent = '';
      s.meta.textContent = '';
      s.num.textContent = '';
      s.lbl.textContent = '';
      s.card.style.removeProperty('--c');
      return;
    }
    const t = S.teamById.get(e.id);
    s.slot.classList.add('is-shown');
    if (e.rank <= 3) s.slot.classList.add('p' + e.rank);
    if (state && state.final && e.rank === 1) s.slot.classList.add('is-win');
    s.card.style.setProperty('--c', t.color);
    s.place.textContent = String(e.rank);
    s.img.src = flagUrl(t);
    s.num.textContent = String(e.count);
    renderSlotTexts(s, state);
  }
  function renderSlotTexts(s, state) {
    const e = s.entry;
    if (!e) return;
    const total = (state && state.total) || (S.res && S.res.total) || 0;
    s.name.textContent = teamName(S.teamById.get(e.id));
    s.lbl.textContent = tr().votes(e.count);
    s.meta.textContent = total ? `${Math.round((e.count / total) * 100)}%` : '';
    requestAnimationFrame(() => fit(s.name, 0.5));
  }
  function renderBoardTexts() {
    for (const s of S.slots) renderSlotTexts(s, S.res);
  }

  // Статичная отрисовка табло (при загрузке страницы, «назад», «показать всё»)
  function renderBoard(state, upto) {
    const k = upto == null ? state.reveal : upto;
    const byPos = new Map(state.revealed.filter((e) => e.step < k).map((e) => [e.pos, e]));
    const st = Object.assign({}, state, { final: k === state.n && state.final });
    S.slots.forEach((s, i) => fillSlot(s, byPos.get(i) || null, st));
    document.body.classList.toggle('is-final', !!st.final);
  }

  function cascadeBoard() {
    S.slots.forEach((s, i) => {
      s.slot.classList.remove('in');
      setTimeout(() => s.slot.classList.add('in'), 120 + i * 80);
    });
  }

  /* ─── очередь состояний церемонии ─── */

  function pushResults(state) {
    S.resQueue.push(state);
    if (!S.resBusy) runResults();
  }

  async function runResults() {
    S.resBusy = true;
    while (S.resQueue.length) {
      const next = S.resQueue.shift();
      const cur = S.res;
      const fast = S.resQueue.length > 0;
      try {
        if (!next.active) {
          S.res = next;
          hideReveal();
          document.body.classList.remove('is-final');
          if (S.mode !== 'vote') await setMode('vote');
          continue;
        }
        const fresh = !cur || !cur.active || cur.at !== next.at;
        if (fresh) {
          S.res = next;
          const instant = !S.started || S.mode === 'results';
          if (S.mode !== 'results') await setMode('results', !S.started);
          renderBoard(next);
          applyTexts();
          if (!instant || next.reveal === 0) cascadeBoard();
          else S.slots.forEach((s) => s.slot.classList.add('in'));
          if (next.final) celebrateStatic(next);
          continue;
        }
        const d = next.reveal - cur.reveal;
        if (d <= 0) {
          S.res = next;
          hideReveal();
          renderBoard(next);
          applyTexts();
          continue;
        }
        // одно или несколько новых мест: всё, кроме последнего шага, показываем сразу
        if (d > 1) renderBoard(next, next.reveal - 1);
        S.res = Object.assign({}, next, { final: false, winners: null, reveal: next.reveal - 1 });
        await playStep(next, next.reveal - 1, fast);
        S.res = next;
        renderBoard(next);
        applyTexts();
      } catch (e) {
        console.error(e);
        S.res = next;
        hideReveal();
        renderBoard(next);
      }
    }
    S.resBusy = false;
  }

  /* ─── анимация одного шага ─── */

  const R = {
    box: $('#reveal'),
    card: $('#revealCard'),
    place: $('#revealPlace'),
    flags: $('#revealFlags'),
    name: $('#revealName'),
    count: $('#revealCount'),
  };

  function hideReveal() {
    R.box.classList.remove('show', 'win', 'landed', 'suspense');
    R.box.hidden = true;
    stopRain();
  }

  function flagBox(team) {
    const b = el('div', 'rflag');
    const img = new Image();
    img.alt = '';
    if (team) img.src = flagUrl(team);
    b.append(img, el('span', 'rflag__q', '?'));
    b._img = img;
    return b;
  }

  async function spin(box, candidates, target, ms) {
    const img = box._img;
    box.classList.add('spinning');
    const order = shuffle(candidates.length > 1 ? candidates : S.teams.map((t) => t.id));
    let t = 0;
    let i = 0;
    while (t < ms) {
      const step = 60 + 340 * Math.pow(t / ms, 2.4);
      let id = order[i++ % order.length];
      if (id === target && t + step >= ms) id = order[i++ % order.length];
      img.src = flagUrl(S.teamById.get(id));
      tick();
      await wait(step);
      t += step;
    }
    img.src = flagUrl(S.teamById.get(target));
    box.classList.remove('spinning');
    restart(box, 'pop');
  }

  async function playStep(state, stepIdx, fast) {
    const entries = state.revealed.filter((e) => e.step === stepIdx);
    if (!entries.length) return;
    const isFinal = stepIdx === state.n - 1;
    const big = !fast && state.n - stepIdx <= 3;
    const known = new Set(state.revealed.filter((e) => e.step < stepIdx).map((e) => e.id));
    const candidates = S.teams.map((t) => t.id).filter((id) => !known.has(id));
    const lang = tr();

    R.box.hidden = false;
    R.box.className = 'reveal';
    R.card.style.removeProperty('--c');
    R.box.style.removeProperty('--c');
    R.name.textContent = '';
    R.count.querySelector('b').textContent = '0';
    R.count.querySelector('span').textContent = '';
    R.flags.textContent = '';
    void R.box.offsetWidth;
    R.box.classList.add('show');

    if (isFinal) {
      R.box.classList.add('win', 'suspense');
      R.place.textContent = lang.andWinner;
      const boxes = entries.map(() => flagBox(null));
      boxes.forEach((b) => R.flags.append(b));
      drumroll(fast ? 1.2 : 3.6);
      await wait(fast ? 1200 : 3700);
      R.box.classList.remove('suspense');
      flash();
      entries.forEach((e, i) => { boxes[i]._img.src = flagUrl(S.teamById.get(e.id)); restart(boxes[i], 'pop'); });
    } else {
      R.place.textContent = lang.place(entries[0].rank);
      const b = flagBox(null);
      R.flags.append(b);
      await wait(fast ? 150 : 650);
      if (big) drumroll(2.7);
      await spin(b, candidates, entries[0].id, fast ? 500 : big ? 2700 : 1400);
    }

    // приземление: цвет страны, название, счёт
    const color = S.teamById.get(entries[0].id).color;
    R.box.style.setProperty('--c', color);
    R.card.style.setProperty('--c', color);
    R.box.classList.add('landed');
    R.name.textContent = entries.map((e) => teamName(S.teamById.get(e.id))).join(' · ');
    if (isFinal) R.place.textContent = entries.length > 1 ? lang.winners : lang.winner;
    fit(R.name, 0.45);
    const cr = R.card.getBoundingClientRect();
    burst(cr.left + cr.width / 2, cr.top + cr.height * 0.35, color, isFinal ? 220 : big ? 140 : 90);
    hit();
    if (isFinal) { fanfare(); rain(fast ? 3000 : 10000, color); }
    // сколько голосов — столько звёзд с флагом страны взлетает вверх
    entries.forEach((e) => flagStars(S.teamById.get(e.id), e.count, fast ? 900 : isFinal ? 2600 : big ? 2200 : 1300));
    const cnt = entries[0].count;
    R.count.querySelector('span').textContent = lang.votes(cnt);
    R.count.querySelector('b').style.minWidth = String(cnt).length * 0.8 + 'em';
    await countUp(R.count.querySelector('b'), cnt, fast ? 400 : isFinal ? 2400 : big ? 2000 : 1100, 0, () => { if (!fast) tick(0.35); });
    restart(R.count, 'pop');

    if (isFinal) {
      await wait(fast ? 800 : 9000);
      // переход к итоговому табло
      renderBoard(state);
      R.box.classList.add('out');
      await wait(700);
      hideReveal();
      const s = S.slots[entries[0].pos];
      const r = s.card.getBoundingClientRect();
      burst(r.left + r.width / 2, r.top + r.height / 2, color, 120);
      return;
    }
    await wait(fast ? 300 : big ? 1500 : 900);
    await flyToSlot(state, entries[0], fast);
  }

  async function flyToSlot(state, e, fast) {
    const s = S.slots[e.pos];
    const from = R.card.getBoundingClientRect();
    fillSlot(s, e, Object.assign({}, state, { final: false }));
    s.slot.classList.add('in');
    const to = s.card.getBoundingClientRect();
    const clone = s.card.cloneNode(true);
    clone.classList.add('slot__card--fly');
    Object.assign(clone.style, { left: to.left + 'px', top: to.top + 'px', width: to.width + 'px', height: to.height + 'px' });
    s.card.style.visibility = 'hidden';
    $('#flyLayer').append(clone);
    const sc = Math.min(1.6, from.width / to.width);
    const dx = from.left + from.width / 2 - (to.left + to.width / 2);
    const dy = from.top + from.height / 2 - (to.top + to.height / 2);
    R.box.classList.add('out');
    const anim = clone.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(${sc})`, opacity: 0.4 },
      { transform: `translate(${dx * 0.4}px, ${dy * 0.4 - u() * 6}px) scale(${1 + (sc - 1) * 0.5})`, opacity: 1, offset: 0.45 },
      { transform: 'none', opacity: 1 },
    ], { duration: fast ? 450 : 900, easing: 'cubic-bezier(.5,0,.15,1)' });
    await anim.finished.catch(() => {});
    clone.remove();
    s.card.style.visibility = '';
    hideReveal();
    restart(s.slot, 'flash');
    const r = s.card.getBoundingClientRect();
    burst(r.left + r.width * 0.2, r.top + r.height / 2, S.teamById.get(e.id).color, fast ? 30 : 70);
    chime();
    await wait(fast ? 100 : 350);
  }

  function celebrateStatic(state) {
    if (!state.winners) return;
    const s = S.slots[0];
    setTimeout(() => {
      const r = s.card.getBoundingClientRect();
      burst(r.left + r.width / 2, r.top + r.height / 2, S.teamById.get(state.winners[0]).color, 90);
    }, 900);
  }

  function flash() {
    const f = el('div', 'flash');
    document.body.append(f);
    setTimeout(() => f.remove(), 900);
  }

  /* ═════════════ конфетти и блёстки ═════════════ */

  const confCanvas = $('#confetti');
  const cctx = confCanvas.getContext('2d');
  let confParts = [];
  let confRunning = false;
  let rainUntil = 0;
  let rainColor = null;
  function sizeCanvas(cv, ctx) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(cv.clientWidth * dpr);
    cv.height = Math.round(cv.clientHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function kick() {
    if (!confRunning) { confRunning = true; confCanvas.classList.remove('is-idle'); requestAnimationFrame(confLoop); }
  }
  function part(x, y, vx, vy, k, color, max, g) {
    return {
      x, y, vx, vy, g: g * k,
      w: (5 + Math.random() * 7) * k,
      h: (3 + Math.random() * 4) * k,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.35,
      life: 0, max,
      star: Math.random() < 0.25,
      color,
    };
  }
  function burst(x, y, color, n) {
    const k = u() / 10.8;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (3 + Math.random() * 9) * k;
      const c = Math.random() < 0.55 ? color : rnd(GOLD);
      confParts.push(part(x, y, Math.cos(a) * sp, Math.sin(a) * sp - 6 * k, k, c, 60 + Math.random() * 50, 0.28));
    }
    kick();
  }
  function rain(ms, color) {
    rainUntil = performance.now() + ms;
    rainColor = color || null;
    kick();
  }
  function stopRain() { rainUntil = 0; }
  function spawnRain() {
    const k = u() / 10.8;
    const W = confCanvas.clientWidth;
    for (let i = 0; i < 4; i++) {
      const c = rainColor && Math.random() < 0.5 ? rainColor : rnd(GOLD.concat(['#7C5CFF', '#4FA3FF', '#FF4FB8', '#FFFFFF']));
      const p = part(Math.random() * W, -20, (Math.random() - 0.5) * 2 * k, (2 + Math.random() * 3) * k, k, c, 400, 0.04);
      p.vr = (Math.random() - 0.5) * 0.2;
      confParts.push(p);
    }
  }
  function drawStar(ctx, x, y, r) {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const rr = i % 2 ? r * 0.35 : r;
      const a = (i * Math.PI) / 4;
      ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
  }
  function confLoop() {
    const W = confCanvas.clientWidth, H = confCanvas.clientHeight;
    cctx.clearRect(0, 0, W, H);
    if (performance.now() < rainUntil) spawnRain();
    confParts = confParts.filter((p) => p.life < p.max && p.y < H + 40);
    if (confParts.length > 1400) confParts.splice(0, confParts.length - 1400);
    for (const p of confParts) {
      p.life++;
      p.vx *= 0.985;
      p.vy = p.vy * 0.985 + p.g;
      p.x += p.vx + (p.max > 300 ? Math.sin((p.life + p.rot * 30) / 18) * 0.6 : 0);
      p.y += p.vy;
      p.rot += p.vr;
      const alpha = 1 - Math.max(0, (p.life - p.max * 0.6) / (p.max * 0.4));
      cctx.globalAlpha = alpha;
      cctx.fillStyle = p.color;
      if (p.star) {
        drawStar(cctx, p.x, p.y, p.w * 0.9);
      } else {
        cctx.save();
        cctx.translate(p.x, p.y);
        cctx.rotate(p.rot);
        cctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.rot * 2)) + 1);
        cctx.restore();
      }
    }
    cctx.globalAlpha = 1;
    if (confParts.length || performance.now() < rainUntil) requestAnimationFrame(confLoop);
    else { confRunning = false; cctx.clearRect(0, 0, W, H); confCanvas.classList.add('is-idle'); }
  }

  /* «Небо» из звёзд голосов. Холст занимает только верхнюю полосу экрана (там живут звёзды),
     перерисовывается ~24 раза в секунду и только пока на небе есть звёзды.
     Фоновые искры — лёгкие CSS-звёздочки (.twinkles), а не холст на весь экран. */
  const SKY = { cv: null, ctx: null, running: false };
  function sparkles() {
    SKY.cv = $('#sparkles');
    SKY.ctx = SKY.cv.getContext('2d');
    sizeCanvas(SKY.cv, SKY.ctx);
    window.addEventListener('resize', () => { sizeCanvas(SKY.cv, SKY.ctx); kickSky(); });
    kickSky();
  }
  function kickSky() {
    if (!SKY.ctx || SKY.running || !FS.sky.length) return;
    SKY.running = true;
    let last = performance.now();
    let acc = 1000;
    function frame(now) {
      const dt = Math.min(100, now - last);
      last = now;
      acc += dt;
      const W = SKY.cv.clientWidth, H = SKY.cv.clientHeight;
      if (!FS.sky.length) { SKY.ctx.clearRect(0, 0, W, H); SKY.running = false; return; }
      if (acc >= 41) {
        SKY.ctx.clearRect(0, 0, W, H);
        // координаты звёзд — доли высоты всего экрана, холст — только его верх
        drawSky(SKY.ctx, W, FS.cv.clientHeight || window.innerHeight, acc);
        acc = 0;
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  /* ═════════════ звук (включается клавишей S) ═════════════ */

  function tone(f, t0, dur, vol, type = 'sine') {
    const ac = S.sound;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type;
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(ac.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }
  function noise(seconds) {
    const ac = S.sound;
    const buf = ac.createBuffer(1, Math.max(1, Math.floor(ac.sampleRate * seconds)), ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = ac.createBufferSource();
    src.buffer = buf;
    return src;
  }
  function chime() {
    if (!S.sound) return;
    const t0 = S.sound.currentTime;
    [[1046.5, 0], [1568, 0.09], [2093, 0.18]].forEach(([f, dt]) => tone(f, t0 + dt, 0.9, 0.16));
  }
  function tick(vol = 1) {
    if (!S.sound) return;
    tone(1800, S.sound.currentTime, 0.05, 0.05 * vol, 'square');
  }
  function drumroll(seconds) {
    if (!S.sound) return;
    const ac = S.sound;
    const t0 = ac.currentTime;
    const src = noise(seconds + 0.1);
    const bp = ac.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 900;
    bp.Q.value = 0.8;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    // быстрые удары с нарастанием громкости
    const hits = Math.floor(seconds * 22);
    for (let i = 0; i < hits; i++) {
      const t = t0 + i / 22;
      const v = 0.05 + 0.3 * Math.pow(i / hits, 2);
      g.gain.setValueAtTime(v, t);
      g.gain.exponentialRampToValueAtTime(v * 0.25, t + 0.04);
    }
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + seconds + 0.05);
    src.connect(bp).connect(g).connect(ac.destination);
    src.start(t0);
  }
  function hit() {
    if (!S.sound) return;
    const ac = S.sound;
    const t0 = ac.currentTime;
    const src = noise(1.6);
    const hp = ac.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 5000;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.35, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.5);
    src.connect(hp).connect(g).connect(ac.destination);
    src.start(t0);
    const o = ac.createOscillator();
    const og = ac.createGain();
    o.frequency.setValueAtTime(140, t0);
    o.frequency.exponentialRampToValueAtTime(45, t0 + 0.3);
    og.gain.setValueAtTime(0.6, t0);
    og.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.45);
    o.connect(og).connect(ac.destination);
    o.start(t0);
    o.stop(t0 + 0.5);
  }
  function fanfare(short) {
    if (!S.sound) return;
    const t0 = S.sound.currentTime + 0.05;
    const notes = short ? [[523.25, 0], [659.25, 0.12], [783.99, 0.24], [1046.5, 0.36]]
      : [[392, 0], [523.25, 0.16], [659.25, 0.32], [783.99, 0.48], [659.25, 0.72], [783.99, 0.86], [1046.5, 1.0]];
    notes.forEach(([f, dt], i) => {
      const last = i === notes.length - 1;
      tone(f, t0 + dt, last ? 1.8 : 0.35, 0.09, 'sawtooth');
      tone(f * 2, t0 + dt, last ? 1.8 : 0.35, 0.03, 'triangle');
    });
  }

  /* ═════════════ демо и репетиция (только на этом экране, в базу не попадают) ═════════════ */

  /* ═════════════ звёзды голосов ═════════════
     Каждый голос — золотая звезда (страна не раскрывается). Она поднимается снизу вверх
     петлями-овалами с лёгким сносом в сторону и остаётся сиять наверху — «звёздное небо» растёт.
     В церемонии: сколько голосов у страны — столько звёзд с её флагом взлетает вверх. */
  const reducedMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const FS = { cv: $('#flyStars'), ctx: null, list: [], running: false, sky: [] };
  FS.ctx = FS.cv.getContext('2d');
  const SKY_MAX = 700;
  const flagImgs = new Map();
  function flagImage(t) {
    let i = flagImgs.get(t.flag);
    if (!i) { i = new Image(); i.decoding = 'async'; i.src = flagUrl(t); flagImgs.set(t.flag, i); }
    return i;
  }
  function skyStar() {
    // наверху гуще, ниже — реже
    return { x: 0.01 + Math.random() * 0.98, y: 0.008 + Math.pow(Math.random(), 1.6) * 0.15, r: 0.55 + Math.random() * 0.75, ph: Math.random() * 6.28, sp: 0.0012 + Math.random() * 0.002 };
  }
  // «небо» = все голоса (кроме звёзд, которые ещё летят)
  function setSky(total) {
    const flying = FS.list.filter((s) => s.kind === 'gold').length;
    const want = Math.max(0, Math.min(SKY_MAX, total - flying));
    while (FS.sky.length > want) FS.sky.pop();
    while (FS.sky.length < want) FS.sky.push(skyStar());
    kickSky();
  }
  function avoidRect() {
    if (S.mode === 'results') return R.box.hidden ? null : R.card.getBoundingClientRect();
    const q = $('#qrBox .qr__frame');
    return q ? q.getBoundingClientRect() : null;
  }
  function laneX(rect, W, margin) {
    if (!rect) return W * (0.05 + Math.random() * 0.9);
    const a = [W * 0.025, rect.left - margin];
    const b = [rect.right + margin, W * 0.975];
    const la = Math.max(0, a[1] - a[0]);
    const lb = Math.max(0, b[1] - b[0]);
    if (la + lb <= 0) return Math.random() < 0.5 ? W * 0.03 : W * 0.97;
    const k = Math.random() * (la + lb);
    return k < la ? a[0] + k : b[0] + (k - la);
  }
  function inLane(x, rect, W, margin) {
    if (!rect) return Math.max(W * 0.02, Math.min(W * 0.98, x));
    if (x < (rect.left + rect.right) / 2) return Math.max(W * 0.02, Math.min(rect.left - margin, x));
    return Math.min(W * 0.98, Math.max(rect.right + margin, x));
  }
  function makeStar(kind, team, opts = {}) {
    const W = FS.cv.clientWidth;
    const H = FS.cv.clientHeight;
    const k = u() / 10.8;
    const Ry = Math.max(46, H * 0.052) * (0.85 + Math.random() * 0.35);
    const Rx = Ry * (1.15 + Math.random() * 0.5); // петли — овалы, шире, чем выше
    const margin = Rx + 18 * k;
    const rect = avoidRect();
    const x0 = laneX(rect, W, margin);
    const drift = (Math.random() < 0.5 ? -1 : 1) * W * (0.03 + Math.random() * 0.06);
    const gold = kind === 'gold';
    const sky = gold ? skyStar() : null;
    return {
      kind, team,
      img: team ? flagImage(team) : null,
      color: team ? team.color : '#F5CF72',
      x0, y0: H + 30 * k,
      xs: inLane(x0 + drift, rect, W, margin),
      ys: gold ? sky.y * H : -60 * k,
      sky,
      Rx, Ry,
      loops: (gold ? 2.6 : 2) + Math.random() * 1.2,
      dir: Math.random() < 0.5 ? -1 : 1,
      size: (gold ? 9 : 17) * k * (0.85 + Math.random() * 0.35),
      spin: (Math.random() - 0.5) * 3,
      t0: performance.now() + (opts.delay || 0),
      dur: opts.dur || (gold ? 5200 + Math.random() * 1600 : 3600 + Math.random() * 1200),
      trail: [],
    };
  }
  function starPos(s, p) {
    const sm = p * p * (3 - 2 * p);
    const bx = s.x0 + (s.xs - s.x0) * sm;
    const by = s.y0 + (s.ys - s.y0) * p;
    const damp = p < 0.06 ? p / 0.06 : p > 0.8 ? Math.max(0, 1 - (p - 0.8) / 0.2) : 1;
    const a = p * s.loops * Math.PI * 2;
    return [bx + s.dir * Math.sin(a) * s.Rx * damp, by - (1 - Math.cos(a)) * s.Ry * damp];
  }
  function launchStar() {
    if (document.hidden || reducedMotion || FS.list.length > 90) return; // небо пополнит setSky
    FS.list.push(makeStar('gold', null));
    kickStars();
  }
  function flagStars(team, count, spread) {
    if (!team || !count || reducedMotion) return;
    const n = Math.min(count, 70);
    for (let i = 0; i < n; i++) FS.list.push(makeStar('flag', team, { delay: (i / n) * spread + Math.random() * 120 }));
    kickStars();
  }
  function kickStars() {
    if (!FS.running) { FS.running = true; FS.cv.classList.remove('is-idle'); requestAnimationFrame(starLoop); }
  }
  function starPath(ctx, r) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rr = i % 2 ? r * 0.46 : r;
      const a = (i * Math.PI) / 5 - Math.PI / 2;
      ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
  }
  function drawGold(ctx, s, x, y, rot, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.shadowColor = 'rgba(255, 214, 120, .95)';
    ctx.shadowBlur = s.size * 2.2;
    const g = ctx.createRadialGradient(0, -s.size * 0.2, 0, 0, 0, s.size);
    g.addColorStop(0, '#FFFBEA');
    g.addColorStop(0.45, '#FFE08A');
    g.addColorStop(1, '#E9B949');
    ctx.fillStyle = g;
    starPath(ctx, s.size);
    ctx.fill();
    ctx.restore();
  }
  function drawFlag(ctx, s, x, y, rot, alpha) {
    const r = s.size;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(rot * 0.35);
    ctx.shadowColor = s.color;
    ctx.shadowBlur = r * 1.4;
    ctx.fillStyle = s.color;
    starPath(ctx, r * 1.12);
    ctx.fill();
    ctx.shadowBlur = 0;
    starPath(ctx, r);
    ctx.save();
    ctx.clip();
    if (s.img && s.img.complete && s.img.naturalWidth) ctx.drawImage(s.img, -r * 1.34, -r, r * 2.68, r * 2);
    else { ctx.fillStyle = s.color; ctx.fillRect(-r, -r, r * 2, r * 2); }
    ctx.restore();
    ctx.lineWidth = Math.max(1.5, r * 0.12);
    ctx.strokeStyle = '#FFE08A';
    starPath(ctx, r);
    ctx.stroke();
    ctx.restore();
  }
  function starLoop(now) {
    const ctx = FS.ctx;
    const W = FS.cv.clientWidth;
    const H = FS.cv.clientHeight;
    ctx.clearRect(0, 0, W, H);
    const keep = [];
    for (const s of FS.list) {
      const p = (now - s.t0) / s.dur;
      if (p < 0) { keep.push(s); continue; }
      if (p >= 1) {
        if (s.kind === 'gold') {
          FS.sky.push(s.sky);
          if (FS.sky.length > SKY_MAX) FS.sky.splice((Math.random() * FS.sky.length) | 0, 1);
          s.sky.flash = 1;
          kickSky();
        }
        continue;
      }
      keep.push(s);
      const [x, y] = starPos(s, p);
      s.trail.push(x, y);
      if (s.trail.length > 36) s.trail.splice(0, 2);
      const alpha = s.kind === 'gold' ? Math.min(1, p * 8) : Math.min(1, p * 6, (1 - p) * 5);
      // светящийся след
      const tl = s.trail.length / 2;
      for (let i = 0; i < tl - 1; i++) {
        const a = (i / tl) * 0.55 * alpha;
        ctx.globalAlpha = a;
        ctx.fillStyle = s.kind === 'flag' ? s.color : '#FFE7A3';
        ctx.beginPath();
        ctx.arc(s.trail[i * 2], s.trail[i * 2 + 1], s.size * (0.12 + (i / tl) * 0.3), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      const rot = s.spin * p * Math.PI;
      if (s.kind !== 'flag') drawGold(ctx, s, x, y, rot, alpha);
      else drawFlag(ctx, s, x, y, rot, alpha);
    }
    FS.list = keep;
    if (FS.list.length) requestAnimationFrame(starLoop);
    else { FS.running = false; ctx.clearRect(0, 0, W, H); FS.cv.classList.add('is-idle'); }
  }
  // небо из звёзд рисуется на фоновом холсте вместе с блёстками
  function drawSky(ctx, W, H, dt) {
    for (const st of FS.sky) {
      st.ph += st.sp * dt;
      let a = 0.45 + 0.55 * Math.pow((Math.sin(st.ph) + 1) / 2, 2);
      let r = st.r * u() * 0.42;
      if (st.flash) { a = 1; r *= 1 + st.flash * 2.5; st.flash = Math.max(0, st.flash - dt / 700); }
      const x = st.x * W;
      const y = st.y * H;
      ctx.globalAlpha = a;
      ctx.fillStyle = '#FFE39A';
      ctx.beginPath();
      ctx.moveTo(x, y - r * 2.2); ctx.quadraticCurveTo(x, y, x + r * 2.2, y);
      ctx.quadraticCurveTo(x, y, x, y + r * 2.2); ctx.quadraticCurveTo(x, y, x - r * 2.2, y);
      ctx.quadraticCurveTo(x, y, x, y - r * 2.2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /* ═════════════ раунды ═════════════ */
  function renderRound() {
    const tag = $('#roundTag');
    tag.hidden = S.round <= 1 || S.mode === 'results';
    tag.textContent = tr().roundN(S.round);
  }
  function renderFeedLabel() {
    $('#feedLabel').textContent = S.round > 1 ? `${tr().roundN(S.round)} · ${tr().feed}` : tr().feed;
    renderRound();
  }
  async function showRound(n) {
    const box = $('#rover');
    $('#roverTitle').textContent = tr().roundN(n);
    $('#roverSub').textContent = tr().roundSub;
    box.hidden = false;
    restart(box, 'show');
    fanfare(true);
    rain(3200);
    for (let i = 0; i < 16; i++) setTimeout(launchStarBurst, 200 + i * 110);
    await wait(4600);
    box.classList.remove('show');
    await wait(600);
    if (!box.classList.contains('show')) box.hidden = true;
  }
  // праздничные звёзды при начале раунда (не добавляются в «небо»)
  function launchStarBurst() {
    if (reducedMotion || document.hidden) return;
    const s = makeStar('gold', null, { dur: 3000 + Math.random() * 1200 });
    s.ys = -40;
    s.kind = 'burst';
    s.sky = null;
    FS.list.push(s);
    kickStars();
  }

  const DEMO_NAMES = ['Айдана Серікқызы', 'Тимур Ахметов', 'Алихан Жумабеков', 'Дана Ким', 'Арман Нурланов', 'Аружан Касымова',
    'Мирас Абдрахманов', 'Амина Оспанова', 'Даниял Сагинтаев', 'Томирис Бекова', 'Ernar Tulegenov', 'Sofia Lee', 'Нұрсұлтан Ермеков',
    'Камила Ибраимова', 'Ансар Мусин', 'Әлия Жақсыбекова'];
  let demoTimer = null;
  function demo() {
    if (S.mode !== 'vote') return;
    const c = S.config;
    const teacher = Math.random() < 0.2;
    const last = S.queue.length ? S.queue[S.queue.length - 1].totals : S.shown;
    const totals = {
      total: last.total + 1,
      students: last.students + (teacher ? 0 : 1),
      teachers: last.teachers + (teacher ? 1 : 0),
    };
    const v = {
      id: 'demo-' + Math.random().toString(36).slice(2),
      name: rnd(DEMO_NAMES).split(' ')[0],
      role: teacher ? 'teacher' : 'student',
      group: teacher ? '' : `${rnd(c.grades)}${c.letters.length ? rnd(c.letters) : ''}`,
      no: totals.total,
      totals,
    };
    S.demoActive = true;
    enqueue(v);
    // демо-голоса исчезают через 25 секунд
    clearTimeout(demoTimer);
    demoTimer = setTimeout(() => {
      S.demoActive = false;
      S.feed = S.feed.filter((x) => !String(x.id).startsWith('demo-'));
      renderFeed();
      setTotals(S.totals, false);
    }, 25000);
  }

  // Репетиция церемонии на случайных числах: клавиша R, дальше → и ←, выход — Esc
  function previewView() {
    const p = S.preview;
    const stepOf = new Map();
    p.steps.forEach((s, i) => s.forEach((id) => stepOf.set(id, i)));
    const n = p.steps.length;
    return {
      active: true, at: 'preview', n, reveal: p.reveal, total: p.total, places: p.table.length,
      revealed: p.table.filter((e) => stepOf.get(e.id) < p.reveal).map((e) => Object.assign({ step: stepOf.get(e.id) }, e)),
      final: p.reveal === n, winners: p.reveal === n ? p.steps[n - 1] : null,
    };
  }
  function startPreview(quiet) {
    const table = S.teams.map((t) => ({ id: t.id, count: 3 + ((Math.random() * 40) | 0) }));
    table.sort((a, b) => b.count - a.count);
    let rank = 0, prev = null;
    table.forEach((e, i) => { if (e.count !== prev) { rank = i + 1; prev = e.count; } e.rank = rank; e.pos = i; });
    const steps = table.filter((e) => e.rank !== 1).reverse().map((e) => [e.id]);
    steps.push(table.filter((e) => e.rank === 1).map((e) => e.id));
    S.preview = { table, steps, total: table.reduce((s, e) => s + e.count, 0), reveal: 0 };
    pushResults(previewView());
    if (!quiet) toast('Репетиция итогов (числа случайные): → следующее место, ← назад, Esc — выход');
  }
  function stopPreview(quiet) {
    S.preview = null;
    S.resQueue = [];
    pushResults(S.serverRes);
    if (!quiet) toast('Репетиция завершена');
  }

  /* ═════════════ управление церемонией с экрана (пульт/клавиатура) ═════════════ */

  let lastCmd = 0;
  async function command(action) {
    const now = Date.now();
    if (now - lastCmd < 450) return;
    lastCmd = now;
    if (S.preview) {
      const n = S.preview.steps.length;
      S.preview.reveal = Math.max(0, Math.min(n, S.preview.reveal + (action === 'next' ? 1 : -1)));
      pushResults(previewView());
      return;
    }
    if (S.settings.stage !== 'results') return;
    // экран открыт без пароля: листать места с клавиатуры может только вошедший организатор
    const adm = MCV.admin.token();
    if (!adm) { toast('Места открываются из панели организатора (или откройте экран кнопкой из панели)'); return; }
    try {
      const r = await MCV.call('results', { action, adm });
      if (r.ok && r.results) { S.serverRes = r.results; pushResults(r.results); }
      else if (r.error === 'auth') { MCV.admin.clear(); toast('Вход организатора истёк — листайте места из панели'); }
      else if (!r.ok) toast(MCV.NET_TEXT[r.error] || 'Не получилось: ' + r.error);
    } catch (e) { toast('Нет связи с сервером'); }
  }

  /* ═════════════ таймер закрытия голосования ═════════════ */

  const CD = { timer: null, last: null, final: false };
  function fmtLeft(ms) {
    const sec = Math.ceil(ms / 1000);
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  }
  function updateCountdown() {
    const dl = S.settings.open && S.mode === 'vote' ? S.settings.deadline : null;
    const box = $('#cd');
    if (!dl) {
      box.hidden = true;
      clearInterval(CD.timer);
      CD.timer = null;
      if (CD.final) finalDone(!S.settings.open);
      return;
    }
    const left = Math.max(0, dl - (Date.now() + S.offset));
    box.hidden = false;
    $('#cdNum').textContent = fmtLeft(left);
    box.classList.toggle('is-hot', left <= 60000);
    if (left <= 10000) showFinal(Math.ceil(left / 1000));
    else if (CD.final) hideFinal();
    if (!CD.timer) CD.timer = setInterval(updateCountdown, 200);
  }
  function showFinal(sec) {
    const f = $('#final10');
    if (!CD.final) {
      CD.final = true;
      f.classList.remove('is-done');
      f.hidden = false;
      $('#f10txt').textContent = tr().cdLast;
      requestAnimationFrame(() => f.classList.add('show'));
    }
    if (CD.last === sec) return;
    CD.last = sec;
    const b = $('#f10num');
    b.textContent = String(sec);
    b.classList.remove('pop');
    void b.offsetWidth;
    b.classList.add('pop');
    tick(sec <= 3 ? 3 : 1.6);
  }
  function hideFinal() {
    const f = $('#final10');
    CD.final = false;
    CD.last = null;
    f.classList.remove('show');
    setTimeout(() => { if (!CD.final) f.hidden = true; }, 400);
  }
  // время вышло: «0» и надпись «Голосование завершено», затем экран возвращается
  function finalDone(closed) {
    if (!closed) { hideFinal(); return; }
    const f = $('#final10');
    CD.final = false;
    CD.last = null;
    f.classList.add('is-done');
    $('#f10num').textContent = '0';
    $('#f10txt').textContent = tr().closed;
    hit();
    setTimeout(() => {
      if (CD.final) return;
      f.classList.remove('show');
      setTimeout(() => { if (!CD.final) { f.hidden = true; f.classList.remove('is-done'); } }, 400);
    }, 2800);
  }

  /* ═════════════ связь с сервером ═════════════ */

  function applySettings(s) {
    S.settings = Object.assign({}, S.settings, s);
    if (s.round && s.round !== S.round) { S.round = s.round; renderFeedLabel(); }
    if (typeof s.now === 'number') S.offset = s.now - Date.now();
    applyOpen();
    updateCountdown();
    startLang(false);
  }

  function onInit(d) {
    S.config = d.config;
    S.offset = d.now - Date.now();
    const teamsChanged = S.teams.map((t) => t.id).join() !== d.teams.map((t) => t.id).join();
    S.teams = d.teams;
    S.teamById = new Map(S.teams.map((t) => [t.id, t]));
    S.totals = d.totals;
    S.round = d.settings.round || 1;
    setSky(d.totals.total);
    S.queue = [];
    S.feed = d.voters.slice();
    // заранее загружаем флаги, чтобы «барабан» крутился без задержек
    S.teams.forEach((t) => flagImage(t));
    $('#label').textContent = d.config.label || '';
    if (d.config.logo) { const lg = $('#logo'); lg.src = d.config.logo; lg.hidden = false; }
    if (!S.started || teamsChanged) { buildRows(); buildBoard(); }
    if (!$('#lt')) makeLowerThird();
    showQr(d.qr);
    S.settings = Object.assign({}, S.settings, d.settings);
    applyOpen();
    updateCountdown();
    setTotals(d.totals, false);
    S.serverRes = d.results;
    if (!S.preview) {
      S.resQueue = [];
      if (!S.started) {
        S.mode = d.results.active ? 'results' : 'vote';
        if (d.results.active) { S.res = d.results; renderBoard(d.results); }
        setMode(S.mode, true);
      } else {
        pushResults(d.results);
      }
    }
    startLang(true);
    if (!S.started) {
      S.started = true;
      document.body.classList.remove('is-loading');
      if (S.mode === 'vote') requestAnimationFrame(intro);
      else {
        document.querySelectorAll('.col .team').forEach((r) => r.classList.add('in'));
        $('#qrBox').classList.add('in');
        cascadeBoard();
        if (S.res.final) celebrateStatic(S.res);
      }
    }
  }

  function setConn(ok) { $('#conn').hidden = ok; }

  /* Обработчики событий — те же, что получал экран прошлой версии из потока сервера */
  const HANDLERS = {};
  function on(name, fn) { HANDLERS[name] = fn; }
  function emit(name, d) { try { HANDLERS[name](d); } catch (err) { console.error(err); } }
  on('init', (d) => { setConn(true); onInit(d); });
  on('vote', (d) => {
    S.totals = d.totals;
    enqueue(Object.assign({}, d.voter, { totals: d.totals }));
  });
  on('unvote', (d) => {
    S.totals = d.totals;
    S.queue.forEach((v) => { if (v.id === d.id) v.dead = true; });
    dropFeed(d.id);
    if (!S.busy) setTotals(d.totals, false);
    setSky(d.totals.total);
  });
  on('reset', (d) => {
    S.totals = d.totals;
    S.queue = [];
    S.feed = [];
    S.round = d.round || 1;
    setSky(0);
    renderFeed();
    renderFeedLabel();
    setTotals(d.totals, false);
  });
  on('round', (d) => {
    const up = d.round > S.round;
    S.round = d.round;
    S.totals = d.totals;
    S.queue = [];
    S.feed = d.voters.slice();
    renderFeed();
    renderFeedLabel();
    setTotals(d.totals, false);
    if (up && S.mode === 'vote') showRound(d.round);
  });
  on('totals', (d) => {
    S.totals = d.totals;
    if (!S.busy) setTotals(d.totals, false);
    setSky(d.totals.total);
  });
  on('rename', (d) => {
    for (const v of S.feed) if (d.ids.includes(v.id)) Object.assign(v, { name: d.name, role: d.role, group: d.group });
    renderFeed();
  });
  on('teams', (d) => {
    S.teams = d.teams;
    S.teamById = new Map(S.teams.map((t) => [t.id, t]));
    S.teams.forEach((t) => flagImage(t));
    buildRows();
    buildBoard();
    renderRowNames();
    [...document.querySelectorAll('.col .team')].forEach((r, i) => setTimeout(() => r.classList.add('in'), 60 + i * 70));
  });
  on('config', (c) => { S.config = Object.assign({}, S.config, c); });
  on('settings', (s) => applySettings(s));
  on('results', (r) => {
    S.serverRes = r;
    if (!S.preview) pushResults(r);
  });
  on('qr', (q) => showQr(q));

  /* ═════════════ опрос Apps Script ═════════════
     Раз в ~2,5 с экран забирает компактное состояние и сам находит изменения: новые голоса
     (имя без страны), удалённые, исправленные имена, новый раунд, сброс, страны, настройки, итоги, QR. */
  const CFG = window.MCV_CONFIG || {};
  const POLL_MS = 2500;
  let last = null;
  let pollTimer = null;
  let fails = 0;
  let qrCache = { key: null, q: null };
  const withStatic = (c) => Object.assign({ title: CFG.title, subtitle: CFG.subtitle, label: CFG.label, logo: CFG.logo }, c);
  function joinUrl() { return new URL('join.html', location.href).href.split('#')[0].split('?')[0]; }
  function qrFrom(q) {
    if (qrCache.key !== q.key) {
      const url = joinUrl() + '#k=' + q.key;
      let m = window.MCVQR.matrix(url, 'H');
      if (m.version > 7) m = window.MCVQR.matrix(url, 'Q'); // длинный адрес сайта — код попроще, крупнее модули
      qrCache = { key: q.key, q: Object.assign({ url, short: url.replace(/^https?:\/\//, '') }, m) };
    }
    return Object.assign({}, qrCache.q, { round: q.round, nextAt: q.nextAt, period: q.period });
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const settingsKey = (st) => { const o = Object.assign({}, st); delete o.now; return JSON.stringify(o); };

  function apply(d) {
    const cfg = withStatic(d.config);
    if (!last) {
      emit('init', { config: cfg, teams: d.teams, settings: d.settings, totals: d.totals, voters: d.voters, results: d.results, qr: qrFrom(d.qr), now: d.now });
      last = d;
      return;
    }
    const prev = last;
    last = d;
    if (!same(prev.teams, d.teams)) emit('teams', { teams: d.teams });
    if (!same(prev.config, d.config)) emit('config', cfg);
    if (d.epoch !== prev.epoch) {
      // сброс: лента и счётчик с нуля
      emit('reset', { totals: d.totals, round: d.settings.round });
      prev.voters = [];
      prev.totals = { total: 0, students: 0, teachers: 0, round: 0 };
    }
    if (d.settings.round !== prev.settings.round) {
      emit('round', { round: d.settings.round, totals: d.totals, voters: d.voters, direction: d.settings.round > prev.settings.round ? 'next' : 'prev' });
    } else {
      const now = new Map(d.voters.map((v) => [v.id, v]));
      const was = new Map(prev.voters.map((v) => [v.id, v]));
      const maxNo = prev.voters.reduce((m, v) => Math.max(m, v.no), 0);
      const minNo = d.voters.length ? Math.min(...d.voters.map((v) => v.no)) : Infinity;
      // удалённые организатором голоса
      for (const v of prev.voters) {
        if (!now.has(v.id) && (d.voters.length < 24 || v.no >= minNo)) emit('unvote', { id: v.id, totals: d.totals });
      }
      // исправленные имена
      for (const v of d.voters) {
        const o = was.get(v.id);
        if (o && (o.name !== v.name || o.group !== v.group || o.role !== v.role)) emit('rename', { ids: [v.id], name: v.name, role: v.role, group: v.group });
      }
      // новые голоса — по порядку, счётчик растёт вместе с анимацией
      const fresh = d.voters.filter((v) => !was.has(v.id) && v.no > maxNo).sort((a, b) => a.no - b.no);
      const t = Object.assign({}, prev.totals);
      fresh.forEach((v, i) => {
        if (i === fresh.length - 1) Object.assign(t, d.totals);
        else {
          t.total++;
          if (v.role === 'teacher') t.teachers++; else t.students++;
          t.round = (t.round || 0) + 1;
        }
        emit('vote', { voter: v, totals: Object.assign({}, t) });
      });
      if (!fresh.length && !same(prev.totals, d.totals)) emit('totals', { totals: d.totals });
    }
    if (settingsKey(prev.settings) !== settingsKey(d.settings)) emit('settings', d.settings);
    if (!same(prev.results, d.results)) emit('results', d.results);
    if (prev.qr.key !== d.qr.key) emit('qr', qrFrom(d.qr));
  }

  async function tick() {
    clearTimeout(pollTimer);
    if (S.demoMode) return; // демонстрация: сервера ещё нет, опрашивать некого
    let d = null;
    try {
      const adm = MCV.admin.token();
      d = await MCV.call('screen', adm ? { adm } : {}, { retry: 1, timeout: 20000 });
      // организатор включил «экран только после входа»
      if (!d.ok && d.error === 'auth') { MCV.admin.clear(); MCV.admin.toLogin(); return; }
      if (!d.ok) throw Object.assign(new Error(d.error), { code: d.error });
      fails = 0;
      setConn(true);
    } catch (e) {
      if (e.code === 'auth') return; // переход на страницу входа
      fails++;
      setConn(false);
      if (MCV.NET_TEXT[e.code] && fails === 1 && e.code !== 'network' && e.code !== 'timeout') toast(MCV.NET_TEXT[e.code]);
      pollTimer = setTimeout(tick, Math.min(15000, POLL_MS * (fails + 1)));
      return;
    }
    try { apply(d); } catch (err) { console.error(err); }
    // вкладка скрыта — опрашиваем реже (бережём квоты Apps Script)
    pollTimer = setTimeout(tick, document.hidden ? 15000 : POLL_MS);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && last && !S.demoMode) tick(); });
  function connect() { tick(); }

  /* ═════════════ клавиатура и мелочи ═════════════ */

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, 2600);
  }

  $('#hint').textContent = 'F — полный экран · A — панель организатора · L — язык · S — звук · W — снег · D — демо-голос · R — репетиция итогов · → / ← — следующее / предыдущее место';

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !S.started) return;
    switch (e.code) {
      case 'KeyF':
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen().catch(() => {});
        break;
      case 'ArrowRight': case 'ArrowDown': case 'PageDown': case 'Enter': case 'NumpadEnter':
        e.preventDefault();
        command('next');
        break;
      case 'ArrowLeft': case 'ArrowUp': case 'PageUp':
        e.preventDefault();
        command('prev');
        break;
      case 'Escape':
        if (S.preview) stopPreview();
        break;
      case 'KeyR':
        if (S.preview) stopPreview();
        else if (S.settings.stage === 'results') toast('Сейчас идёт настоящая церемония — репетиция недоступна');
        else startPreview();
        break;
      case 'KeyW': { // снег вкл/выкл, запоминается на этом компьютере
        const fx = window.MCV_FX;
        if (fx && fx.snow) toast(fx.snow(!fx.snowOn()) ? 'Снег включён' : 'Снег выключен');
        break;
      }
      case 'KeyA': // панель организатора — в новой вкладке, чтобы экран в зале не прерывался
        window.open('admin.html', '_blank', 'noopener');
        break;
      case 'KeyL': {
        const modes = ['auto', 'ru', 'kk', 'en'];
        S.localLang = modes[(modes.indexOf(langMode()) + 1) % modes.length];
        startLang(false);
        toast('Язык экрана: ' + { auto: 'авто (RU → KZ → EN)', ru: 'русский', kk: 'қазақша', en: 'English' }[S.localLang]);
        break;
      }
      case 'KeyS':
        if (!S.sound) {
          try { S.sound = new (window.AudioContext || window.webkitAudioContext)(); chime(); toast('Звук включён'); } catch (_) { /* */ }
        } else { S.sound.close(); S.sound = null; toast('Звук выключен'); }
        break;
      case 'KeyD':
        if (S.mode !== 'vote') break;
        if (e.shiftKey) { for (let i = 0; i < 6; i++) setTimeout(demo, i * 150); } else demo();
        toast('Демо: голос виден только на этом экране и исчезнет через 25 с');
        break;
      default:
    }
  });
  document.addEventListener('dblclick', () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
  });

  // прятать подсказку и курсор, когда мышь не двигается
  let idle;
  function wake() {
    $('#hint').classList.remove('off');
    $('#admLink').classList.remove('off');
    document.body.classList.remove('hide-cursor');
    clearTimeout(idle);
    idle = setTimeout(() => {
      $('#hint').classList.add('off');
      $('#admLink').classList.add('off');
      document.body.classList.add('hide-cursor');
    }, 6000);
  }
  document.addEventListener('mousemove', wake);
  wake();

  let rz;
  window.addEventListener('resize', () => {
    sizeCanvas(confCanvas, cctx);
    sizeCanvas(FS.cv, FS.ctx);
    clearTimeout(rz);
    rz = setTimeout(() => { if (S.started) applyTexts(); }, 150);
  });

  // шрифты грузятся позже первой отрисовки — длинные названия подгоняем ещё раз
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => { if (S.started) applyTexts(); }).catch(() => {});
  }

  /* ═════════════ демонстрация: адрес Apps Script ещё не указан ═════════════
     Экран показывает страны по умолчанию, примерные голоса и репетицию церемонии по кругу.
     Ничего не отправляется и не сохраняется. */
  const DEMO_TEAMS = [
    ['kz', 'Казахстан', 'Қазақстан', 'Kazakhstan', '#22D3EE'], ['se', 'Швеция', 'Швеция', 'Sweden', '#FFD43B'],
    ['it', 'Италия', 'Италия', 'Italy', '#2EE59D'], ['fr', 'Франция', 'Франция', 'France', '#7B72FF'],
    ['es', 'Испания', 'Испания', 'Spain', '#FF8A3D'], ['gb', 'Великобритания', 'Ұлыбритания', 'United Kingdom', '#FF4D6A'],
    ['no', 'Норвегия', 'Норвегия', 'Norway', '#C06BFF'], ['gr', 'Греция', 'Грекия', 'Greece', '#4F9DFF'],
    ['ua', 'Украина', 'Украина', 'Ukraine', '#A8E63A'], ['de', 'Германия', 'Германия', 'Germany', '#FF5CC8'],
  ];
  function demoQr(now) {
    const period = 60000;
    return { key: 'demo000000', round: 1, nextAt: (Math.floor(now / period) + 1) * period, period };
  }
  function demoMode() {
    S.demoMode = true;
    document.body.classList.add('is-demo');
    $('#demoBadge').hidden = false;
    const now = Date.now();
    apply({
      ok: true, epoch: 'demo', ver: 'demo', now,
      config: { grades: [9, 10, 11, 12], letters: ['А', 'Б', 'В', 'Г'], requireFullName: true, uniqueTeam: true, screenNames: 'first_class' },
      teams: DEMO_TEAMS.map(([id, ru, kk, en, color]) => ({ id, flag: id, name: { ru, kk, en }, color })),
      settings: { open: true, stage: 'vote', lang: 'auto', auto: false, round: 1, deadline: null, now },
      totals: { total: 0, students: 0, teachers: 0, people: 0, round: 0 },
      voters: [], results: { active: false }, qr: demoQr(now),
    });
    // QR-код «меняется» по таймеру, как настоящий
    setInterval(() => emit('qr', qrFrom(demoQr(Date.now()))), 60000);
    // примерные голоса
    const votes = () => {
      if (S.mode === 'vote' && !S.preview && !document.hidden && S.queue.length < 3) demo();
      setTimeout(votes, 1800 + Math.random() * 3200);
    };
    setTimeout(votes, 3500);
    // раз в пару минут — церемония итогов на случайных числах
    const cycle = async () => {
      await wait(50000);
      if (!S.preview && S.mode === 'vote') {
        startPreview(true);
        await wait(4500);
        while (S.preview && S.preview.reveal < S.preview.steps.length) {
          while (S.resBusy) await wait(300);
          await wait(2400);
          if (!S.preview) break;
          S.preview.reveal++;
          pushResults(previewView());
          await wait(400);
        }
        while (S.resBusy) await wait(300);
        await wait(16000);
        if (S.preview) stopPreview(true);
      }
      cycle();
    };
    cycle();
  }

  sizeCanvas(confCanvas, cctx);
  sizeCanvas(FS.cv, FS.ctx);
  sparkles();
  if (!CFG.apiUrl) demoMode();
  else connect();
})();
