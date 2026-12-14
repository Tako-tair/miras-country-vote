/* Телефон: имя → ученик/учитель → класс (только ученики) → страна.
   В новом раунде (новый QR-код) тот же телефон сразу попадает к выбору страны.
   Данные — через Google Apps Script (assets/js/api.js). */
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
  const reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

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
      nameSubShort: 'Имя и фамилия. На большом экране покажем только имя',
      namePh: 'Имя Фамилия',
      next: 'Далее', back: 'Назад',
      roleTitle: 'Кто вы?', roleSub: 'Выберите один вариант',
      student: 'Ученик', studentSub: 'Учусь в школе',
      teacher: 'Учитель', teacherSub: 'Преподаю в школе',
      gradeTitle: 'Ваш класс', gradeSub: 'Выберите номер и букву класса', gradeLbl: 'Класс', letterLbl: 'Буква',
      teamTitle: 'За какую страну голосуете?',
      teamSub: 'У вас один голос — выбирайте внимательно',
      teamSubRound: 'Новый раунд — новый голос. За одну страну можно голосовать только один раз',
      teamSubRoundFree: 'Новый раунд — новый голос',
      roundN: (n) => `Раунд ${n}`,
      welcome: (n) => `С возвращением, ${n}!`,
      usedR: (n) => `✓ ваш голос · раунд ${n}`,
      allUsed: 'Вы уже проголосовали за все страны — спасибо!',
      full: 'Голосование за страну закрыто',
      confirmTitle: (t) => `Ваш голос — ${t}?`,
      confirmText: 'Изменить голос будет нельзя. Результаты объявят только в финале.',
      confirmYes: 'Да, голосую!', confirmNo: 'Выбрать другую',
      doneHello: 'Голос принят!',
      doneHelloRound: (n) => `Голос в раунде ${n} принят!`,
      doneChoice: 'Ваш выбор',
      voteNo: 'Голос №',
      myVotes: 'Ваши голоса',
      launch: 'Ваша звезда летит на большой экран ✨',
      doneLook: 'Посмотрите на большой экран — ваше имя уже там!',
      voters: (n) => `Всего голосов: ${n}`,
      votersRound: (n) => `в этом раунде: ${n}`,
      standings: 'Итоговая таблица', mine: 'ваш выбор',
      votesN: (n) => ruPlural(n, ['голос', 'голоса', 'голосов']),
      doneLookResults: 'Идёт объявление результатов — смотрите на большой экран!',
      doneNote: 'Голос сохранён и не может быть изменён. Свой выбор можно держать в секрете 🤫',
      winner: 'Победитель', winners: 'Победители',
      youWon: 'Ваша страна победила!',
      newRoundT: (n) => `Раунд ${n} начался!`,
      newRoundX: 'Отсканируйте новый QR-код на большом экране — и проголосуйте ещё раз.',
      pausedT: 'Приём голосов закрыт',
      pausedX: 'Если начнётся новый раунд, на большом экране появится новый QR-код.',
      expiredT: 'Отсканируйте QR-код',
      expiredX: 'Ссылка устарела или открыта не через QR-код. Наведите камеру телефона на QR-код на большом экране.',
      closedT: 'Голосование завершено', closedX: 'Спасибо! Следите за результатами на большом экране.',
      demoT: 'Голосование скоро начнётся', demoX: 'Сайт пока работает в режиме демонстрации. Когда организатор подключит его, отсканируйте QR-код с большого экрана ещё раз.',
      dl: 'Голосование закроется через',
      resultsT: 'Объявляем результаты!', resultsX: 'Голосование завершено — смотрите на большой экран.',
      cookiesT: 'Не получилось сохранить голос',
      cookiesX: 'Браузер не сохраняет данные сайта (частный режим?). Откройте ссылку в обычном окне Safari или Chrome и отсканируйте QR-код ещё раз.',
      retry: 'Попробовать снова',
      student1: 'ученик', teacher1: 'учитель',
      e: {
        name_invalid: 'Используйте только буквы, пробел и дефис',
        name_full: 'Напишите имя и фамилию полностью',
        name_bad: 'Пожалуйста, укажите настоящее имя',
        name_taken: 'Это имя уже зарегистрировано на другом телефоне. Голосуйте со своего телефона или подойдите к организатору.',
        team_full: 'За эту страну больше нельзя голосовать — выберите другую',
        team_used: 'Вы уже голосовали за эту страну — выберите другую',
        team_gone: 'Список стран обновился — выберите ещё раз',
        bad_group: 'Выберите класс из списка',
        rate: 'Слишком много попыток. Подождите минуту.',
        network: 'Нет связи. Проверьте интернет и попробуйте ещё раз.',
        generic: 'Что-то пошло не так. Попробуйте ещё раз.',
      },
    },
    kk: {
      nameTitle: 'Атыңыз кім?',
      nameSub: 'Аты-жөніңіз үлкен экранда осылай көрсетіледі',
      nameSubShort: 'Аты-жөніңіз. Үлкен экранда тек атыңыз көрсетіледі',
      namePh: 'Аты Тегі',
      next: 'Әрі қарай', back: 'Артқа',
      roleTitle: 'Сіз кімсіз?', roleSub: 'Бір нұсқаны таңдаңыз',
      student: 'Оқушы', studentSub: 'Мектепте оқимын',
      teacher: 'Мұғалім', teacherSub: 'Мектепте сабақ беремін',
      gradeTitle: 'Сыныбыңыз', gradeSub: 'Сынып нөмірі мен әрпін таңдаңыз', gradeLbl: 'Сынып', letterLbl: 'Әрпі',
      teamTitle: 'Қай елге дауыс бересіз?',
      teamSub: 'Сізде бір дауыс бар — мұқият таңдаңыз',
      teamSubRound: 'Жаңа раунд — жаңа дауыс. Бір елге тек бір рет дауыс беруге болады',
      teamSubRoundFree: 'Жаңа раунд — жаңа дауыс',
      roundN: (n) => `${n}-раунд`,
      welcome: (n) => `Қайта қош келдіңіз, ${n}!`,
      usedR: (n) => `✓ сіздің дауысыңыз · ${n}-раунд`,
      allUsed: 'Сіз барлық елге дауыс бердіңіз — рақмет!',
      full: 'Бұл елге дауыс беру жабық',
      confirmTitle: (t) => `Сіздің дауысыңыз — ${t}?`,
      confirmText: 'Дауысты өзгерту мүмкін болмайды. Нәтижелер тек финалда жарияланады.',
      confirmYes: 'Иә, дауыс беремін!', confirmNo: 'Басқасын таңдау',
      doneHello: 'Дауысыңыз қабылданды!',
      doneHelloRound: (n) => `${n}-раундтағы дауысыңыз қабылданды!`,
      doneChoice: 'Сіздің таңдауыңыз',
      voteNo: 'Дауыс №',
      myVotes: 'Сіздің дауыстарыңыз',
      launch: 'Жұлдызыңыз үлкен экранға ұшып барады ✨',
      doneLook: 'Үлкен экранға қараңыз — атыңыз сонда!',
      voters: (n) => `Барлық дауыс: ${n}`,
      votersRound: (n) => `осы раундта: ${n}`,
      standings: 'Қорытынды кесте', mine: 'сіздің таңдауыңыз',
      votesN: () => 'дауыс',
      doneLookResults: 'Нәтижелер жарияланып жатыр — үлкен экранға қараңыз!',
      doneNote: 'Дауыс сақталды, оны өзгерту мүмкін емес. Таңдауыңызды құпия ұстай аласыз 🤫',
      winner: 'Жеңімпаз', winners: 'Жеңімпаздар',
      youWon: 'Сіздің еліңіз жеңді!',
      newRoundT: (n) => `${n}-раунд басталды!`,
      newRoundX: 'Үлкен экрандағы жаңа QR-кодты сканерлеп, тағы бір рет дауыс беріңіз.',
      pausedT: 'Дауыс қабылдау жабық',
      pausedX: 'Жаңа раунд басталса, үлкен экранда жаңа QR-код пайда болады.',
      expiredT: 'QR-кодты сканерлеңіз',
      expiredX: 'Сілтеме ескірген немесе QR-код арқылы ашылмаған. Телефон камерасын үлкен экрандағы QR-кодқа бағыттаңыз.',
      closedT: 'Дауыс беру аяқталды', closedX: 'Рақмет! Нәтижелерді үлкен экраннан қараңыз.',
      demoT: 'Дауыс беру жақында басталады', demoX: 'Сайт әзірге демо режимінде жұмыс істейді. Ұйымдастырушы қосқан соң, үлкен экрандағы QR-кодты қайта сканерлеңіз.',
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
        name_taken: 'Бұл есім басқа телефонда тіркелген. Өз телефоныңыздан дауыс беріңіз немесе ұйымдастырушыға жүгініңіз.',
        team_full: 'Бұл елге енді дауыс беруге болмайды — басқасын таңдаңыз',
        team_used: 'Сіз бұл елге дауыс бергенсіз — басқасын таңдаңыз',
        team_gone: 'Елдер тізімі жаңарды — қайта таңдаңыз',
        bad_group: 'Тізімнен сыныпты таңдаңыз',
        rate: 'Тым көп әрекет. Бір минут күтіңіз.',
        network: 'Байланыс жоқ. Интернетті тексеріп, қайта көріңіз.',
        generic: 'Бірдеңе дұрыс болмады. Қайта көріңіз.',
      },
    },
    en: {
      nameTitle: "What's your name?",
      nameSub: 'First and last name — this is how you will appear on the big screen',
      nameSubShort: 'First and last name. Only your first name is shown on the big screen',
      namePh: 'First Last',
      next: 'Next', back: 'Back',
      roleTitle: 'Who are you?', roleSub: 'Choose one',
      student: 'Student', studentSub: 'I study at the school',
      teacher: 'Teacher', teacherSub: 'I teach at the school',
      gradeTitle: 'Your class', gradeSub: 'Pick the grade and the letter', gradeLbl: 'Grade', letterLbl: 'Letter',
      teamTitle: 'Which country gets your vote?',
      teamSub: 'You have one vote — choose carefully',
      teamSubRound: 'New round, new vote. You can vote for each country only once',
      teamSubRoundFree: 'New round, new vote',
      roundN: (n) => `Round ${n}`,
      welcome: (n) => `Welcome back, ${n}!`,
      usedR: (n) => `✓ your vote · round ${n}`,
      allUsed: 'You have voted for every country — thank you!',
      full: 'Voting for this country is closed',
      confirmTitle: (t) => `Your vote: ${t}?`,
      confirmText: "You can't change your vote. The results are revealed only at the finale.",
      confirmYes: 'Yes, vote!', confirmNo: 'Pick another',
      doneHello: 'Vote received!',
      doneHelloRound: (n) => `Your round ${n} vote is in!`,
      doneChoice: 'Your choice',
      voteNo: 'Vote #',
      myVotes: 'Your votes',
      launch: 'Your star is flying to the big screen ✨',
      doneLook: 'Look at the big screen — your name is already there!',
      voters: (n) => `Total votes: ${n}`,
      votersRound: (n) => `this round: ${n}`,
      standings: 'Final standings', mine: 'your pick',
      votesN: (n) => (n === 1 ? 'vote' : 'votes'),
      doneLookResults: 'The results are being announced — watch the big screen!',
      doneNote: "Your vote is saved and can't be changed. Feel free to keep your choice a secret 🤫",
      winner: 'Winner', winners: 'Winners',
      youWon: 'Your country won!',
      newRoundT: (n) => `Round ${n} has started!`,
      newRoundX: 'Scan the new QR code on the big screen to vote again.',
      pausedT: 'Voting is closed right now',
      pausedX: 'If a new round starts, a new QR code will appear on the big screen.',
      expiredT: 'Scan the QR code',
      expiredX: "This link has expired or wasn't opened from the QR code. Point your phone camera at the QR code on the big screen.",
      closedT: 'Voting is closed', closedX: 'Thank you! Watch the results on the big screen.',
      demoT: 'Voting starts soon', demoX: 'The site is in demo mode for now. Once the organizer connects it, scan the QR code on the big screen again.',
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
        name_taken: 'This name is already registered on another phone. Vote from your own phone or see the organizer.',
        team_full: 'This country no longer accepts votes — please pick another one',
        team_used: 'You already voted for this country — please pick another one',
        team_gone: 'The list of countries has changed — please choose again',
        bad_group: 'Pick your class from the list',
        rate: 'Too many attempts. Please wait a minute.',
        network: 'No connection. Check your internet and try again.',
        generic: 'Something went wrong. Please try again.',
      },
    },
  };

  // статичные SVG-иконки (без данных пользователя)
  const ICONS = {
    scan: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M6 16V9a3 3 0 0 1 3-3h7M32 6h7a3 3 0 0 1 3 3v7M42 32v7a3 3 0 0 1-3 3h-7M16 42H9a3 3 0 0 1-3-3v-7" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"/><rect x="14" y="14" width="8" height="8" rx="1.6" fill="currentColor"/><rect x="26" y="14" width="8" height="8" rx="1.6" fill="currentColor" opacity=".6"/><rect x="14" y="26" width="8" height="8" rx="1.6" fill="currentColor" opacity=".6"/><rect x="26" y="26" width="8" height="8" rx="1.6" fill="currentColor"/></svg>',
    lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 10V7a5 5 0 0 1 10 0v3h1.5A1.5 1.5 0 0 1 20 11.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 20.5v-9A1.5 1.5 0 0 1 5.5 10H7zm2 0h6V7a3 3 0 0 0-6 0v3z"/></svg>',
    warn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2 1 21h22L12 2zm-1 7h2v6h-2V9zm0 8h2v2h-2v-2z"/></svg>',
    star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.5l2.9 6.8 7.4.7-5.6 4.9 1.7 7.2L12 17.3 5.6 21.1l1.7-7.2L1.7 9l7.4-.7z"/></svg>',
  };

  /* ───────────── состояние ───────────── */
  const LANGS = ['ru', 'kk', 'en'];
  function detectLang() {
    let saved = null;
    try { saved = localStorage.getItem('mt_lang'); } catch (_) { /* */ }
    if (LANGS.includes(saved)) return saved;
    const nav = (navigator.language || 'ru').toLowerCase();
    // по умолчанию русский; казахский — если он стоит языком телефона
    return nav.startsWith('kk') ? 'kk' : 'ru';
  }
  const S = {
    lang: detectLang(),
    data: null, // ответ «me»: person, vote, votes, round, ticket, open, teams, config…
    step: 'loading',
    form: loadDraft(),
    returning: false, // уже голосовал в прошлом раунде — сразу выбор страны
    sending: false,
    msg: null,
    clock: 0,
  };
  const t = () => T[S.lang];
  const loc = (obj) => (obj && (obj[S.lang] || obj.ru)) || '';

  function loadDraft() {
    try {
      const d = JSON.parse(sessionStorage.getItem('mt_draft') || '{}');
      return { name: String(d.name || '').slice(0, 40), role: d.role || null, grade: d.grade || null, letter: d.letter || null };
    } catch (_) {
      return { name: '', role: null, grade: null, letter: null };
    }
  }
  function saveDraft() {
    try { sessionStorage.setItem('mt_draft', JSON.stringify(S.form)); } catch (_) { /* */ }
  }

  /* ───────────── связь с сервером (Google Apps Script) ─────────────
     • Устройство — случайный идентификатор, подписанный сервером (localStorage). Это не пароль и не секрет:
       он только помогает узнать «этот телефон уже голосовал». В таблицу попадает лишь его хеш.
     • Билет — выдаётся сервером при сканировании QR, действует 30 минут и только в этой вкладке.
     • requestId — один на попытку голоса: повторная отправка (двойное нажатие, обрыв связи,
       перезагрузка) не создаёт второй голос. */
  const C = window.MCV_CONFIG || {};
  const DEV_KEY = 'mcv_dev';
  const TK_KEY = 'mcv_tk';
  const RID_KEY = 'mcv_rid';
  const devTok = () => MCV.local.get(DEV_KEY) || '';
  const saveDev = (v) => { if (v) MCV.local.set(DEV_KEY, v); };
  const ticket = () => MCV.session.get(TK_KEY) || '';
  async function api(action, body) {
    const data = Object.assign({ dev: devTok(), tk: ticket() }, body || {});
    const j = await MCV.call(action, data, { retry: 3 });
    if (j.dev) saveDev(j.dev);
    if (j.ok === false && j.error === 'device') MCV.local.del(DEV_KEY);
    if (j.config) j.config = Object.assign({ title: C.title, subtitle: C.subtitle, label: C.label, logo: C.logo }, j.config);
    if (typeof j.now === 'number') S.clock = j.now - Date.now(); // разница часов телефона и сервера
    return { ok: j.ok === true, data: j };
  }
  // QR-код ведёт на join.html#k=<ключ>: меняем ключ на билет и убираем его из адреса
  async function scanFromHash() {
    const m = /[#&]k=([a-z0-9]{10})(?:&|$)/.exec(location.hash);
    if (!m) return null;
    history.replaceState(null, '', location.pathname);
    const j = await MCV.call('scan', { dev: devTok(), key: m[1] }, { retry: 3 });
    if (j.dev) saveDev(j.dev);
    if (j.ok && j.ticket) { MCV.session.set(TK_KEY, j.ticket); return 'ok'; }
    return j.error || 'expired';
  }

  /* ───────────── шаги ───────────── */
  function order() {
    if (S.returning) return ['team'];
    return S.form.role === 'teacher' ? ['name', 'role', 'team'] : ['name', 'role', 'grade', 'team'];
  }
  function stepIndex(s) { return order().indexOf(s); }

  function renderProgress() {
    const box = $('#progress');
    const steps = order();
    const idx = stepIndex(S.step);
    box.classList.toggle('off', idx < 0 || S.returning);
    while (box.children.length < steps.length) box.append(el('i'));
    while (box.children.length > steps.length) box.lastChild.remove();
    [...box.children].forEach((i, k) => i.classList.toggle('on', k <= idx));
  }

  function go(step) {
    const prev = S.step;
    const forward = stepIndex(step) >= stepIndex(prev);
    S.step = step;
    $$('.step').forEach((s) => {
      const is = s.dataset.step === step;
      s.classList.toggle('is-active', is);
      if (!is) s.classList.toggle('is-left', s.dataset.step === prev && forward);
      else s.classList.remove('is-left');
    });
    renderProgress();
    $('#back').classList.toggle('invisible', stepIndex(step) <= 0);
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
    if (step === 'name') setTimeout(() => { if (!S.form.name) $('#name').focus({ preventScroll: true }); }, 450);
    if (step === 'team') { renderTeamHead(); renderTeams(true); refreshTeams(); }
    updateDeadline();
  }

  // куда вести человека по ответу сервера
  function route() {
    const d = S.data;
    S.msg = null;
    if (d.person) {
      if (d.vote || d.stage !== 'vote') return showDone(false);
      if (d.open && d.ticket) { S.returning = true; return go('team'); }
      if (d.votes.length) return showDone(false);
    }
    S.returning = false;
    if (d.stage === 'results') return showMsg('results');
    if (!d.open) return showMsg('closed');
    if (d.ticketOld) return showMsg('newround');
    if (!d.ticket) return showMsg('expired');
    go('name');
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
      box.hidden = false;
      if (!dlTick) dlTick = setInterval(updateDeadline, 250);
      // время вышло — уточняем у сервера (он закрывает приём сам)
      if (left === 0 && Date.now() - dlLast > 3000) { dlLast = Date.now(); setTimeout(checkOpen, 1200); }
    }
    // пока человек заполняет анкету, раз в 30 секунд проверяем: не закрыли ли приём, не сменился ли раунд
    if (onForm() && !dlPoll) dlPoll = setInterval(() => { if (!document.hidden) checkOpen(); }, 30000);
    if (!onForm() && dlPoll) { clearInterval(dlPoll); dlPoll = null; }
  }
  async function checkOpen() {
    if (!onForm()) return;
    try {
      const r = await api('me');
      if (!r.ok) return;
      const teamsBefore = S.data ? S.data.teams.map((x) => x.id + x.flag + (x.full ? 1 : 0)).join() : '';
      S.data = r.data;
      if (r.data.person && r.data.vote) { closeSheet(); return showDone(false); }
      if (!r.data.open || !r.data.ticket) { closeSheet(); return route(); }
      if (S.step === 'team' && teamsBefore !== r.data.teams.map((x) => x.id + x.flag + (x.full ? 1 : 0)).join()) renderTeams(false);
      updateDeadline();
    } catch (_) { /* сеть пропала — попробуем позже */ }
  }

  function back() {
    if (S.returning) return;
    if (S.step === 'role') go('name');
    else if (S.step === 'grade') go('role');
    else if (S.step === 'team') go(S.form.role === 'teacher' ? 'role' : 'grade');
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
    // по умолчанию на большом экране показывается только имя (без фамилии)
    const ns = $('[data-t="nameSub"]');
    if (ns && !(S.data && S.data.config.screenNames === 'full')) ns.textContent = t().nameSubShort;
    if (S.data) {
      $('#foot').textContent = S.data.config.label || '';
      $('#heroLabel').textContent = S.data.config.label || '';
      $('#heroTitle').textContent = loc(S.data.config.title);
      if (S.step === 'team') { renderTeamHead(); renderTeams(false); }
      if (S.step === 'done') renderDone(false);
    }
    if (S.msg) showMsg(S.msg, true);
    const err = $('#nameErr');
    if (err.dataset.code) err.textContent = t().e[err.dataset.code] || '';
  }

  const flagSrc = (tm) => MCV.flagSrc(tm.flag);
  function flagImg(tm) {
    const img = new Image();
    img.src = flagSrc(tm);
    img.alt = '';
    img.decoding = 'async';
    return img;
  }

  // бегущая строка флагов на первом экране
  function renderMarquee() {
    const box = $('#marquee');
    if (!S.data) return;
    const key = S.data.teams.map((x) => x.flag).join();
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.textContent = '';
    for (let k = 0; k < 2; k++) {
      for (const tm of S.data.teams) {
        const f = el('span', 'marquee__flag');
        f.append(flagImg(tm));
        box.append(f);
      }
    }
  }

  function renderGrades() {
    const c = S.data.config;
    const g = $('#grades');
    g.textContent = '';
    c.grades.forEach((n, k) => {
      const b = el('button', 'tile', String(n));
      b.type = 'button';
      b.style.setProperty('--k', String(k));
      b.classList.toggle('sel', String(S.form.grade) === String(n));
      b.addEventListener('click', () => { S.form.grade = String(n); saveDraft(); markTiles(); checkGrade(true); pulse(b); });
      g.append(b);
    });
    const l = $('#letters');
    l.textContent = '';
    $('#letterLbl').hidden = !c.letters.length;
    c.letters.forEach((ch, k) => {
      const b = el('button', 'tile', ch);
      b.type = 'button';
      b.style.setProperty('--k', String(c.grades.length + k));
      b.classList.toggle('sel', S.form.letter === ch);
      b.addEventListener('click', () => { S.form.letter = ch; saveDraft(); markTiles(); checkGrade(true); pulse(b); });
      l.append(b);
    });
    checkGrade(false);
  }
  function markTiles() {
    $$('#grades .tile').forEach((b) => b.classList.toggle('sel', b.textContent === String(S.form.grade)));
    $$('#letters .tile').forEach((b) => b.classList.toggle('sel', b.textContent === S.form.letter));
  }
  function pulse(b) {
    b.classList.remove('pop');
    void b.offsetWidth;
    b.classList.add('pop');
  }
  function groupValue() {
    const c = S.data.config;
    if (S.form.role === 'teacher') return '';
    if (!S.form.grade || !c.grades.map(String).includes(String(S.form.grade))) return null;
    if (c.letters.length && !c.letters.includes(S.form.letter)) return null;
    return `${S.form.grade}${c.letters.length ? S.form.letter : ''}`;
  }
  let autoT;
  function checkGrade(auto) {
    const ok = !!groupValue();
    $('#gradeNext').disabled = !ok;
    clearTimeout(autoT);
    if (ok && auto) autoT = setTimeout(() => { if (S.step === 'grade') go('team'); }, 420);
  }

  /* ───────────── выбор страны ───────────── */
  // страны, за которые человек уже голосовал (в прошлых раундах): id → номер раунда
  function usedTeams() {
    const m = new Map();
    if (!S.data || !S.data.config.uniqueTeam) return m;
    for (const v of S.data.votes || []) m.set(v.teamId, v.round);
    return m;
  }
  function firstName(n) { return String(n || '').split(' ')[0]; }

  function renderTeamHead() {
    const d = S.data;
    if (!d) return;
    const chip = $('#roundChip');
    chip.hidden = !(d.round > 1);
    chip.textContent = t().roundN(d.round);
    const w = $('#welcome');
    w.hidden = !(S.returning && d.person);
    if (!w.hidden) w.textContent = t().welcome(firstName(d.person.name));
    $('#teamSub').textContent = d.round > 1 ? (d.config.uniqueTeam ? t().teamSubRound : t().teamSubRoundFree) : t().teamSub;
  }

  function renderTeams(animate) {
    if (!S.data) return;
    const box = $('#teams');
    const used = usedTeams();
    box.textContent = '';
    let free = 0;
    S.data.teams.forEach((tm, i) => {
      const b = el('button', 'tcard');
      b.type = 'button';
      b.style.setProperty('--c', tm.color);
      b.style.setProperty('--ca', hexA(tm.color, 0.35));
      if (animate && !reduced) b.style.setProperty('--delay', (i * 0.045).toFixed(3) + 's');
      else b.classList.add('no-in');
      const f = el('div', 'tcard__flag');
      f.append(flagImg(tm));
      b.append(f, el('div', 'tcard__no', String(i + 1).padStart(2, '0')), el('div', 'tcard__name', loc(tm.name)));
      const r = used.get(tm.id);
      if (r) {
        b.classList.add('used');
        b.append(el('div', 'tcard__used', t().usedR(r)));
        b.disabled = true;
      } else if (tm.full) {
        b.append(el('div', 'tcard__full', t().full));
        b.disabled = true;
      } else free++;
      b.addEventListener('click', (e) => { ripple(b, e); openSheet(tm, b); });
      box.append(b);
    });
    const all = $('#allUsed');
    all.hidden = free > 0 || used.size === 0;
    all.textContent = t().allUsed;
  }
  function ripple(b, e) {
    if (reduced) return;
    const r = b.getBoundingClientRect();
    const s = el('span', 'ripple');
    const size = Math.max(r.width, r.height) * 2.2;
    s.style.width = s.style.height = `${size}px`;
    s.style.left = `${(e.clientX || r.left + r.width / 2) - r.left - size / 2}px`;
    s.style.top = `${(e.clientY || r.top + r.height / 2) - r.top - size / 2}px`;
    b.append(s);
    setTimeout(() => s.remove(), 700);
  }
  async function refreshTeams() {
    try {
      const r = await api('me');
      if (!r.ok) return;
      const before = JSON.stringify(S.data.teams) + JSON.stringify(S.data.votes);
      S.data = r.data;
      if (S.step === 'team' && before !== JSON.stringify(r.data.teams) + JSON.stringify(r.data.votes)) renderTeams(false);
    } catch (_) { /* не критично */ }
  }

  function whoLine() {
    if (S.returning && S.data.person) {
      const p = S.data.person;
      return { name: p.name, sub: p.role === 'teacher' ? t().teacher1 : `${t().student1} · ${p.group}` };
    }
    const name = prettyName(S.form.name);
    const sub = S.form.role === 'teacher' ? t().teacher1 : `${t().student1} · ${groupValue() || ''}`;
    return { name, sub };
  }

  /* ───────────── подтверждение ───────────── */
  let sheetTeam = null;
  let sheetCard = null;
  function openSheet(tm, card) {
    sheetTeam = tm;
    sheetCard = card;
    const p = $('.sheet__panel');
    p.style.setProperty('--c', tm.color);
    p.style.setProperty('--ca', hexA(tm.color, 0.4));
    $('#sheetFlag').src = flagSrc(tm);
    $('#sheetTitle').textContent = t().confirmTitle(loc(tm.name));
    const w = whoLine();
    const who = $('#sheetWho');
    who.textContent = w.name;
    who.append(el('span', null, w.sub));
    $('#sheetYes').disabled = false;
    $('#sheet').hidden = false;
    $('#sheet').classList.remove('closing');
    $$('.tcard').forEach((c) => c.classList.toggle('sel', c === card));
    if (navigator.vibrate) navigator.vibrate(12);
  }
  function closeSheet() {
    $('#sheet').hidden = true;
    $$('.tcard').forEach((c) => c.classList.remove('sel'));
  }

  async function submit() {
    if (S.sending || !sheetTeam) return;
    S.sending = true;
    $('#sheetYes').disabled = true;
    const tm = sheetTeam;
    // один requestId на попытку: при обрыве связи повтор уходит с тем же номером
    let rid = MCV.session.get(RID_KEY);
    if (!rid) { rid = MCV.rid(); MCV.session.set(RID_KEY, rid); }
    const body = S.returning ? { teamId: tm.id, rid } : { name: S.form.name, role: S.form.role, group: groupValue(), teamId: tm.id, rid };
    try {
      const r = await api('vote', body);
      const d = r.data || {};
      if (d.error !== 'busy' && d.error !== 'server') MCV.session.del(RID_KEY); // ответ получен — следующая попытка будет новой
      if (r.ok || d.error === 'already') {
        if (r.ok) MCV.session.del(TK_KEY); // билет использован
        try { sessionStorage.removeItem('mt_draft'); } catch (_) { /* */ }
        Object.assign(S.data, { person: d.person, vote: d.vote, votes: d.votes || [] });
        if (typeof d.voters === 'number') S.data.voters = d.voters;
        if (typeof d.roundVoters === 'number') S.data.roundVoters = d.roundVoters;
        S.returning = false;
        if (r.ok && !reduced) {
          launchStar($('#sheetFlag'), tm.color);
          $('#sheet').classList.add('closing');
          setTimeout(() => { closeSheet(); showDone(true); }, 650);
        } else {
          closeSheet();
          showDone(r.ok);
        }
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

  async function reload() {
    try {
      const r = await api('me');
      if (r.ok) { S.data = r.data; return true; }
    } catch (_) { /* */ }
    return false;
  }

  async function handleError(code) {
    if (code === 'expired' || code === 'new_round' || code === 'closed') {
      await reload();
      return route();
    }
    if (code === 'cookies') return showMsg('cookies');
    if (code === 'device') {
      // идентификатор устройства не принят (например, данные сайта очищены) — получаем новый
      await reload();
      if (!MCV.local.ok) return showMsg('cookies');
      return toast(t().e.generic);
    }
    if (code && code.startsWith('name_')) {
      setNameError(code);
      return go('name');
    }
    if (code === 'bad_group') { await reload(); renderGrades(); toast(t().e.bad_group); return go('grade'); }
    if (code === 'team_full' || code === 'team_used' || code === 'team_gone') {
      await reload();
      if (S.step === 'team') renderTeams(false);
      return toast(t().e[code]);
    }
    if (code === 'rate') return toast(t().e.rate);
    toast(t().e.generic);
  }

  /* ───────────── звезда улетает на большой экран ─────────────
     Путь — как у звёзд на экране: вверх по петлям-овалам, с лёгким сносом в сторону. */
  function launchStar(fromEl, color) {
    const r = fromEl.getBoundingClientRect();
    const star = el('div', 'launch');
    star.innerHTML = ICONS.star; // статичная иконка
    star.style.setProperty('--c', color);
    document.body.append(star);
    const x0 = r.left + r.width / 2;
    const y0 = r.top + r.height / 2;
    const rise = y0 + 120;
    const R = Math.min(56, innerWidth * 0.13);
    const dir = Math.random() < 0.5 ? -1 : 1;
    const drift = dir * innerWidth * 0.18;
    const loops = 2.3;
    const N = 48;
    const pts = [];
    for (let i = 0; i <= N; i++) {
      const p = i / N;
      const a = p * loops * Math.PI * 2;
      const x = x0 + dir * Math.sin(a) * R + drift * p * p;
      const y = y0 - rise * p - (1 - Math.cos(a)) * R * 0.55;
      pts.push([x, y, p]);
    }
    const frames = pts.map(([x, y, p]) => ({
      transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) rotate(${Math.round(p * 600)}deg) scale(${(p < 0.1 ? 0.3 + p * 9 : 1.2 - p * 0.55).toFixed(3)})`,
      opacity: p > 0.88 ? ((1 - p) / 0.12).toFixed(3) : 1,
      offset: p,
    }));
    const DUR = 1800;
    star.animate(frames, { duration: DUR, easing: 'cubic-bezier(.35,.05,.4,1)', fill: 'forwards' }).onfinish = () => star.remove();
    // искорки-след
    const t0 = performance.now();
    let last = 0;
    (function trail(now) {
      const k = (now - t0) / DUR;
      if (k >= 0.92) return;
      if (now - last > 34) {
        last = now;
        const b = star.getBoundingClientRect();
        const s = el('i', 'spark');
        s.style.left = `${b.left + b.width / 2}px`;
        s.style.top = `${b.top + b.height / 2}px`;
        s.style.setProperty('--c', Math.random() < 0.5 ? color : '#FFE7A3');
        document.body.append(s);
        setTimeout(() => s.remove(), 900);
      }
      requestAnimationFrame(trail);
    })(t0);
    if (navigator.vibrate) navigator.vibrate([20, 40, 30]);
    toast(t().launch, true);
  }

  /* ───────────── готово: «бюллетень», раунды и итоги ───────────── */
  function teamOf(id) {
    return (S.data && S.data.teams.find((x) => x.id === id)) || { id, name: { ru: id, kk: id, en: id }, flag: id, color: '#F5CF72' };
  }
  function shownVote() {
    const d = S.data;
    if (!d) return null;
    return d.vote || (d.votes && d.votes.length ? d.votes[d.votes.length - 1] : null);
  }

  function showDone(celebrate) {
    if (!shownVote()) return route();
    renderDone(celebrate);
    if (S.step !== 'done') go('done');
    if (celebrate) {
      const tm = teamOf(shownVote().teamId);
      $('.done').classList.remove('fresh');
      void $('.done').offsetWidth;
      $('.done').classList.add('fresh');
      if (navigator.vibrate) navigator.vibrate([30, 40, 60]);
      setTimeout(() => confetti(tm.color), 350);
    }
    startPolling();
  }

  function renderDone(celebrate) {
    const d = S.data;
    const v = shownVote();
    if (!v || !d.person) return;
    const p = d.person;
    const tm = teamOf(v.teamId);
    const current = !!d.vote;
    $('#doneHead').hidden = !current;
    $('#doneHello').textContent = d.round > 1 ? t().doneHelloRound(v.round) : t().doneHello;
    $('#ballotLbl').textContent = d.round > 1 || v.round > 1 ? `${t().doneChoice} · ${t().roundN(v.round)}` : t().doneChoice;
    $('#doneFlag').src = flagSrc(tm);
    $('#doneFlagWrap').style.setProperty('--ca', hexA(tm.color, 0.55));
    $('#ballot').style.setProperty('--c', tm.color);
    $('#doneTeam').textContent = loc(tm.name);
    $('#doneName').textContent = p.name;
    $('#doneGroup').textContent = p.role === 'teacher' ? t().teacher1 : `${t().student1} · ${p.group}`;
    $('#doneNo').textContent = String(v.no || '—');
    renderMyVotes();
    renderBanner(celebrate);
    renderOutcome(false);
  }

  // список голосов по раундам (если раундов больше одного)
  function renderMyVotes() {
    const votes = (S.data.votes || []).slice().sort((a, b) => a.round - b.round);
    const box = $('#myVotes');
    box.hidden = votes.length < 2;
    if (box.hidden) return;
    const list = $('#myVotesList');
    list.textContent = '';
    votes.forEach((v, i) => {
      const tm = teamOf(v.teamId);
      const it = el('div', 'mv');
      it.style.setProperty('--i', String(i));
      it.style.setProperty('--c', tm.color);
      it.append(el('span', 'mv__r', String(v.round)));
      const f = el('span', 'mv__flag');
      f.append(flagImg(tm));
      it.append(f, el('span', 'mv__name', loc(tm.name)));
      list.append(it);
    });
  }

  // плашка «Начался новый раунд — сканируйте QR» или «приём закрыт»
  let bannerKey = '';
  function renderBanner() {
    const d = S.data;
    const box = $('#roundBanner');
    let kind = null;
    if (d.stage === 'vote' && d.person && !d.vote) kind = d.open ? 'new' : 'paused';
    box.hidden = !kind;
    if (!kind) { bannerKey = ''; return; }
    box.classList.toggle('rbanner--new', kind === 'new');
    $('#rbIcon').innerHTML = kind === 'new' ? ICONS.scan : ICONS.lock; // статичная иконка
    $('#rbTitle').textContent = kind === 'new' ? t().newRoundT(d.round) : t().pausedT;
    $('#rbText').textContent = kind === 'new' ? t().newRoundX : t().pausedX;
    const key = kind + d.round;
    if (bannerKey && bannerKey !== key && kind === 'new') {
      box.classList.remove('pop');
      void box.offsetWidth;
      box.classList.add('pop');
      if (navigator.vibrate) navigator.vibrate([40, 50, 40]);
    }
    bannerKey = key;
  }

  // Итог на телефоне появляется только после того, как победителя объявили на большом экране
  let shownWinners = '';
  function renderOutcome(fromPoll) {
    const d = S.data;
    const winners = d && d.winners && d.winners.length ? d.winners : null;
    const look = $('#doneLook');
    look.textContent = d && d.stage === 'results' && !winners ? t().doneLookResults : winners || !d.vote ? '' : t().doneLook;
    look.hidden = !look.textContent;
    $('#winner').hidden = !winners;
    if (winners) $('#doneHead').hidden = true;
    $('.done').classList.toggle('has-winner', !!winners);
    renderVoters();
    renderStandings();
    if (!winners) { shownWinners = ''; return; }
    const flags = $('#winnerFlags');
    flags.textContent = '';
    for (const id of winners) {
      const w = el('div', 'winner__flag');
      w.append(flagImg(teamOf(id)));
      flags.append(w);
    }
    $('#winnerLbl').textContent = winners.length > 1 ? t().winners : t().winner;
    $('#winnerName').textContent = winners.map((id) => loc(teamOf(id).name)).join('\n');
    const myTeams = new Set((d.votes || []).map((v) => v.teamId));
    const mine = winners.some((id) => myTeams.has(id));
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

  // «Всего голосов: 143 · в этом раунде: 37» — пока идёт голосование
  let votersShown = null;
  function renderVoters() {
    const d = S.data;
    const n = d && typeof d.voters === 'number' ? d.voters : null;
    const box = $('#voters');
    box.hidden = n === null || n < 1;
    if (box.hidden) { votersShown = null; return; }
    let txt = t().voters(n);
    if (d.round > 1 && typeof d.roundVoters === 'number') txt += ` · ${t().votersRound(d.roundVoters)}`;
    $('#votersTxt').textContent = txt;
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
    const mine = new Set((S.data.votes || []).map((v) => v.teamId));
    rows.forEach((e, i) => {
      const tm = teamOf(e.id);
      const li = el('li', 'st' + (e.rank <= 3 ? ' st--p' + e.rank : '') + (mine.has(e.id) ? ' st--mine' : ''));
      li.style.setProperty('--i', String(i));
      li.append(el('span', 'st__rank', String(e.rank)));
      const f = el('span', 'st__flag');
      f.append(flagImg(tm));
      li.append(f);
      const nm = el('span', 'st__name', loc(tm.name));
      if (mine.has(e.id)) nm.append(el('small', null, t().mine));
      li.append(nm);
      const c = el('span', 'st__count');
      c.append(el('b', null, String(e.count)), el('span', null, t().votesN(e.count)));
      li.append(c);
      list.append(li);
    });
  }

  // Телефон тихо проверяет, не начался ли новый раунд или итоги (раз в ~40–60 секунд и при возвращении на вкладку)
  let pollT = null;
  function startPolling() {
    clearTimeout(pollT);
    pollT = setTimeout(poll, 40000 + Math.random() * 20000); // реже, чем раньше: бережём квоты Apps Script
  }
  async function poll() {
    if (document.hidden) return startPolling();
    try {
      const r = await api('me');
      if (r.ok) {
        const had = !!S.data;
        S.data = r.data;
        if (S.step === 'done') {
          // новый QR уже отсканирован в этой вкладке или организатор удалил голос
          if (!r.data.person || (!r.data.vote && r.data.open && r.data.ticket && r.data.stage === 'vote')) return route();
          renderDone(false);
          renderOutcome(had);
        } else if (S.step === 'msg' && (S.msg === 'closed' || S.msg === 'results')) {
          if (r.data.person || (r.data.open && r.data.ticket) || r.data.ticketOld) return route();
          const kind = r.data.stage === 'results' ? 'results' : 'closed';
          showMsg(kind, S.msg === kind);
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
    const round = S.data ? S.data.round : 1;
    const m = {
      expired: ['scan', t().expiredT, t().expiredX],
      newround: ['scan', t().newRoundT(round), t().newRoundX],
      closed: ['lock', t().closedT, t().closedX],
      results: ['star', t().resultsT, t().resultsX],
      cookies: ['warn', t().cookiesT, t().cookiesX],
      network: ['warn', t().e.network, '', true],
      demo: ['star', t().demoT, t().demoX],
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
    if (code) pulse($('#nameForm'));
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
    if (reduced) return;
    const cv = $('#confetti');
    const ctx = cv.getContext('2d');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = innerWidth * dpr;
    cv.height = innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cols = [color, '#FFF1C4', '#F5CF72', '#E9B949', '#ffffff'];
    const parts = [];
    for (let i = 0; i < count; i++) {
      const star = Math.random() < 0.18;
      parts.push({
        x: innerWidth / 2 + (Math.random() - 0.5) * 80,
        y: innerHeight * 0.32,
        vx: (Math.random() - 0.5) * 13,
        vy: -Math.random() * 13 - 3,
        w: 5 + Math.random() * 6, h: 3 + Math.random() * 4,
        r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
        c: star ? '#FFE39A' : cols[(Math.random() * cols.length) | 0], life: 0, max: 90 + Math.random() * 60, star,
      });
    }
    function starPath(r) {
      ctx.beginPath();
      for (let k = 0; k < 10; k++) {
        const rr = k % 2 ? r * 0.45 : r;
        const a = (k * Math.PI) / 5 - Math.PI / 2;
        ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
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
        if (p.star) starPath(p.w);
        else ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 1);
        ctx.restore();
      }
      if (alive) requestAnimationFrame(loop);
      else ctx.clearRect(0, 0, innerWidth, innerHeight);
    })();
  }

  let toastT;
  function toast(msg, nice) {
    const b = $('#toast');
    b.textContent = msg;
    b.classList.toggle('toast--nice', !!nice);
    b.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => { b.hidden = true; }, nice ? 2600 : 3800);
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
    pulse(b);
    renderProgress();
    // учитель — сразу к выбору страны, ученик — к выбору класса
    setTimeout(() => go(S.form.role === 'teacher' ? 'team' : 'grade'), 320);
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
    // адрес Apps Script ещё не указан (config.js) — сайт в режиме демонстрации
    if (!(window.MCV_CONFIG || {}).apiUrl) return showMsg('demo');
    let r;
    let e = null;
    try {
      const sc = await scanFromHash();
      if (sc && sc !== 'ok') e = sc;
      r = await api('me');
    } catch (_) {
      return showMsg('network');
    }
    if (!r.ok) return showMsg('network');
    S.data = r.data;
    applyTexts();
    renderGrades();
    renderMarquee();
    $('#name').value = S.form.name;
    $$('.role').forEach((x) => x.classList.toggle('sel', x.dataset.role === S.form.role));
    // Человек уже голосовал раньше и отсканировал устаревший код (например, в первые секунды нового раунда
    // экран ещё показывал прежний QR): просим отсканировать ещё раз, а не показываем молча прошлый голос
    const d = S.data;
    if (e === 'expired' && d.person && !d.vote && d.open && d.stage === 'vote' && !d.ticket) return showMsg('expired');
    route();
    if (e === 'rate') toast(t().e.rate);
  }
  // QR-код отсканирован ещё раз, а страница уже открыта в этой вкладке: браузер меняет только #k=…,
  // без перезагрузки — обрабатываем новый ключ так же, как при открытии
  window.addEventListener('hashchange', () => {
    if (!/[#&]k=[a-z0-9]{10}/.test(location.hash)) return;
    S.msg = null;
    closeSheet();
    init();
  });
  init();
})();
