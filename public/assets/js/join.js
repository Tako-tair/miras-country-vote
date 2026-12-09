/* Телефон: имя → роль → класс/предмет → голос за страну */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function hexA(hex, a) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return `rgba(255,255,255,${a})`;
    const n = parseInt(m[1], 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  /* ───────────── тексты ───────────── */
  function ruPlural(n, f) {
    const a = Math.abs(n) % 100;
    const b = a % 10;
    if (a > 10 && a < 20) return f[2];
    if (b > 1 && b < 5) return f[1];
    if (b === 1) return f[0];
    return f[2];
  }

  const T = {
    ru: {
      nameTitle: 'Как вас зовут?',
      nameSub: 'Имя и фамилия — так вас покажут на большом экране',
      namePh: 'Имя Фамилия',
      next: 'Далее', back: 'Назад',
      roleTitle: 'Кто вы?', roleSub: 'Выберите один вариант',
      student: 'Ученик', studentSub: 'Учусь в школе',
      teacher: 'Учитель', teacherSub: 'Преподаю в школе',
      gradeTitle: 'Ваш класс', gradeSub: 'Выберите номер и букву класса', gradeLbl: 'Класс', letterLbl: 'Буква',
      subjectTitle: 'Ваш предмет', subjectSub: 'Что вы преподаёте?',
      teamTitle: 'За какую страну голосуете?', teamSub: 'Проголосовать можно только один раз',
      full: 'Голосование за страну закрыто',
      confirmTitle: (t) => `Ваш голос — ${t}?`,
      confirmText: 'Изменить голос будет нельзя. Результаты объявят только в финале.',
      confirmYes: 'Да, голосую!', confirmNo: 'Выбрать другую',
      doneHello: 'Голос принят!',
      doneChoice: 'Ваш выбор',
      voteNo: 'Голос №',
      doneLook: 'Посмотрите на большой экран — ваше имя уже там!',
      voters: (n) => `Уже проголосовали: ${n} ${ruPlural(n, ['человек', 'человека', 'человек'])}`,
      standings: 'Итоговая таблица', mine: 'ваш выбор',
      votesN: (n) => ruPlural(n, ['голос', 'голоса', 'голосов']),
      doneLookResults: 'Идёт объявление результатов — смотрите на большой экран!',
      doneNote: 'Голос сохранён и не может быть изменён. Свой выбор можно держать в секрете 🤫',
      winner: 'Победитель', winners: 'Победители',
      youWon: 'Ваша страна победила!',
      expiredT: 'Отсканируйте QR-код',
      expiredX: 'Ссылка устарела или открыта не через QR-код. Наведите камеру телефона на QR-код на большом экране.',
      closedT: 'Голосование завершено', closedX: 'Спасибо! Следите за результатами на большом экране.',
      dl: 'Голосование закроется через',
      resultsT: 'Объявляем результаты!', resultsX: 'Голосование завершено — смотрите на большой экран.',
      cookiesT: 'Не получилось сохранить голос',
      cookiesX: 'Браузер блокирует cookies. Откройте ссылку в Safari или Chrome и отсканируйте QR-код ещё раз.',
      retry: 'Попробовать снова',
      student1: 'ученик', teacher1: 'учитель',
      e: {
        name_invalid: 'Используйте только буквы, пробел и дефис',
        name_full: 'Напишите имя и фамилию полностью',
        name_bad: 'Пожалуйста, укажите настоящее имя',
        name_taken: 'Человек с таким именем уже проголосовал. Если это вы — подойдите к организатору.',
        team_full: 'За эту страну больше нельзя голосовать — выберите другую',
        rate: 'Слишком много попыток. Подождите минуту.',
        network: 'Нет связи. Проверьте интернет и попробуйте ещё раз.',
        generic: 'Что-то пошло не так. Попробуйте ещё раз.',
      },
    },
    kk: {
      nameTitle: 'Атыңыз кім?',
      nameSub: 'Аты-жөніңіз үлкен экранда осылай көрсетіледі',
      namePh: 'Аты Тегі',
      next: 'Әрі қарай', back: 'Артқа',
      roleTitle: 'Сіз кімсіз?', roleSub: 'Бір нұсқаны таңдаңыз',
      student: 'Оқушы', studentSub: 'Мектепте оқимын',
      teacher: 'Мұғалім', teacherSub: 'Мектепте сабақ беремін',
      gradeTitle: 'Сыныбыңыз', gradeSub: 'Сынып нөмірі мен әрпін таңдаңыз', gradeLbl: 'Сынып', letterLbl: 'Әрпі',
      subjectTitle: 'Пәніңіз', subjectSub: 'Қай пәннен сабақ бересіз?',
      teamTitle: 'Қай елге дауыс бересіз?', teamSub: 'Тек бір рет дауыс беруге болады',
      full: 'Бұл елге дауыс беру жабық',
      confirmTitle: (t) => `Сіздің дауысыңыз — ${t}?`,
      confirmText: 'Дауысты өзгерту мүмкін болмайды. Нәтижелер тек финалда жарияланады.',
      confirmYes: 'Иә, дауыс беремін!', confirmNo: 'Басқасын таңдау',
      doneHello: 'Дауысыңыз қабылданды!',
      doneChoice: 'Сіздің таңдауыңыз',
      voteNo: 'Дауыс №',
      doneLook: 'Үлкен экранға қараңыз — атыңыз сонда!',
      voters: (n) => `Дауыс бергендер: ${n}`,
      standings: 'Қорытынды кесте', mine: 'сіздің таңдауыңыз',
      votesN: () => 'дауыс',
      doneLookResults: 'Нәтижелер жарияланып жатыр — үлкен экранға қараңыз!',
      doneNote: 'Дауыс сақталды, оны өзгерту мүмкін емес. Таңдауыңызды құпия ұстай аласыз 🤫',
      winner: 'Жеңімпаз', winners: 'Жеңімпаздар',
      youWon: 'Сіздің еліңіз жеңді!',
      expiredT: 'QR-кодты сканерлеңіз',
      expiredX: 'Сілтеме ескірген немесе QR-код арқылы ашылмаған. Телефон камерасын үлкен экрандағы QR-кодқа бағыттаңыз.',
      closedT: 'Дауыс беру аяқталды', closedX: 'Рақмет! Нәтижелерді үлкен экраннан қараңыз.',
      dl: 'Дауыс беру жабылуына',
      resultsT: 'Нәтижелерді жариялаймыз!', resultsX: 'Дауыс беру аяқталды — үлкен экранға қараңыз.',
      cookiesT: 'Дауысты сақтау мүмкін болмады',
      cookiesX: 'Браузер cookies-ті бұғаттап тұр. Сілтемені Safari немесе Chrome-да ашып, QR-кодты қайта сканерлеңіз.',
      retry: 'Қайта көру',
      student1: 'оқушы', teacher1: 'мұғалім',
      e: {
        name_invalid: 'Тек әріп, бос орын және дефис қолданыңыз',
        name_full: 'Атыңыз бен тегіңізді толық жазыңыз',
        name_bad: 'Нақты атыңызды жазыңыз',
        name_taken: 'Мұндай атпен адам дауыс беріп қойған. Бұл сіз болсаңыз, ұйымдастырушыға жүгініңіз.',
        team_full: 'Бұл елге енді дауыс беруге болмайды — басқасын таңдаңыз',
        rate: 'Тым көп әрекет. Бір минут күтіңіз.',
        network: 'Байланыс жоқ. Интернетті тексеріп, қайта көріңіз.',
        generic: 'Бірдеңе дұрыс болмады. Қайта көріңіз.',
      },
    },
    en: {
      nameTitle: "What's your name?",
      nameSub: 'First and last name — this is how you will appear on the big screen',
      namePh: 'First Last',
      next: 'Next', back: 'Back',
      roleTitle: 'Who are you?', roleSub: 'Choose one',
      student: 'Student', studentSub: 'I study at the school',
      teacher: 'Teacher', teacherSub: 'I teach at the school',
      gradeTitle: 'Your class', gradeSub: 'Pick the grade and the letter', gradeLbl: 'Grade', letterLbl: 'Letter',
      subjectTitle: 'Your subject', subjectSub: 'What do you teach?',
      teamTitle: 'Which country gets your vote?', teamSub: 'You can vote only once',
      full: 'Voting for this country is closed',
      confirmTitle: (t) => `Your vote: ${t}?`,
      confirmText: "You can't change your vote. The results are revealed only at the finale.",
      confirmYes: 'Yes, vote!', confirmNo: 'Pick another',
      doneHello: 'Vote received!',
      doneChoice: 'Your choice',
      voteNo: 'Vote #',
      doneLook: "Look at the big screen — your name is already there!",
      voters: (n) => `${n} ${n === 1 ? 'person has' : 'people have'} voted so far`,
      standings: 'Final standings', mine: 'your pick',
      votesN: (n) => (n === 1 ? 'vote' : 'votes'),
      doneLookResults: 'The results are being announced — watch the big screen!',
      doneNote: "Your vote is saved and can't be changed. Feel free to keep your choice a secret 🤫",
      winner: 'Winner', winners: 'Winners',
      youWon: 'Your country won!',
      expiredT: 'Scan the QR code',
      expiredX: "This link has expired or wasn't opened from the QR code. Point your phone camera at the QR code on the big screen.",
      closedT: 'Voting is closed', closedX: 'Thank you! Watch the results on the big screen.',
      dl: 'Voting closes in',
      resultsT: 'The results are in!', resultsX: 'Voting is closed — watch the big screen.',
      cookiesT: "Couldn't save your vote",
      cookiesX: 'Your browser is blocking cookies. Open the link in Safari or Chrome and scan the QR code again.',
      retry: 'Try again',
      student1: 'student', teacher1: 'teacher',
      e: {
        name_invalid: 'Use letters, spaces and hyphens only',
        name_full: 'Please enter your full first and last name',
        name_bad: 'Please use your real name',
        name_taken: 'Someone with this name has already voted. If it is you, please see the organizer.',
        team_full: 'This country no longer accepts votes — please pick another one',
        rate: 'Too many attempts. Please wait a minute.',
        network: 'No connection. Check your internet and try again.',
        generic: 'Something went wrong. Please try again.',
      },
    },
  };

  const ICONS = {
    scan: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M6 16V9a3 3 0 0 1 3-3h7M32 6h7a3 3 0 0 1 3 3v7M42 32v7a3 3 0 0 1-3 3h-7M16 42H9a3 3 0 0 1-3-3v-7" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"/><rect x="14" y="14" width="8" height="8" rx="1.6" fill="currentColor"/><rect x="26" y="14" width="8" height="8" rx="1.6" fill="currentColor" opacity=".6"/><rect x="14" y="26" width="8" height="8" rx="1.6" fill="currentColor" opacity=".6"/><rect x="26" y="26" width="8" height="8" rx="1.6" fill="currentColor"/></svg>',
    lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 10V7a5 5 0 0 1 10 0v3h1.5A1.5 1.5 0 0 1 20 11.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 20.5v-9A1.5 1.5 0 0 1 5.5 10H7zm2 0h6V7a3 3 0 0 0-6 0v3z"/></svg>',
    warn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2 1 21h22L12 2zm-1 7h2v6h-2V9zm0 8h2v2h-2v-2z"/></svg>',
    star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.5l2.9 6.8 7.4.7-5.6 4.9 1.7 7.2L12 17.3 5.6 21.1l1.7-7.2L1.7 9l7.4-.7z"/></svg>',
  };

  /* ───────────── состояние ───────────── */
  const LANGS = ['ru', 'kk', 'en'];
  function detectLang() {
    const saved = localStorage.getItem('mt_lang');
    if (LANGS.includes(saved)) return saved;
    const nav = (navigator.language || 'ru').toLowerCase();
    // по умолчанию русский; казахский — если он стоит языком телефона
    return nav.startsWith('kk') ? 'kk' : 'ru';
  }
  const S = {
    lang: detectLang(),
    data: null,
    step: 'loading',
    form: loadDraft(),
    participant: null,
    sending: false,
    msg: null,
  };
  const t = () => T[S.lang];
  const loc = (obj) => (obj && (obj[S.lang] || obj.ru)) || '';

  function loadDraft() {
    try {
      const d = JSON.parse(sessionStorage.getItem('mt_draft') || '{}');
      return { name: String(d.name || '').slice(0, 40), role: d.role || null, grade: d.grade || null, letter: d.letter || null, subject: d.subject || null, teamId: null };
    } catch (_) {
      return { name: '', role: null, grade: null, letter: null, subject: null, teamId: null };
    }
  }
  function saveDraft() {
    try { sessionStorage.setItem('mt_draft', JSON.stringify(S.form)); } catch (_) { /* */ }
  }

  /* ───────────── API ───────────── */
  function receipt() { try { return localStorage.getItem('mt_receipt') || ''; } catch (_) { return ''; } }
  async function api(path, body) {
    const headers = { 'X-Receipt': receipt() };
    const opt = { method: body ? 'POST' : 'GET', headers, cache: 'no-store', credentials: 'same-origin' };
    if (body) { headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    const r = await fetch(path, opt);
    let j = {};
    try { j = await r.json(); } catch (_) { /* */ }
    if (typeof j.now === 'number') S.clock = j.now - Date.now(); // разница часов телефона и сервера
    return { status: r.status, ok: r.ok, data: j };
  }

  /* ───────────── шаги ───────────── */
  const ORDER = ['name', 'role', 'group', 'team'];
  function stepIndex(s) { return ORDER.indexOf(s === 'grade' || s === 'subject' ? 'group' : s); }

  function go(step) {
    const prev = S.step;
    S.step = step;
    const pi = stepIndex(prev);
    const ni = stepIndex(step);
    $$('.step').forEach((s) => {
      const is = s.dataset.step === step;
      s.classList.toggle('is-active', is);
      if (!is) s.classList.toggle('is-left', s.dataset.step === prev && ni > pi);
      else s.classList.remove('is-left');
    });
    const idx = stepIndex(step);
    $('#progress').classList.toggle('off', idx < 0);
    $$('#progress i').forEach((i, k) => i.classList.toggle('on', k <= idx));
    $('#back').classList.toggle('invisible', idx <= 0);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (step === 'name') setTimeout(() => { if (!S.form.name) $('#name').focus({ preventScroll: true }); }, 450);
    if (step === 'team') { renderTeams(); refreshTeams(); }
    updateDeadline();
  }

  /* ───────────── таймер закрытия голосования ───────────── */
  let dlTick = null;
  let dlPoll = null;
  let dlLast = 0;
  function onForm() { return stepIndex(S.step) >= 0; }
  function updateDeadline() {
    const dl = onForm() && S.data && S.data.open ? S.data.deadline : null;
    const box = $('#dl');
    if (!dl) {
      box.hidden = true;
      clearInterval(dlTick);
      dlTick = null;
    } else {
      const left = Math.max(0, dl - (Date.now() + (S.clock || 0)));
      const sec = Math.ceil(left / 1000);
      $('#dlNum').textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
      box.classList.toggle('is-hot', left <= 60000);
      if (box.hidden) { box.hidden = false; }
      if (!dlTick) dlTick = setInterval(updateDeadline, 250);
      // время вышло — уточняем у сервера (он закрывает приём сам)
      if (left === 0 && Date.now() - dlLast > 3000) { dlLast = Date.now(); setTimeout(checkOpen, 1200); }
    }
    // пока человек заполняет анкету, раз в 20 секунд проверяем, не включили ли таймер или не закрыли ли приём
    if (onForm() && !dlPoll) dlPoll = setInterval(() => { if (!document.hidden) checkOpen(); }, 20000);
    if (!onForm() && dlPoll) { clearInterval(dlPoll); dlPoll = null; }
  }
  async function checkOpen() {
    if (!onForm()) return;
    try {
      const r = await api('/api/me');
      if (!r.ok) return;
      S.data = r.data;
      if (r.data.registered) { S.participant = r.data.registered; return renderDone(false); }
      if (!r.data.open) { closeSheet(); return showMsg(r.data.stage === 'results' ? 'results' : 'closed'); }
      updateDeadline();
    } catch (_) { /* сеть пропала — попробуем позже */ }
  }

  function back() {
    if (S.step === 'role') go('name');
    else if (S.step === 'grade' || S.step === 'subject') go('role');
    else if (S.step === 'team') go(S.form.role === 'teacher' ? 'subject' : 'grade');
  }

  /* ───────────── отрисовка ───────────── */
  function applyTexts() {
    document.documentElement.lang = S.lang;
    $$('[data-t]').forEach((n) => {
      const v = t()[n.dataset.t];
      if (typeof v === 'string') n.textContent = v;
    });
    $$('[data-ph]').forEach((n) => { n.placeholder = t()[n.dataset.ph]; });
    $$('#langs button').forEach((b) => b.classList.toggle('on', b.dataset.l === S.lang));
    $('#back').setAttribute('aria-label', t().back);
    if (S.data) {
      $('#foot').textContent = S.data.config.label || '';
      $('#heroLabel').textContent = S.data.config.label || '';
      $('#heroTitle').textContent = loc(S.data.config.title);
      renderSubjects();
      renderTeams();
    }
    if (S.participant) renderDone(false);
    if (S.msg) showMsg(S.msg, true);
    const err = $('#nameErr');
    if (err.dataset.code) err.textContent = t().e[err.dataset.code] || '';
  }

  // бегущая строка флагов на первом экране
  function renderMarquee() {
    const box = $('#marquee');
    if (box.children.length || !S.data) return;
    for (let k = 0; k < 2; k++) {
      for (const tm of S.data.teams) {
        const f = el('span', 'marquee__flag');
        const img = new Image();
        img.src = `/assets/flags/${encodeURIComponent(tm.flag)}.svg`;
        img.alt = '';
        f.append(img);
        box.append(f);
      }
    }
  }

  function renderGrades() {
    const c = S.data.config;
    const g = $('#grades');
    g.textContent = '';
    for (const n of c.grades) {
      const b = el('button', 'tile', String(n));
      b.type = 'button';
      b.style.setProperty('--k', String(c.grades.indexOf(n)));
      b.classList.toggle('sel', String(S.form.grade) === String(n));
      b.addEventListener('click', () => { S.form.grade = String(n); saveDraft(); renderGrades(); checkGrade(true); });
      g.append(b);
    }
    const l = $('#letters');
    l.textContent = '';
    $('#letterLbl').hidden = !c.letters.length;
    for (const ch of c.letters) {
      const b = el('button', 'tile', ch);
      b.type = 'button';
      b.style.setProperty('--k', String(c.grades.length + c.letters.indexOf(ch)));
      b.classList.toggle('sel', S.form.letter === ch);
      b.addEventListener('click', () => { S.form.letter = ch; saveDraft(); renderGrades(); checkGrade(true); });
      l.append(b);
    }
    checkGrade(false);
  }
  function groupValue() {
    const c = S.data.config;
    if (S.form.role === 'teacher') return S.form.subject;
    if (!S.form.grade) return null;
    if (c.letters.length && !S.form.letter) return null;
    return `${S.form.grade}${c.letters.length ? S.form.letter : ''}`;
  }
  let autoT;
  function checkGrade(auto) {
    const ok = !!groupValue();
    $('#gradeNext').disabled = !ok;
    clearTimeout(autoT);
    if (ok && auto) autoT = setTimeout(() => { if (S.step === 'grade') go('team'); }, 380);
  }

  function renderSubjects() {
    const box = $('#subjects');
    box.textContent = '';
    S.data.config.subjects.forEach((s, k) => {
      const b = el('button', 'pill', loc(s.name));
      b.type = 'button';
      b.style.setProperty('--k', String(k));
      b.classList.toggle('sel', S.form.subject === s.id);
      b.addEventListener('click', () => {
        S.form.subject = s.id;
        saveDraft();
        renderSubjects();
        setTimeout(() => { if (S.step === 'subject') go('team'); }, 300);
      });
      box.append(b);
    });
  }

  function renderTeams() {
    if (!S.data) return;
    const box = $('#teams');
    const animate = !box.children.length;
    box.textContent = '';
    S.data.teams.forEach((tm, i) => {
      const b = el('button', 'tcard');
      b.type = 'button';
      b.style.setProperty('--c', tm.color);
      b.style.setProperty('--ca', hexA(tm.color, 0.35));
      b.style.setProperty('--delay', animate ? (i * 0.05).toFixed(2) + 's' : '0s');
      if (!animate) b.style.animation = 'none';
      if (!animate) b.style.opacity = '1';
      const f = el('div', 'tcard__flag');
      const img = new Image();
      img.src = `/assets/flags/${encodeURIComponent(tm.flag)}.svg`;
      img.alt = '';
      f.append(img);
      b.append(f, el('div', 'tcard__no', String(i + 1).padStart(2, '0')), el('div', 'tcard__name', loc(tm.name)));
      if (tm.full) b.append(el('div', 'tcard__full', t().full));
      if (tm.full) b.disabled = true;
      b.addEventListener('click', () => openSheet(tm));
      box.append(b);
    });
  }
  async function refreshTeams() {
    try {
      const r = await api('/api/me');
      if (r.ok) { S.data.teams = r.data.teams; if (S.step === 'team') renderTeams(); }
    } catch (_) { /* не критично */ }
  }

  function whoLine() {
    const name = prettyName(S.form.name);
    let sub;
    if (S.form.role === 'teacher') {
      const s = S.data.config.subjects.find((x) => x.id === S.form.subject);
      sub = `${t().teacher1} · ${s ? loc(s.name) : ''}`;
    } else sub = `${t().student1} · ${groupValue() || ''}`;
    return { name, sub };
  }

  /* ───────────── подтверждение ───────────── */
  let sheetTeam = null;
  function openSheet(tm) {
    sheetTeam = tm;
    const p = $('.sheet__panel');
    p.style.setProperty('--c', tm.color);
    p.style.setProperty('--ca', hexA(tm.color, 0.4));
    $('#sheetFlag').src = `/assets/flags/${encodeURIComponent(tm.flag)}.svg`;
    $('#sheetTitle').textContent = t().confirmTitle(loc(tm.name));
    const w = whoLine();
    const who = $('#sheetWho');
    who.textContent = w.name;
    who.append(el('span', null, w.sub));
    $('#sheetYes').disabled = false;
    $('#sheet').hidden = false;
    $$('.tcard').forEach((c, i) => c.classList.toggle('sel', S.data.teams[i] && S.data.teams[i].id === tm.id));
  }
  function closeSheet() {
    $('#sheet').hidden = true;
    $$('.tcard').forEach((c) => c.classList.remove('sel'));
  }

  async function submit() {
    if (S.sending || !sheetTeam) return;
    S.sending = true;
    $('#sheetYes').disabled = true;
    try {
      const r = await api('/api/register', {
        name: S.form.name,
        role: S.form.role,
        group: groupValue(),
        teamId: sheetTeam.id,
      });
      const d = r.data || {};
      if (r.ok || d.error === 'already') {
        closeSheet();
        if (d.receipt) try { localStorage.setItem('mt_receipt', d.receipt); } catch (_) { /* */ }
        try { sessionStorage.removeItem('mt_draft'); } catch (_) { /* */ }
        S.participant = d.participant;
        if (typeof d.voters === 'number' && S.data) S.data.voters = d.voters;
        renderDone(true);
        return;
      }
      closeSheet();
      handleError(d.error);
    } catch (_) {
      toast(t().e.network);
      $('#sheetYes').disabled = false;
    } finally {
      S.sending = false;
    }
  }

  function handleError(code) {
    if (code === 'expired') return showMsg('expired');
    if (code === 'closed') return showMsg(S.data && S.data.stage === 'results' ? 'results' : 'closed');
    if (code === 'cookies') return showMsg('cookies');
    if (code && code.startsWith('name_')) {
      setNameError(code);
      return go('name');
    }
    if (code === 'team_full') { refreshTeams(); return toast(t().e.team_full); }
    if (code === 'rate') return toast(t().e.rate);
    toast(t().e.generic);
  }

  /* ───────────── готово: «бюллетень» и итоги ───────────── */
  const flagSrc = (tm) => `/assets/flags/${encodeURIComponent(tm.flag)}.svg`;
  function teamOf(id) {
    return (S.data && S.data.teams.find((x) => x.id === id)) || { id, name: { ru: id }, flag: id, color: '#F5CF72' };
  }
  function renderDone(celebrate) {
    const p = S.participant;
    if (!p || !S.data) return;
    const tm = teamOf(p.teamId);
    $('#doneFlag').src = flagSrc(tm);
    $('#doneFlagWrap').style.setProperty('--ca', hexA(tm.color, 0.55));
    $('#ballot').style.setProperty('--c', tm.color);
    $('#doneTeam').textContent = loc(tm.name);
    $('#doneName').textContent = p.name;
    let g;
    if (p.role === 'teacher') {
      const s = S.data.config.subjects.find((x) => x.id === p.group);
      g = `${t().teacher1} · ${s ? loc(s.name) : p.group}`;
    } else g = `${t().student1} · ${p.group}`;
    $('#doneGroup').textContent = g;
    $('#doneNo').textContent = String(p.no || '—');
    renderOutcome(false);
    if (S.step !== 'done') go('done');
    if (celebrate) {
      $('.done').classList.remove('fresh');
      void $('.done').offsetWidth;
      $('.done').classList.add('fresh');
      if (navigator.vibrate) navigator.vibrate([30, 40, 60]);
      setTimeout(() => confetti(tm.color), 350);
    }
    startPolling();
  }

  // Итог на телефоне появляется только после того, как победителя объявили на большом экране
  let shownWinners = '';
  function renderOutcome(fromPoll) {
    const d = S.data;
    const winners = d && d.winners && d.winners.length ? d.winners : null;
    $('#doneLook').textContent = d && d.stage === 'results' && !winners ? t().doneLookResults : winners ? '' : t().doneLook;
    $('#doneLook').hidden = !!winners;
    $('#winner').hidden = !winners;
    $('#doneHead').hidden = !!winners;
    $('.done').classList.toggle('has-winner', !!winners);
    renderVoters();
    renderStandings();
    if (!winners) { shownWinners = ''; return; }
    const flags = $('#winnerFlags');
    flags.textContent = '';
    for (const id of winners) {
      const w = el('div', 'winner__flag');
      const img = new Image();
      img.src = flagSrc(teamOf(id));
      img.alt = '';
      w.append(img);
      flags.append(w);
    }
    $('#winnerLbl').textContent = winners.length > 1 ? t().winners : t().winner;
    $('#winnerName').textContent = winners.map((id) => loc(teamOf(id).name)).join('\n');
    const mine = S.participant && winners.includes(S.participant.teamId);
    $('#winnerYou').hidden = !mine;
    $('#winnerYou').textContent = t().youWon;
    const key = winners.join(',');
    if (fromPoll && key !== shownWinners) {
      const c = teamOf(winners[0]).color;
      setTimeout(() => confetti(c, mine ? 220 : 120), 300);
      if (mine && navigator.vibrate) navigator.vibrate([40, 60, 40, 60, 120]);
    }
    shownWinners = key;
  }

  // «Уже проголосовали: 143 человека» — пока идёт голосование
  let votersShown = null;
  function renderVoters() {
    const n = S.data && typeof S.data.voters === 'number' ? S.data.voters : null;
    const box = $('#voters');
    box.hidden = n === null || n < 1;
    if (box.hidden) { votersShown = null; return; }
    $('#votersTxt').textContent = t().voters(n);
    if (votersShown !== null && n !== votersShown) {
      box.classList.remove('bump');
      void box.offsetWidth;
      box.classList.add('bump');
    }
    votersShown = n;
  }

  // Итоговая таблица на телефоне — только после объявления победителя
  function renderStandings() {
    const rows = S.data && S.data.standings;
    const box = $('#standings');
    box.hidden = !rows || !rows.length;
    if (box.hidden) return;
    const list = $('#standingsList');
    list.textContent = '';
    const mine = S.participant && S.participant.teamId;
    rows.forEach((e, i) => {
      const tm = teamOf(e.id);
      if (!tm) return;
      const li = el('li', 'st' + (e.rank <= 3 ? ' st--p' + e.rank : '') + (e.id === mine ? ' st--mine' : ''));
      li.style.setProperty('--i', String(i));
      li.append(el('span', 'st__rank', String(e.rank)));
      const f = el('span', 'st__flag');
      const img = new Image();
      img.src = flagSrc(tm);
      img.alt = '';
      f.append(img);
      li.append(f);
      const nm = el('span', 'st__name', loc(tm.name));
      if (e.id === mine) nm.append(el('small', null, t().mine));
      li.append(nm);
      const c = el('span', 'st__count');
      c.append(el('b', null, String(e.count)), el('span', null, t().votesN(e.count)));
      li.append(c);
      list.append(li);
    });
  }

  // Телефон тихо проверяет, не начались ли итоги (раз в ~20 секунд и при возвращении на вкладку)
  let pollT = null;
  function startPolling() {
    clearTimeout(pollT);
    pollT = setTimeout(poll, 15000 + Math.random() * 10000);
  }
  async function poll() {
    if (document.hidden) return startPolling();
    try {
      const r = await api('/api/me');
      if (r.ok) {
        const before = S.data;
        S.data = r.data;
        if (S.step === 'done' && r.data.registered) {
          S.participant = r.data.registered;
          renderOutcome(!!before);
        } else if (S.step === 'msg' && (S.msg === 'closed' || S.msg === 'results')) {
          if (r.data.registered) { S.participant = r.data.registered; S.msg = null; renderDone(false); return; }
          if (r.data.open && r.data.ticket) { S.msg = null; return init(); }
          showMsg(r.data.stage === 'results' ? 'results' : 'closed', S.msg === (r.data.stage === 'results' ? 'results' : 'closed'));
        }
      }
    } catch (_) { /* попробуем позже */ }
    startPolling();
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && (S.step === 'done' || S.step === 'msg') && pollT) { clearTimeout(pollT); poll(); }
  });

  /* ───────────── сообщения ───────────── */
  function showMsg(kind, silent) {
    S.msg = kind;
    const m = {
      expired: ['scan', t().expiredT, t().expiredX],
      closed: ['lock', t().closedT, t().closedX],
      results: ['star', t().resultsT, t().resultsX],
      cookies: ['warn', t().cookiesT, t().cookiesX],
      network: ['warn', t().e.network, '', true],
    }[kind];
    $('#msgIcon').innerHTML = ICONS[m[0]]; // статичная SVG-иконка из кода
    $('#msgTitle').textContent = m[1];
    $('#msgText').textContent = m[2];
    $('#msgRetry').hidden = !m[3];
    if (!silent && S.step !== 'msg') go('msg');
    if (kind === 'closed' || kind === 'results') startPolling();
  }

  /* ───────────── имя ───────────── */
  const NAME_RE = /^[\p{Script=Cyrillic}\p{Script=Latin}\s\-'’ʼ`]+$/u;
  function cleanName(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }
  // «айдын карбек» → «Айдын Карбек» (так же делает сервер)
  function prettyName(s) {
    return s.split(' ').map((w) => w.split('-').map((p) => (p ? p.charAt(0).toLocaleUpperCase() + p.slice(1).toLocaleLowerCase() : p)).join('-')).join(' ');
  }
  function setNameError(code) {
    const err = $('#nameErr');
    err.dataset.code = code || '';
    err.textContent = code ? t().e[code] || '' : '';
    $('#nameForm').classList.toggle('bad', !!code);
  }
  function nameNext() {
    const v = cleanName($('#name').value);
    $('#name').value = v;
    S.form.name = v;
    saveDraft();
    const words = v.split(' ').filter(Boolean);
    if (v.length < 2 || !NAME_RE.test(v)) return setNameError('name_invalid');
    if (S.data.config.requireFullName && (words.length < 2 || words.some((w) => w.replace(/[-'’ʼ`]/g, '').length < 2))) return setNameError('name_full');
    setNameError(null);
    $('#name').blur();
    go('role');
  }

  /* ───────────── конфетти ───────────── */
  function confetti(color, count = 130) {
    const cv = $('#confetti');
    const ctx = cv.getContext('2d');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = innerWidth * dpr;
    cv.height = innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cols = [color, '#FFF1C4', '#F5CF72', '#E9B949', '#ffffff'];
    const parts = [];
    for (let i = 0; i < count; i++) {
      parts.push({
        x: innerWidth / 2 + (Math.random() - 0.5) * 80,
        y: innerHeight * 0.32,
        vx: (Math.random() - 0.5) * 13,
        vy: -Math.random() * 13 - 3,
        w: 5 + Math.random() * 6, h: 3 + Math.random() * 4,
        r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
        c: cols[(Math.random() * cols.length) | 0], life: 0, max: 90 + Math.random() * 60,
      });
    }
    (function loop() {
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      let alive = 0;
      for (const p of parts) {
        if (p.life++ > p.max) continue;
        alive++;
        p.vx *= 0.985; p.vy = p.vy * 0.985 + 0.3;
        p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.globalAlpha = Math.min(1, (p.max - p.life) / 30);
        ctx.fillStyle = p.c;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r);
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 1);
        ctx.restore();
      }
      if (alive) requestAnimationFrame(loop);
      else ctx.clearRect(0, 0, innerWidth, innerHeight);
    })();
  }

  let toastT;
  function toast(msg) {
    const b = $('#toast');
    b.textContent = msg;
    b.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => { b.hidden = true; }, 3800);
  }

  /* ───────────── события ───────────── */
  $('#langs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-l]');
    if (!b) return;
    S.lang = b.dataset.l;
    try { localStorage.setItem('mt_lang', S.lang); } catch (_) { /* */ }
    applyTexts();
  });
  $('#back').addEventListener('click', back);
  $('#nameNext').addEventListener('click', nameNext);
  $('#nameForm').addEventListener('submit', (e) => { e.preventDefault(); nameNext(); });
  $('#name').addEventListener('input', () => { if ($('#nameErr').dataset.code) setNameError(null); });
  $$('.role').forEach((b) => b.addEventListener('click', () => {
    S.form.role = b.dataset.role;
    saveDraft();
    $$('.role').forEach((x) => x.classList.toggle('sel', x === b));
    setTimeout(() => go(S.form.role === 'teacher' ? 'subject' : 'grade'), 260);
  }));
  $('#gradeNext').addEventListener('click', () => { if (groupValue()) go('team'); });
  $('#sheetYes').addEventListener('click', submit);
  $('#sheetNo').addEventListener('click', closeSheet);
  $('#sheetBackdrop').addEventListener('click', closeSheet);
  $('#msgRetry').addEventListener('click', () => { S.msg = null; init(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });

  /* ───────────── старт ───────────── */
  async function init() {
    applyTexts();
    let r;
    try {
      r = await api('/api/me');
    } catch (_) {
      return showMsg('network');
    }
    if (!r.ok) return showMsg(r.status === 429 ? 'network' : 'network');
    S.data = r.data;
    if (r.data.receipt) try { localStorage.setItem('mt_receipt', r.data.receipt); } catch (_) { /* */ }
    applyTexts();
    renderGrades();
    renderMarquee();
    // убираем ?e=expired из адреса
    if (location.search) history.replaceState(null, '', '/join');
    if (r.data.registered) {
      S.participant = r.data.registered;
      return renderDone(false);
    }
    if (!r.data.open) return showMsg(r.data.stage === 'results' ? 'results' : 'closed');
    if (!r.data.ticket) return showMsg('expired');
    S.msg = null;
    $('#name').value = S.form.name;
    $$('.role').forEach((x) => x.classList.toggle('sel', x.dataset.role === S.form.role));
    go('name');
  }
  init();
})();
