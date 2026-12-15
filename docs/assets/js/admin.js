/* Панель организатора: пульт, страны, голоса, участники, Excel, журнал, настройки.
   Все действия выполняет Google Apps Script после проверки входа (assets/js/api.js → MCV.admin.call).
   Скрытые кнопки здесь — только удобство: права проверяет сервер. */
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
  function plural(n, forms) {
    const a = Math.abs(n) % 100;
    const b = a % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b > 1 && b < 5) return forms[1];
    if (b === 1) return forms[0];
    return forms[2];
  }
  const VOTES = ['голос', 'голоса', 'голосов'];
  const PEOPLE = ['человек', 'человека', 'человек'];

  const ERR = {
    name_invalid: 'Имя: только буквы, пробел и дефис',
    name_full: 'Нужны имя и фамилия',
    name_bad: 'Недопустимое имя',
    name_taken: 'Человек с таким именем уже есть в списке',
    already: 'У этого человека уже есть голос в этом раунде',
    team_used: 'Этот человек уже голосовал за эту страну (правило «за одну страну — один раз»)',
    team_full: 'Лимит голосов за эту страну исчерпан',
    bad_group: 'Выберите класс из списка',
    bad_round: 'Такого раунда нет',
    bad_request: 'Проверьте поля',
    rate: 'Слишком много запросов, подождите немного',
    auth: 'Сессия истекла — войдите снова',
    no_votes: 'Пока нет ни одного голоса',
    results_active: 'Идёт церемония результатов — сначала вернитесь к голосованию',
    not_started: 'Церемония ещё не начата',
    round_empty: 'В этом раунде ещё никто не голосовал — новый раунд пока не нужен',
    round_has_votes: 'В этом раунде уже есть голоса — отменить его нельзя',
    no_round: 'Это первый раунд',
    too_many: 'Больше 20 стран на экран не помещается',
    too_few: 'На экране должно остаться хотя бы 2 страны',
    has_votes: 'За эту страну уже голосовали — сначала перенесите или удалите её голоса',
    exists: 'Эта страна уже есть в списке',
    bad_flag: 'Неизвестная страна',
    bad_name: 'Название на русском не может быть пустым',
    bad_color: 'Неверный цвет',
    bad_classes: 'Выберите хотя бы одну параллель',
    not_found: 'Запись не найдена — обновите страницу',
    confirm: 'Не подтверждено',
    rate: 'Слишком много запросов, подождите немного',
  };
  const errText = (r, fallback) => {
    const code = r && r.data && r.data.error;
    return ERR[code] || MCV.NET_TEXT[code] || fallback || 'Не получилось';
  };

  let S = null;
  let tab = 'control';
  let reveal = false; // показывать ли, кто за кого голосовал (по умолчанию скрыто — вдруг экран ноутбука виден залу)
  let catalog = null;
  let lastRound = null;
  const prevStat = {};

  /* ───────── сеть ─────────
     api('действие', данные) → { ok, data }. Изменения не повторяются автоматически при обрыве связи
     (иначе можно, например, пропустить место в церемонии); «сервер занят» повторяется — действие ещё не выполнено. */
  async function api(action, body, opts) {
    try {
      const j = await MCV.admin.call(action, body || {}, opts);
      return { ok: j.ok !== false, data: j };
    } catch (e) {
      if (e.code === 'auth') throw e; // уже переходим на страницу входа
      setConn(false);
      return { ok: false, data: { error: e.code || 'network' } };
    }
  }

  function toast(msg, bad) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.toggle('bad', !!bad);
    t.hidden = false;
    t.style.animation = 'none';
    void t.offsetWidth;
    t.style.animation = '';
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, bad ? 4200 : 2600);
  }

  /* Красивое окно подтверждения вместо confirm() / prompt() */
  function ask({ title, text, ok = 'Да', danger = false, input = null }) {
    const d = $('#dlgAsk');
    $('#askTitle').textContent = title;
    $('#askText').textContent = text || '';
    $('#askText').hidden = !text;
    $('#askOk').textContent = ok;
    d.classList.toggle('dlg--danger', danger);
    const inp = $('#askInput');
    inp.hidden = !input;
    inp.value = '';
    inp.placeholder = input || '';
    return new Promise((resolve) => {
      const done = () => {
        d.removeEventListener('close', done);
        if (d.returnValue !== 'ok') return resolve(false);
        resolve(input ? inp.value.trim() : true);
      };
      d.addEventListener('close', done);
      d.returnValue = '';
      d.showModal();
      (input ? inp : $('#askOk')).focus();
    });
  }

  /* ───────── помощники ───────── */
  const team = (id) => (S && S.teams.find((x) => x.id === id)) || { id, name: { ru: id || '—' }, flag: 'xx', color: '#F5CF72', count: 0, byRound: {} };
  const teamName = (id) => team(id).name.ru;
  const flagSrc = (flag) => MCV.flagSrc(flag);
  function flagImg(src) {
    const img = new Image();
    img.src = src;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    return img;
  }
  const groupText = (p) => (p.role === 'teacher' ? 'Учитель' : p.group || '—');
  const today = () => new Date().toDateString();
  function fmtTime(at) {
    const d = new Date(at);
    const t = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    if (d.toDateString() === today()) return t;
    return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' }) + ' ' + t.slice(0, 5);
  }
  const norm = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е').trim();
  const stage = () => (S ? S.settings.stage : 'vote');
  const locked = () => stage() !== 'vote';
  const roundsCount = () => (S ? S.settings.round : 1);

  // перерисовку таблицы откладываем, пока в ней открыт выпадающий список
  const pending = new Set();
  function busy(box) {
    const a = document.activeElement;
    return a && box.contains(a) && (a.tagName === 'SELECT' || a.tagName === 'INPUT');
  }
  function guard(box, fn) {
    if (busy(box)) {
      if (!pending.has(fn)) {
        pending.add(fn);
        box.addEventListener('focusout', () => setTimeout(() => { pending.delete(fn); fn(); }, 60), { once: true });
      }
      return;
    }
    fn();
  }

  /* ───────── загрузка ─────────
     admin_state с версией: если ничего не изменилось, сервер отвечает коротким «same». */
  let ver = '';
  let loadSeq = 0;
  async function load(force) {
    const seq = ++loadSeq;
    const r = await api('admin_state', force ? {} : { ver }, { retry: 1, timeout: 30000 });
    if (seq !== loadSeq) return; // пришёл ответ на более старый запрос
    if (!r.ok) return;
    setConn(true);
    if (r.data.same) return;
    ver = r.data.ver;
    S = r.data;
    S.byId = new Map(S.people.map((p) => [p.id, p]));
    S.votes = [];
    for (const p of S.people) for (const v of p.votes) S.votes.push(Object.assign({ person: p }, v));
    S.votes.sort((a, b) => b.at - a.at || b.no - a.no);
    render();
  }

  function render() {
    document.body.classList.toggle('secret', !reveal);
    $('#eyeTxt').textContent = reveal ? 'Скрыть голоса' : 'Показать голоса';
    $('#label').textContent = MCV.config.label || '';
    renderStats();
    $('#tcTeams').textContent = String(S.teams.length);
    $('#tcVotes').textContent = S.votes.length ? String(S.votes.length) : '';
    $('#tcPeople').textContent = S.people.length ? String(S.people.length) : '';
    renderControl();
    renderTab();
  }
  function renderTab() {
    if (tab === 'teams') renderTeams();
    else if (tab === 'votes') renderVotes();
    else if (tab === 'people') renderPeople();
    else if (tab === 'excel') renderExcel();
    else if (tab === 'log') renderLog();
    else if (tab === 'settings') renderSettings();
  }

  function setStat(id, value) {
    const b = $(id);
    const v = String(value);
    if (b.textContent === v) return;
    b.textContent = v;
    if (prevStat[id] != null) { b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }
    prevStat[id] = v;
  }
  function renderStats() {
    const t = S.totals;
    const st = S.settings;
    setStat('#stTotal', t.total);
    setStat('#stRound', t.round || 0);
    $('#stRoundLbl').textContent = `в раунде ${st.round}`;
    setStat('#stPeople', t.people);
    setStat('#stStudents', t.students);
    setStat('#stTeachers', t.teachers);
    const results = st.stage === 'results';
    $('#stStage').textContent = results ? 'Итоги' : st.open ? 'Голосуют' : 'Пауза';
    $('.stat--stage').dataset.state = results ? 'results' : st.open ? 'open' : 'closed';
  }

  /* ───────── вкладки ───────── */
  const TABS = ['control', 'teams', 'votes', 'people', 'excel', 'log', 'settings'];
  function showTab(name, push) {
    if (!TABS.includes(name)) name = 'control';
    tab = name;
    for (const b of $$('#tabs button')) {
      const on = b.dataset.tab === name;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    }
    for (const t of TABS) $('#pane-' + t).hidden = t !== name;
    if (push && location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
    try { sessionStorage.setItem('adminTab', name); } catch (_) { /* */ }
    if (S) renderTab();
    const btn = $(`#tabs button[data-tab="${name}"]`);
    if (btn && btn.scrollIntoView) btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) showTab(b.dataset.tab, true);
  });
  window.addEventListener('hashchange', () => showTab(location.hash.slice(1)));

  /* ═════════ ПУЛЬТ ═════════ */
  let clock = 0;
  function renderControl() {
    const st = S.settings;
    const results = st.stage === 'results';
    const open = !!st.open;
    $('#open').classList.toggle('on', open);
    $('#open').setAttribute('aria-checked', String(open));
    $('#open').disabled = results;
    $('#openHint').textContent = results ? 'Закрыт — идёт церемония результатов'
      : open ? 'Открыт — можно сканировать QR-код' : 'Закрыт — новые голоса не принимаются';
    for (const b of $('#lang').children) b.classList.toggle('on', b.dataset.v === st.lang);
    clock = typeof st.now === 'number' ? st.now - Date.now() : 0;
    for (const b of $('#timer').children) b.disabled = results;
    renderTimer();
    const joinBase = new URL('join.html', location.href).href.split('#')[0].split('?')[0];
    $('#joinBase').textContent = joinBase + '#k=…';
    const local = !/^https:/.test(joinBase) || /\/\/(localhost|127\.|\[::1\])/.test(joinBase);
    $('#joinWarn').hidden = !local;
    $('#joinWarn').textContent = 'Это локальный адрес — телефоны его не откроют. Для мероприятия откройте панель с опубликованного сайта GitHub Pages (https://…github.io/…).';
    renderRounds();
    renderCeremony();
    renderBars();
  }

  function renderRounds() {
    const st = S.settings;
    const inRound = S.totals.round || 0;
    const no = $('#rNo');
    no.textContent = String(st.round);
    if (lastRound != null && lastRound !== st.round) {
      const box = no.parentElement;
      box.classList.remove('pop'); void box.offsetWidth; box.classList.add('pop');
    }
    lastRound = st.round;
    $('#rVotes').textContent = String(inRound);
    $('#rVotesLbl').textContent = `${plural(inRound, VOTES)} в этом раунде`;
    $('#rHint').textContent = st.round > 1
      ? 'Каждый может проголосовать ещё раз — по новому QR-коду на экране.'
      : 'Когда все проголосуют, можно начать второй раунд: появится новый QR-код.';
    const list = $('#rList');
    list.textContent = '';
    if (S.rounds.length > 1) {
      for (const r of S.rounds) {
        const c = el('span', 'rchip' + (r.no === st.round ? ' cur' : ''));
        c.append(`Раунд ${r.no} · `, el('b', null, String(r.total)));
        c.title = 'Начат в ' + fmtTime(r.at);
        list.append(c);
      }
    }
    const btn = $('#rNext');
    btn.textContent = `Начать раунд ${st.round + 1} — новый QR-код`;
    btn.disabled = st.stage !== 'vote' || inRound === 0;
    btn.title = inRound === 0 ? 'В этом раунде ещё никто не голосовал' : '';
    $('#rPrev').hidden = !(st.round > 1 && inRound === 0 && st.stage === 'vote');
    $('#rPrev').textContent = `Отменить раунд ${st.round} (он пустой) и вернуться к раунду ${st.round - 1}`;
    $('#rRule').textContent = st.uniqueTeam ? ' За одну и ту же страну человек может проголосовать только один раз за всё мероприятие.' : '';
  }
  $('#rNext').addEventListener('click', async () => {
    const n = S.settings.round + 1;
    const ok = await ask({
      title: `Начать раунд ${n}?`,
      text: `На большом экране появится новый QR-код и анимация «Раунд ${n}». Каждый сможет проголосовать ещё раз. Голоса раунда ${n - 1} сохранятся и войдут в общий итог.`,
      ok: `Начать раунд ${n}`,
    });
    if (!ok) return;
    const r = await api('round', { action: 'next' });
    if (!r.ok) return toast(errText(r), true);
    toast(`Раунд ${n} начался!`);
    load();
  });
  $('#rPrev').addEventListener('click', async () => {
    const n = S.settings.round;
    const ok = await ask({ title: `Отменить раунд ${n}?`, text: `В нём нет голосов. Вернётся раунд ${n - 1} и его QR-код.`, ok: 'Отменить раунд' });
    if (!ok) return;
    const r = await api('round', { action: 'prev' });
    if (!r.ok) return toast(errText(r), true);
    load();
  });

  // церемония
  function nextUp() {
    const r = S.results;
    if (!r) return null;
    const others = r.table.filter((e) => e.rank !== 1).reverse();
    if (r.reveal < others.length) return [others[r.reveal]];
    if (r.reveal < r.n) return r.table.filter((e) => e.rank === 1);
    return null;
  }
  function renderCeremony() {
    const results = S.settings.stage === 'results' && S.results;
    $('#cerIdle').hidden = !!results;
    $('#cerRun').hidden = !results;
    $('#ceremony').classList.toggle('is-running', !!results);
    $('#pane-control').classList.toggle('is-results', !!results);
    if (!results) {
      $('#cerStatus').textContent = '';
      $('#cerStart').disabled = !S.totals.total;
      return;
    }
    const r = S.results;
    const done = r.reveal >= r.n;
    $('#cerStatus').textContent = done ? '· победитель объявлен' : `· идёт · голосов в итогах: ${r.total}`;
    $('#cerBar').style.width = (r.reveal / r.n) * 100 + '%';
    $('#cerTxt').textContent = done ? `Показаны все места (${r.n} из ${r.n})` : `Показано ${r.reveal} из ${r.n}`;
    const nx = nextUp();
    const box = $('#cerNext');
    box.textContent = '';
    if (nx) {
      const isFinal = r.reveal === r.n - 1;
      box.append(el('span', 'cer-next__lbl', isFinal ? 'Дальше — победитель:' : `Дальше — ${nx[0].rank} место:`));
      for (const e of nx) {
        const chip = el('span', 'cer-next__team');
        chip.append(flagImg(flagSrc(team(e.id).flag)), el('b', null, teamName(e.id)), el('em', null, `${e.count} ${plural(e.count, VOTES)}`));
        box.append(chip);
      }
    } else {
      box.append(el('span', 'cer-next__lbl', 'Все места объявлены 🎉'));
    }
    $('#cerNextBtn').disabled = done;
    $('#cerNextBtn').textContent = r.reveal === r.n - 1 ? 'Объявить победителя! 🏆' : r.reveal === 0 ? 'Открыть первое место →' : 'Открыть следующее место →';
    $('#cerPrev').disabled = r.reveal === 0;
    $('#cerAll').disabled = done;
    $('#cerAuto').disabled = done;
    $('#cerAuto').classList.toggle('on', !!S.settings.auto);
    $('#cerAuto').textContent = S.settings.auto ? '❚❚ Пауза' : '▶ Авто';
  }
  async function results(action, confirm) {
    if (confirm && !(await ask(confirm))) return;
    const r = await api('results', { action });
    if (!r.ok) return toast(errText(r), true);
    load();
  }
  $('#cerStart').addEventListener('click', () => results('start', { title: 'Начать объявление результатов?', text: 'Приём голосов закроется, большой экран переключится на табло итогов. Итог — сумма голосов всех раундов.', ok: 'Начать церемонию' }));
  $('#cerNextBtn').addEventListener('click', () => results('next'));
  $('#cerPrev').addEventListener('click', () => results('prev'));
  $('#cerAll').addEventListener('click', () => results('all', { title: 'Показать все места сразу?', text: 'Включая победителя.', ok: 'Показать всё' }));
  $('#cerAuto').addEventListener('click', () => results('auto'));
  $('#cerRestart').addEventListener('click', () => results('start', { title: 'Начать церемонию заново?', text: 'Итоги будут пересчитаны по текущим голосам, все места снова скроются.', ok: 'Заново' }));
  $('#cerStop').addEventListener('click', () => results('stop', { title: 'Вернуться к голосованию?', text: 'Табло итогов исчезнет с большого экрана. Приём голосов останется закрытым — откройте его переключателем, если нужно.', ok: 'Вернуться' }));

  // голоса по странам: полоса делится на раунды
  function renderBars() {
    const R = S.rounds.length || 1;
    const max = Math.max(1, ...S.teams.map((t) => t.count));
    const bars = $('#bars');
    bars.textContent = '';
    S.teams.slice().sort((a, b) => b.count - a.count).forEach((t) => {
      const row = el('div', 'bar');
      const track = el('div', 'bar__track');
      for (let r = 1; r <= R; r++) {
        const n = t.byRound[r] || 0;
        if (!n) continue;
        const seg = el('div', 'bar__seg');
        seg.style.width = (n / max) * 100 + '%';
        seg.style.setProperty('--c', t.color);
        seg.style.opacity = String(R > 1 ? 0.45 + 0.55 * (r / R) : 1);
        seg.title = `Раунд ${r}: ${n}`;
        track.append(seg);
      }
      row.append(flagImg(flagSrc(t.flag)), el('div', 'bar__name', t.name.ru), track, el('div', 'bar__num', String(t.count)));
      bars.append(row);
    });
    const lg = $('#legend');
    lg.textContent = '';
    if (R > 1) {
      for (let r = 1; r <= R; r++) {
        const s = el('span');
        const i = el('i');
        i.style.opacity = String(0.45 + 0.55 * (r / R));
        s.append(i, `Раунд ${r}`);
        lg.append(s);
      }
    }
  }

  // таймер закрытия голосования
  let timerTick = null;
  function renderTimer() {
    const dl = S && S.settings.open ? S.settings.deadline : null;
    $('#timerOff').hidden = !dl;
    $('#timer').classList.toggle('is-running', !!dl);
    if (!dl) {
      clearInterval(timerTick);
      timerTick = null;
      $('#timerHint').textContent = S && S.settings.stage === 'results' ? 'Недоступен во время церемонии' : 'Закрыть приём голосов автоматически';
      $('#timerHint').classList.remove('hot');
      return;
    }
    const left = Math.max(0, dl - (Date.now() + clock));
    const sec = Math.ceil(left / 1000);
    $('#timerHint').textContent = `Приём закроется через ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    $('#timerHint').classList.toggle('hot', left <= 60000);
    if (!timerTick) timerTick = setInterval(renderTimer, 500);
  }

  async function setSettings(patch, okMsg) {
    const r = await api('settings', patch);
    if (!r.ok) { toast(errText(r), true); return false; }
    if (okMsg) toast(okMsg);
    load();
    return true;
  }
  $('#open').addEventListener('click', async () => {
    const next = !S.settings.open;
    if (!next && !(await ask({ title: 'Закрыть приём голосов?', text: 'Новые голоса не будут приниматься, пока вы снова его не откроете.', ok: 'Закрыть' }))) return;
    setSettings({ open: next });
  });
  $('#lang').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setSettings({ lang: b.dataset.v }); });
  $('#timer').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const v = Number(b.dataset.v);
    if (v === 0) return setSettings({ timer: 0 });
    const min = v / 60;
    if (!S.settings.open && !(await ask({ title: 'Открыть приём голосов?', text: `Приём откроется и автоматически закроется через ${min} мин.`, ok: 'Открыть' }))) return;
    setSettings({ timer: v });
  });

  /* ═════════ СТРАНЫ ═════════ */
  const drafts = new Map(); // id → { ru, kk, en, color } — несохранённые правки
  let teamsSig = '';
  let dragId = null;

  function teamSignature() {
    return JSON.stringify([locked(), S.teams.map((t) => [t.id, t.flag, t.color, t.name.ru, t.name.kk, t.name.en])]);
  }
  function renderTeams() {
    const max = S.limits.maxTeams;
    $('#teamsCount').textContent = `${S.teams.length} из ${max}`;
    $('#teamsLock').hidden = !locked();
    $('#tAddOpen').disabled = locked() || S.teams.length >= max;
    $('#tAddOpen').title = S.teams.length >= max ? `Максимум ${max} стран` : '';
    const list = $('#tList');
    list.classList.toggle('locked', locked());
    const sig = teamSignature();
    for (const id of drafts.keys()) if (!S.teams.some((t) => t.id === id)) drafts.delete(id);
    if (sig === teamsSig && list.children.length === S.teams.length) {
      // изменились только голоса — обновляем цифры, не трогая поля ввода
      for (const t of S.teams) {
        const row = list.querySelector(`[data-id="${CSS.escape(t.id)}"]`);
        if (!row) continue;
        row.querySelector('.trow__count b').textContent = String(t.count);
        row.querySelector('.trow__count span').textContent = plural(t.count, VOTES);
        setDelState(row.querySelector('.ibtn--del'), t);
      }
      return;
    }
    teamsSig = sig;
    list.textContent = '';
    S.teams.forEach((t, i) => list.append(teamRow(t, i)));
  }
  function setDelState(btn, t) {
    const few = S.teams.length <= S.limits.minTeams;
    btn.disabled = locked() || t.count > 0 || few;
    btn.title = t.count > 0 ? 'За эту страну уже голосовали — удалить нельзя' : few ? `Должно остаться хотя бы ${S.limits.minTeams} страны` : 'Удалить страну';
  }
  function teamRow(t, i) {
    const row = el('li', 'trow');
    row.dataset.id = t.id;
    row.style.setProperty('--c', t.color);
    row.style.animationDelay = Math.min(i * 35, 500) + 'ms';
    const d = drafts.get(t.id);

    const grip = el('div', 'trow__grip', '⋮⋮');
    grip.title = 'Перетащите, чтобы поменять порядок';
    const no = el('div', 'trow__no', String(i + 1).padStart(2, '0'));
    const flag = el('div', 'trow__flag');
    flag.append(flagImg(flagSrc(t.flag)));

    const names = el('div', 'trow__names');
    const inputs = {};
    for (const [l, lbl] of [['ru', 'RU'], ['kk', 'KZ'], ['en', 'EN']]) {
      const lab = el('label');
      const inp = el('input');
      inp.maxLength = 40;
      inp.value = d ? d[l] : t.name[l];
      inp.placeholder = t.name.ru;
      inp.dataset.l = l;
      inp.addEventListener('input', () => onEdit(row, t, inputs, color));
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); saveTeam(row, t, inputs, color); }
        if (e.key === 'Escape') { e.preventDefault(); undoTeam(row, t, inputs, color); }
      });
      inputs[l] = inp;
      lab.append(el('span', null, lbl), inp);
      names.append(lab);
    }

    const meta = el('div', 'trow__meta');
    const sw = el('label', 'trow__color');
    sw.title = 'Цвет полоски на экране';
    const color = el('input');
    color.type = 'color';
    color.value = (d ? d.color : t.color).toLowerCase();
    sw.style.setProperty('--c', color.value);
    color.addEventListener('input', () => {
      sw.style.setProperty('--c', color.value);
      row.style.setProperty('--c', color.value);
      onEdit(row, t, inputs, color);
    });
    sw.append(color);
    const cnt = el('div', 'trow__count secret-box');
    cnt.append(el('b', null, String(t.count)), el('span', null, plural(t.count, VOTES)));

    const acts = el('div', 'trow__acts');
    const up = el('button', 'ibtn', '↑');
    up.type = 'button'; up.title = 'Выше'; up.disabled = i === 0;
    up.addEventListener('click', () => moveTeam(t.id, -1));
    const dn = el('button', 'ibtn', '↓');
    dn.type = 'button'; dn.title = 'Ниже'; dn.disabled = i === S.teams.length - 1;
    dn.addEventListener('click', () => moveTeam(t.id, 1));
    const undo = el('button', 'ibtn ibtn--undo', '↺');
    undo.type = 'button'; undo.title = 'Отменить правки';
    undo.addEventListener('click', () => undoTeam(row, t, inputs, color));
    const save = el('button', 'ibtn ibtn--save', 'Сохранить');
    save.type = 'button';
    save.addEventListener('click', () => saveTeam(row, t, inputs, color));
    const del = el('button', 'ibtn ibtn--del', '✕');
    del.type = 'button';
    setDelState(del, t);
    del.addEventListener('click', () => deleteTeam(row, t));
    acts.append(undo, save, up, dn, del);
    meta.append(sw, cnt, acts);

    row.append(grip, no, flag, names, meta);
    if (d) row.classList.add('dirty');

    // перетаскивание за «ручку»
    grip.addEventListener('pointerdown', () => { if (!locked()) row.draggable = true; });
    row.addEventListener('dragstart', (e) => {
      dragId = t.id;
      row.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', t.id);
    });
    row.addEventListener('dragend', () => {
      row.draggable = false;
      row.classList.remove('dragging');
      dragId = null;
      for (const r of $$('.trow.over')) r.classList.remove('over');
    });
    row.addEventListener('dragover', (e) => {
      if (!dragId || dragId === t.id) return;
      e.preventDefault();
      row.classList.add('over');
    });
    row.addEventListener('dragleave', () => row.classList.remove('over'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('over');
      if (!dragId || dragId === t.id) return;
      const ids = S.teams.map((x) => x.id).filter((x) => x !== dragId);
      const to = ids.indexOf(t.id);
      const from = S.teams.findIndex((x) => x.id === dragId);
      ids.splice(from <= S.teams.findIndex((x) => x.id === t.id) ? to + 1 : to, 0, dragId);
      saveOrder(ids);
    });
    return row;
  }
  function readDraft(inputs, color) {
    return { ru: inputs.ru.value.trim(), kk: inputs.kk.value.trim(), en: inputs.en.value.trim(), color: color.value.toUpperCase() };
  }
  function onEdit(row, t, inputs, color) {
    const d = readDraft(inputs, color);
    const changed = d.ru !== t.name.ru || d.kk !== t.name.kk || d.en !== t.name.en || d.color !== t.color.toUpperCase();
    row.classList.toggle('dirty', changed);
    if (changed) drafts.set(t.id, d); else drafts.delete(t.id);
  }
  function undoTeam(row, t, inputs, color) {
    for (const l of ['ru', 'kk', 'en']) inputs[l].value = t.name[l];
    color.value = t.color.toLowerCase();
    color.parentElement.style.setProperty('--c', t.color);
    row.style.setProperty('--c', t.color);
    drafts.delete(t.id);
    row.classList.remove('dirty');
  }
  async function saveTeam(row, t, inputs, color) {
    const d = readDraft(inputs, color);
    if (!d.ru) { inputs.ru.focus(); return toast(ERR.bad_name, true); }
    const r = await api('teams', { action: 'update', id: t.id, name: { ru: d.ru, kk: d.kk, en: d.en }, color: d.color });
    if (!r.ok) return toast(errText(r), true);
    drafts.delete(t.id);
    toast(`Сохранено: ${d.ru}`);
    load();
  }
  function moveTeam(id, dir) {
    const ids = S.teams.map((x) => x.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    saveOrder(ids);
  }
  async function saveOrder(ids) {
    // сразу переставляем строки, чтобы не ждать сервер
    const list = $('#tList');
    for (const id of ids) {
      const row = list.querySelector(`[data-id="${CSS.escape(id)}"]`);
      if (row) { row.style.animation = 'none'; list.append(row); }
    }
    const r = await api('teams', { action: 'order', ids });
    if (!r.ok) toast(errText(r), true);
    teamsSig = '';
    load();
  }
  async function deleteTeam(row, t) {
    const ok = await ask({ title: `Удалить «${t.name.ru}»?`, text: 'Страна исчезнет с большого экрана и из списка на телефонах. Её можно будет добавить снова.', ok: 'Удалить', danger: true });
    if (!ok) return;
    const r = await api('teams', { action: 'delete', id: t.id });
    if (!r.ok) return toast(errText(r), true);
    drafts.delete(t.id);
    row.classList.add('gone');
    toast(`Удалена: ${t.name.ru}`);
    setTimeout(load, 300);
  }

  // каталог стран
  async function openCatalog() {
    if (locked()) return toast(ERR.results_active, true);
    const d = $('#dlgAdd');
    $('#catSearch').value = '';
    d.showModal();
    $('#catSearch').focus();
    if (!catalog) {
      $('#catalog').textContent = '';
      $('#catInfo').textContent = 'Загрузка…';
      // каталог стран — статичный файл сайта (названия на трёх языках подготовлены заранее)
      let list = null;
      try {
        const r = await fetch('assets/data/countries.json', { cache: 'force-cache' });
        list = await r.json();
      } catch (_) { list = null; }
      if (!Array.isArray(list)) { $('#catInfo').textContent = 'Не удалось загрузить список стран'; return; }
      catalog = list.slice().sort((a, b) => a.name.ru.localeCompare(b.name.ru, 'ru'));
      for (const c of catalog) c.q = norm([c.code, c.name.ru, c.name.kk, c.name.en].join(' '));
    }
    renderCatalog();
  }
  function renderCatalog() {
    if (!catalog) return;
    const q = norm($('#catSearch').value);
    const used = new Map(S.teams.map((t) => [t.flag, t]));
    const full = S.teams.length >= S.limits.maxTeams;
    const list = catalog.filter((c) => !q || c.q.includes(q));
    if (q) {
      // «США» — сначала сами США, а не «Виргинские о-ва (США)»: точное название, затем начало названия
      const rank = (c) => {
        const n = [c.name.ru, c.name.kk, c.name.en, c.code].map(norm);
        return n.includes(q) ? 0 : n.some((x) => x.startsWith(q)) ? 1 : 2;
      };
      list.sort((a, b) => rank(a) - rank(b));
    }
    const box = $('#catalog');
    box.textContent = '';
    for (const c of list.slice(0, 300)) {
      const b = el('button', 'cat');
      b.type = 'button';
      b.dataset.code = c.code;
      const has = used.has(c.code);
      b.disabled = has || full;
      const txt = el('span', null, c.name.ru);
      txt.append(el('small', null, has ? '✓ уже на экране' : c.name.en));
      b.append(flagImg(flagSrc(c.code)), txt);
      b.title = `${c.name.ru} · ${c.name.kk} · ${c.name.en}`;
      b.addEventListener('click', () => addTeam(c, b));
      box.append(b);
    }
    if (!list.length) box.append(el('div', 'empty', 'Ничего не найдено'));
    $('#catInfo').textContent = full
      ? `На экране уже ${S.teams.length} стран — это максимум. Удалите страну, чтобы добавить другую.`
      : `На экране ${S.teams.length} из ${S.limits.maxTeams}. Нажмите на страну, чтобы добавить её.`;
  }
  async function addTeam(c, btn) {
    btn.disabled = true;
    const r = await api('teams', { action: 'add', flag: c.code, name: c.name });
    if (!r.ok) { btn.disabled = false; return toast(errText(r), true); }
    btn.classList.add('added');
    toast(`Добавлена: ${c.name.ru}`);
    await load();
    renderCatalog();
    // показать новую строку внизу списка
    const row = $(`#tList [data-id="${CSS.escape(r.data.teams[r.data.teams.length - 1].id)}"]`);
    if (row && !$('#dlgAdd').open) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  $('#tAddOpen').addEventListener('click', openCatalog);
  $('#catSearch').addEventListener('input', renderCatalog);
  $('#catSearch').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const first = $('#catalog .cat:not(:disabled)');
    if (first) first.click();
  });

  /* ═════════ ГОЛОСА ═════════ */
  let vLimit = 200;
  let seenVotes = null;
  function fillGroupSelect(sel, withTeachers, withAll) {
    const prev = sel.value;
    sel.textContent = '';
    if (withAll) sel.append(new Option('Все классы', ''));
    for (const g of S.groups) sel.append(new Option(g, g));
    if (withTeachers) sel.append(new Option('Учителя', '@teacher'));
    if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
  }
  function fillTeamSelect(sel, withAll, exclude) {
    const prev = sel.value;
    sel.textContent = '';
    if (withAll) sel.append(new Option('Все страны', ''));
    for (const t of S.teams) {
      const o = new Option(t.name.ru, t.id);
      if (exclude && exclude.has(t.id)) { o.disabled = true; o.textContent += ' — уже голосовал'; }
      sel.append(o);
    }
    if ([...sel.options].some((o) => o.value === prev && !o.disabled)) sel.value = prev;
  }
  function renderVotes() {
    // форма
    fillGroupSelect($('#addGroup'), false, false);
    $('#addGroup').hidden = $('#addRole').value === 'teacher';
    fillTeamSelect($('#addTeam'), false);
    $('#addForm').querySelector('button').disabled = locked();
    // фильтры
    const rs = $('#vRound');
    const prevR = rs.value;
    rs.textContent = '';
    rs.append(new Option('Все раунды', ''));
    for (const r of S.rounds) rs.append(new Option(`Раунд ${r.no}`, String(r.no)));
    if ([...rs.options].some((o) => o.value === prevR)) rs.value = prevR;
    rs.hidden = S.rounds.length < 2;
    fillTeamSelect($('#vTeam'), true);
    guard($('#vRows'), drawVotes);
  }
  function drawVotes() {
    const q = norm($('#vSearch').value);
    const fr = Number($('#vRound').value) || 0;
    const ft = reveal ? $('#vTeam').value : '';
    const list = S.votes.filter((v) => (!fr || v.round === fr) && (!ft || v.teamId === ft)
      && (!q || norm(`${v.no} ${v.person.name} ${groupText(v.person)}`).includes(q)));
    $('#vCount').textContent = list.length === S.votes.length ? String(S.votes.length) : `${list.length} из ${S.votes.length}`;
    const body = $('#vRows');
    body.textContent = '';
    $('#vEmpty').hidden = list.length > 0;
    $('#vEmpty').textContent = S.votes.length ? 'Ничего не найдено' : 'Пока нет ни одного голоса';
    const lock = locked();
    for (const v of list.slice(0, vLimit)) {
      const tr = el('tr');
      if (seenVotes && !seenVotes.has(v.id)) tr.classList.add('fresh');
      const nameTd = el('td', 'name', v.person.name);
      if (v.via === 'admin') nameTd.append(el('span', 'tag', 'вручную'));
      const grTd = el('td', null, groupText(v.person));
      const sel = el('select');
      const used = S.settings.uniqueTeam ? new Set(v.person.votes.filter((x) => x.id !== v.id).map((x) => x.teamId)) : null;
      for (const t of S.teams) {
        const o = new Option(t.name.ru, t.id);
        if (used && used.has(t.id)) o.disabled = true;
        sel.append(o);
      }
      if (!S.teams.some((t) => t.id === v.teamId)) sel.append(new Option(v.teamId, v.teamId));
      sel.value = v.teamId;
      sel.disabled = lock;
      sel.addEventListener('change', async () => {
        const to = sel.value;
        const ok = await ask({ title: 'Изменить голос?', text: `${v.person.name}: «${teamName(v.teamId)}» → «${teamName(to)}»`, ok: 'Изменить' });
        if (!ok) { sel.value = v.teamId; return; }
        const r = await api('move', { id: v.id, teamId: to });
        if (!r.ok) { sel.value = v.teamId; return toast(errText(r, 'Не удалось изменить'), true); }
        toast('Голос изменён');
        load();
      });
      const tdSel = el('td', 'vote secret-box');
      tdSel.append(sel);
      const del = el('button', 'del', 'Удалить');
      del.type = 'button';
      del.disabled = lock;
      del.addEventListener('click', async () => {
        const ok = await ask({ title: `Удалить голос №${v.no}?`, text: `${v.person.name}, раунд ${v.round}. Этот человек сможет проголосовать в этом раунде заново.`, ok: 'Удалить', danger: true });
        if (!ok) return;
        const r = await api('remove', { id: v.id });
        if (!r.ok) return toast(errText(r, 'Не удалось удалить'), true);
        toast('Голос удалён');
        load();
      });
      const tdDel = el('td', 'act');
      tdDel.append(del);
      const rt = el('td');
      rt.append(el('span', 'rtag', String(v.round)));
      tr.append(el('td', 'no', String(v.no)), el('td', 'time', fmtTime(v.at)), rt, nameTd, grTd, tdSel, tdDel);
      body.append(tr);
    }
    $('#vMore').hidden = list.length <= vLimit;
    $('#vMore').textContent = `Показать ещё (${list.length - vLimit})`;
    seenVotes = new Set(S.votes.map((v) => v.id));
  }
  $('#vSearch').addEventListener('input', () => { vLimit = 200; drawVotes(); });
  $('#vRound').addEventListener('change', () => { vLimit = 200; drawVotes(); });
  $('#vTeam').addEventListener('change', () => { vLimit = 200; drawVotes(); });
  $('#vMore').addEventListener('click', () => { vLimit += 200; drawVotes(); });
  $('#addRole').addEventListener('change', () => { $('#addGroup').hidden = $('#addRole').value === 'teacher'; });
  $('#addForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const role = $('#addRole').value;
    const body = { name: $('#addName').value, role, group: role === 'teacher' ? '' : $('#addGroup').value, teamId: $('#addTeam').value };
    const r = await api('add', body);
    const box = $('#addErr');
    if (r.ok) {
      box.hidden = true;
      $('#addName').value = '';
      toast(`Голос добавлен: ${body.name.trim()}`);
      load();
    } else {
      box.textContent = errText(r, 'Ошибка');
      box.hidden = false;
    }
  });

  /* ═════════ УЧАСТНИКИ ═════════ */
  let pFilter = 'all';
  let pLimit = 200;
  function renderPeople() {
    const gs = $('#pGroup');
    fillGroupSelect(gs, true, true);
    const nDup = S.people.filter((p) => p.dup).length;
    $('#dupN').textContent = nDup ? String(nDup) : '';
    guard($('#pRows'), drawPeople);
  }
  function drawPeople() {
    const q = norm($('#pSearch').value);
    const g = $('#pGroup').value;
    const list = S.people.filter((p) => {
      if (pFilter === 'student' && p.role !== 'student') return false;
      if (pFilter === 'teacher' && p.role !== 'teacher') return false;
      if (pFilter === 'dup' && !p.dup) return false;
      if (g === '@teacher' && p.role !== 'teacher') return false;
      if (g && g !== '@teacher' && p.group !== g) return false;
      return !q || norm(p.name + ' ' + groupText(p)).includes(q);
    }).sort((a, b) => (pFilter === 'dup' ? a.name.localeCompare(b.name, 'ru') : b.at - a.at));
    $('#pCount').textContent = list.length === S.people.length ? String(S.people.length) : `${list.length} из ${S.people.length}`;
    $('#dupNote').hidden = pFilter !== 'dup';
    const body = $('#pRows');
    body.textContent = '';
    $('#pEmpty').hidden = list.length > 0;
    $('#pEmpty').textContent = S.people.length ? (pFilter === 'dup' ? 'Похожих имён не найдено 👍' : 'Ничего не найдено') : 'Пока никого нет';
    const lock = locked();
    const R = roundsCount();
    for (const p of list.slice(0, pLimit)) {
      const tr = el('tr');
      if (p.dup) tr.classList.add('dupe');
      const nameTd = el('td', 'name', p.name);
      if (p.dup) {
        for (const d of p.dup) {
          const o = S.byId.get(d.id);
          if (!o) continue;
          const tg = el('span', 'tag tag--dup' + (d.kind === 'same' ? ' tag--same' : ''), d.kind === 'same' ? `то же имя: ${groupText(o)}` : `похоже: ${o.name}`);
          tg.title = `${o.name} · ${groupText(o)} · ${o.votes.length} ${plural(o.votes.length, VOTES)}`;
          nameTd.append(tg);
        }
      }
      const mvs = el('div', 'mvs');
      for (const v of p.votes.slice().sort((a, b) => a.round - b.round)) {
        const c = el('span', 'mv');
        c.title = `Раунд ${v.round} · голос №${v.no} · ${fmtTime(v.at)}`;
        c.append(el('i', null, String(v.round)), flagImg(flagSrc(team(v.teamId).flag)), teamName(v.teamId));
        mvs.append(c);
      }
      const vTd = el('td', 'secret-box');
      vTd.append(mvs);
      const rounds = new Set(p.votes.map((v) => v.round));
      const free = [];
      for (let r = 1; r <= R; r++) if (!rounds.has(r)) free.push(r);
      const add = el('button', 'sbtn sbtn--gold', '+ голос');
      add.type = 'button';
      add.disabled = lock || !free.length;
      add.title = free.length ? 'Добавить голос в раунде, где его нет' : 'Голос уже есть в каждом раунде';
      add.addEventListener('click', () => openVote(p));
      const edit = el('button', 'sbtn', 'Изменить');
      edit.type = 'button';
      edit.disabled = lock;
      edit.addEventListener('click', () => openPerson(p));
      const del = el('button', 'del', 'Удалить');
      del.type = 'button';
      del.disabled = lock;
      del.addEventListener('click', () => deletePerson(p));
      const act = el('td', 'act');
      act.append(add, edit, del);
      tr.append(nameTd, el('td', null, groupText(p)), vTd, el('td', 'time', fmtTime(p.at)), act);
      body.append(tr);
    }
    $('#pMore').hidden = list.length <= pLimit;
    $('#pMore').textContent = `Показать ещё (${list.length - pLimit})`;
  }
  $('#pFilter').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    pFilter = b.dataset.v;
    for (const x of $('#pFilter').children) x.classList.toggle('on', x === b);
    pLimit = 200;
    drawPeople();
  });
  $('#pGroup').addEventListener('change', () => { pLimit = 200; drawPeople(); });
  $('#pSearch').addEventListener('input', () => { pLimit = 200; drawPeople(); });
  $('#pMore').addEventListener('click', () => { pLimit += 200; drawPeople(); });

  let editing = null;
  function openPerson(p) {
    editing = p;
    $('#peName').value = p.name;
    $('#peRole').value = p.role;
    const gs = $('#peGroup');
    gs.textContent = '';
    for (const g of S.groups) gs.append(new Option(g, g));
    if (p.group && !S.groups.includes(p.group)) gs.append(new Option(p.group, p.group));
    gs.value = p.group || S.groups[0] || '';
    $('#peGroupWrap').hidden = p.role === 'teacher';
    $('#peErr').hidden = true;
    $('#dlgPerson').showModal();
    $('#peName').focus();
  }
  $('#peRole').addEventListener('change', () => { $('#peGroupWrap').hidden = $('#peRole').value === 'teacher'; });
  $('#personForm').addEventListener('submit', async (e) => {
    if (!e.submitter || e.submitter.value !== 'save') return;
    e.preventDefault();
    const role = $('#peRole').value;
    const r = await api('person', { action: 'update', id: editing.id, name: $('#peName').value, role, group: role === 'teacher' ? '' : $('#peGroup').value });
    if (!r.ok) {
      $('#peErr').textContent = r.data.error === 'name_taken' ? 'Участник с таким именем, ролью и классом уже есть' : errText(r);
      $('#peErr').hidden = false;
      return;
    }
    $('#dlgPerson').close();
    toast('Сохранено');
    load();
  });
  async function deletePerson(p) {
    const n = p.votes.length;
    const ok = await ask({
      title: `Удалить «${p.name}»?`,
      text: n ? `Вместе с участником удалятся ${n} ${plural(n, VOTES)}. Этот человек сможет проголосовать заново.` : 'У участника нет голосов.',
      ok: 'Удалить', danger: true,
    });
    if (!ok) return;
    const r = await api('person', { action: 'delete', id: p.id });
    if (!r.ok) return toast(errText(r), true);
    toast(`Удалён: ${p.name}`);
    load();
  }

  let voting = null;
  function openVote(p) {
    voting = p;
    const rounds = new Set(p.votes.map((v) => v.round));
    const rs = $('#pvRound');
    rs.textContent = '';
    for (let r = roundsCount(); r >= 1; r--) if (!rounds.has(r)) rs.append(new Option(`Раунд ${r}${r === roundsCount() ? ' (текущий)' : ''}`, String(r)));
    if (!rs.options.length) return toast('Голос уже есть в каждом раунде', true);
    const used = S.settings.uniqueTeam ? new Set(p.votes.map((v) => v.teamId)) : null;
    fillTeamSelect($('#pvTeam'), false, used);
    const firstFree = [...$('#pvTeam').options].find((o) => !o.disabled);
    if (!firstFree) return toast('Этот человек уже голосовал за все страны', true);
    if ($('#pvTeam').selectedOptions[0] && $('#pvTeam').selectedOptions[0].disabled) $('#pvTeam').value = firstFree.value;
    $('#pvWho').textContent = `${p.name} · ${groupText(p)} · уже ${p.votes.length} ${plural(p.votes.length, VOTES)}`;
    $('#pvErr').hidden = true;
    $('#dlgVote').showModal();
  }
  $('#voteForm').addEventListener('submit', async (e) => {
    if (!e.submitter || e.submitter.value !== 'save') return;
    e.preventDefault();
    const r = await api('add', { personId: voting.id, teamId: $('#pvTeam').value, round: Number($('#pvRound').value) });
    if (!r.ok) { $('#pvErr').textContent = errText(r); $('#pvErr').hidden = false; return; }
    $('#dlgVote').close();
    toast(`Голос добавлен: ${voting.name}`);
    load();
  });

  /* ═════════ EXCEL ═════════
     Файл .xlsx и CSV собираются здесь, в браузере, из данных действия «export».
     Живые данные — в самой Google Таблице (она закрыта, открыть её может только организатор). */
  const XL_CSV = [
    ['people', 'Участники', 0],
    ['votes', 'Голоса', 1],
    ['results', 'Итоги', 2],
    ['classes', 'Классы', 3],
  ];
  function renderExcel() {
    const a = $('#xlSheet');
    if (S.sheetUrl) { a.href = S.sheetUrl; a.hidden = false; } else a.hidden = true;
    const box = $('#xlCsv');
    if (box.children.length) return;
    for (const [k, title, idx] of XL_CSV) {
      const btn = el('button', 'btn-ghost', title + ' · CSV');
      btn.type = 'button';
      btn.dataset.k = k;
      btn.addEventListener('click', () => exportFile('csv', idx, k, btn));
      box.append(btn);
    }
  }
  let exporting = false;
  async function exportFile(kind, idx, key, btn) {
    if (exporting) return;
    exporting = true;
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Готовим файл…';
    try {
      const r = await api('export', {}, { retry: 1, timeout: 60000 });
      if (!r.ok) { toast(errText(r, 'Не удалось получить данные'), true); return; }
      const sheets = MCVExport.sheets(r.data);
      const stamp = MCVExport.stamp(r.data.tz);
      if (kind === 'xlsx') MCVExport.download(MCVExport.xlsx(sheets, r.data.tz), `golosovanie_${stamp}.xlsx`);
      else MCVExport.download(MCVExport.csv(sheets[idx], r.data.tz), `${key}_${stamp}.csv`);
      toast('Файл сохранён');
    } finally {
      exporting = false;
      btn.disabled = false;
      btn.textContent = label;
    }
  }
  $('#xlDownload').addEventListener('click', (e) => exportFile('xlsx', 0, 'all', e.currentTarget));
  $('#xlDownload2').addEventListener('click', (e) => exportFile('xlsx', 0, 'all', e.currentTarget));

  /* ═════════ ЖУРНАЛ ═════════ */
  let lFilter = 'all';
  let seenLog = null;
  // события листа AuditLog
  const LOG_ICON = {
    'vote:add': '★', 'vote:remove': '✕', 'vote:move': '⇄', 'person:update': '✎', 'person:delete': '✕', reset: '⟲',
    login: '→', 'login-failed': '!', 'logout-all': '⎋', settings: '⚙', export: '⇩', 'timer-closed': '⏱',
    'round:next': '↻', 'round:prev': '↺', 'team:add': '⚑', 'team:update': '⚑', 'team:delete': '⚑', 'team:order': '⇅',
  };
  const LOG_KIND = { 'vote:add': 'vote', 'vote:remove': 'vote', 'vote:move': 'vote', 'person:update': 'vote', 'person:delete': 'vote' };
  const LOG_BAD = new Set(['vote:remove', 'person:delete', 'reset', 'login-failed', 'logout-all']);
  function renderLog() {
    const box = $('#log');
    box.textContent = '';
    const list = S.log.filter((e) => lFilter === 'all' || (LOG_KIND[e.type] || 'admin') === lFilter);
    for (const e of list) {
      const k = `${e.at}|${e.type}`;
      const li = el('li', 'lg--' + (LOG_BAD.has(e.type) ? 'bad' : LOG_KIND[e.type] ? 'vote' : 'admin'));
      if (seenLog && !seenLog.has(k)) li.classList.add('fresh');
      const span = el('span', e.type === 'vote:move' || e.type === 'vote:add' || e.type === 'vote:remove' ? 'secret-box' : null, e.text || e.type);
      li.append(el('time', null, fmtTime(e.at)), el('i', null, LOG_ICON[e.type] || (e.type.indexOf('results') === 0 ? '🏆' : '•')), span);
      box.append(li);
    }
    if (!list.length) box.append(el('li', 'empty', 'Пока пусто'));
    seenLog = new Set(S.log.map((e) => `${e.at}|${e.type}`));
  }
  $('#lFilter').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    lFilter = b.dataset.v;
    for (const x of $('#lFilter').children) x.classList.toggle('on', x === b);
    renderLog();
  });

  /* ═════════ НАСТРОЙКИ ═════════ */
  let classDraft = null; // { grades:Set, letters:string } — пока не сохранено
  function renderSettings() {
    const st = S.settings;
    $('#uniqueTeam').classList.toggle('on', !!st.uniqueTeam);
    $('#uniqueTeam').setAttribute('aria-checked', String(!!st.uniqueTeam));
    if (document.activeElement !== $('#maxPerTeam')) $('#maxPerTeam').value = String(st.maxPerTeam || 0);
    $('#screenLogin').classList.toggle('on', !!st.screenLogin);
    $('#screenLogin').setAttribute('aria-checked', String(!!st.screenLogin));
    for (const b of $('#screenNames').children) b.classList.toggle('on', b.dataset.v === st.screenNames);
    $('#snHint').textContent = SN_HINT[st.screenNames] || '';
    if (!classDraft) classDraft = { grades: new Set(st.classes.grades), letters: st.classes.letters.join(' ') };
    const gbox = $('#cGrades');
    gbox.textContent = '';
    for (let g = 1; g <= 12; g++) {
      const b = el('button', 'chip' + (classDraft.grades.has(g) ? ' on' : ''), String(g));
      b.type = 'button';
      b.addEventListener('click', () => {
        if (classDraft.grades.has(g)) classDraft.grades.delete(g); else classDraft.grades.add(g);
        renderSettings();
      });
      gbox.append(b);
    }
    if (document.activeElement !== $('#cLetters')) $('#cLetters').value = classDraft.letters;
    renderClassPreview();
  }
  function draftLetters() {
    return [...new Set($('#cLetters').value.split(/[\s,;]+/).map((l) => l.trim().toLocaleUpperCase('ru')).filter(Boolean))];
  }
  function renderClassPreview() {
    const grades = [...classDraft.grades].sort((a, b) => a - b);
    const letters = draftLetters();
    const bad = letters.filter((l) => !/^\p{L}$/u.test(l));
    const box = $('#cPrev');
    box.textContent = '';
    const groups = grades.flatMap((g) => (letters.length ? letters.filter((l) => !bad.includes(l)).map((l) => g + l) : [String(g)]));
    if (!grades.length) box.append(el('em', null, 'Выберите хотя бы одну параллель'));
    else {
      box.append(el('em', null, `Ученики увидят ${groups.length} ${plural(groups.length, ['класс', 'класса', 'классов'])}:`));
      for (const g of groups.slice(0, 80)) box.append(el('span', null, g));
    }
    $('#cErr').hidden = !bad.length;
    $('#cErr').textContent = bad.length ? `Буква класса — один символ: ${bad.join(', ')}` : '';
    const cur = S.settings.classes;
    const same = grades.join(',') === cur.grades.join(',') && letters.join(',') === cur.letters.join(',');
    $('#cSave').disabled = same || !grades.length || bad.length > 0;
  }
  $('#cLetters').addEventListener('input', () => { classDraft.letters = $('#cLetters').value; renderClassPreview(); });
  $('#cSave').addEventListener('click', async () => {
    const grades = [...classDraft.grades].sort((a, b) => a - b);
    const letters = draftLetters();
    const groups = new Set(grades.flatMap((g) => (letters.length ? letters.map((l) => g + l) : [String(g)])));
    const gone = [...new Set(S.people.filter((p) => p.role === 'student' && !groups.has(p.group)).map((p) => p.group))];
    if (gone.length && !(await ask({
      title: 'Сохранить классы?',
      text: `У некоторых участников классы, которых не будет в новом списке: ${gone.join(', ')}. Их голоса останутся, но выбрать эти классы на телефоне будет нельзя.`,
      ok: 'Сохранить',
    }))) return;
    const ok = await setSettings({ classes: { grades, letters } }, 'Классы сохранены');
    if (ok) classDraft = null;
  });
  $('#uniqueTeam').addEventListener('click', async () => {
    const next = !S.settings.uniqueTeam;
    if (!next && !(await ask({ title: 'Разрешить повторный голос за ту же страну?', text: 'Тогда в каждом новом раунде человек сможет снова выбрать ту же страну.', ok: 'Разрешить' }))) return;
    setSettings({ uniqueTeam: next }, next ? 'За одну страну — один раз' : 'Повторный голос за страну разрешён');
  });
  $('#screenLogin').addEventListener('click', () => {
    const next = !S.settings.screenLogin;
    setSettings({ screenLogin: next }, next ? 'Экран — только после входа организатора' : 'Экран открывается без пароля');
  });
  $('#maxSave').addEventListener('click', () => {
    const n = Number($('#maxPerTeam').value);
    if (!Number.isInteger(n) || n < 0) return toast('Введите целое число, 0 — без ограничения', true);
    setSettings({ maxPerTeam: n }, n ? `Лимит: ${n} на страну` : 'Лимит снят');
  });
  $('#maxPerTeam').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#maxSave').click(); });

  // как подписывать голоса на большом экране (полные имена учеников — только по отдельному решению)
  const SN_HINT = {
    first_class: 'Сейчас на экране: «Айдана · 7А»',
    first: 'Сейчас на экране: «Айдана»',
    initial: 'Сейчас на экране: «Айдана К. · 7А»',
    full: 'Сейчас на экране: «Айдана Касымова · 7А» — полные имена видит весь зал',
    none: 'Сейчас на экране: только «Ученик» / «Учитель», без имён',
  };
  $('#screenNames').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b || b.dataset.v === S.settings.screenNames) return;
    if (b.dataset.v === 'full' && !(await ask({
      title: 'Показывать полные имена?',
      text: 'Имя и фамилия каждого проголосовавшего ученика появятся на большом экране — их увидит весь зал' +
        (S.settings.screenLogin ? '.' : ', а также любой, кто откроет экран по ссылке (экран сейчас открывается без пароля).') +
        ' Включайте, только если на это есть согласие.',
      ok: 'Показывать полностью',
    }))) return;
    setSettings({ screenNames: b.dataset.v }, 'Сохранено');
  });

  $('#refresh').addEventListener('click', async () => {
    const r = await api('refresh', {});
    if (!r.ok) return toast(errText(r), true);
    toast('Данные перечитаны из Google Таблицы');
    load(true);
  });
  $('#logoutAll').addEventListener('click', async () => {
    const ok = await ask({
      title: 'Выйти на всех устройствах?',
      text: 'Все открытые панели и большие экраны (и этот тоже) попросят войти заново. Пригодится, если пароль мог увидеть кто-то посторонний — тогда смените и сам пароль (см. README).',
      ok: 'Выйти везде', danger: true,
    });
    if (!ok) return;
    const r = await api('logout_all', {});
    if (!r.ok) return toast(errText(r), true);
    MCV.admin.clear();
    MCV.admin.toLogin();
  });
  $('#reset').addEventListener('click', async () => {
    const v = await ask({
      title: 'Сбросить все голоса?',
      text: 'Все голоса и участники будут перенесены в архивные листы Google Таблицы («Архив …»), раунд снова станет первым. Страны и настройки сохранятся. Чтобы подтвердить, напишите СБРОС.',
      ok: 'Сбросить', danger: true, input: 'СБРОС',
    });
    if (v === false) return;
    if (v.toUpperCase() !== 'СБРОС') return toast('Сброс отменён: слово не совпало', true);
    const r = await api('reset', { confirm: 'СБРОС' }, { timeout: 60000 });
    toast(r.ok ? 'Голоса сброшены, можно начинать заново' : errText(r, 'Не удалось сбросить'), !r.ok);
    load();
  });

  /* ───────── шапка ───────── */
  $('#eye').addEventListener('click', () => {
    reveal = !reveal;
    if (!reveal) $('#vTeam').value = '';
    render();
  });
  $('#logout').addEventListener('click', () => {
    MCV.admin.clear(); // вход хранится только в этой вкладке
    MCV.admin.toLogin();
  });
  // большой экран открываем из панели: вход переходит в новое окно вместе с вкладкой
  $('#openScreen').addEventListener('click', () => {
    const w = window.open('screen.html', 'mcv_screen');
    if (!w) location.href = 'screen.html';
  });

  // живые обновления: короткий опрос сервера (каждые 4 с, в фоновой вкладке — реже)
  function setConn(ok) {
    $('#conn').classList.toggle('off', !ok);
    $('#conn span').textContent = ok ? 'на связи' : 'нет связи…';
  }
  let pollT = null;
  async function poll() {
    clearTimeout(pollT);
    try { await load(); } catch (_) { /* переход на страницу входа */ }
    pollT = setTimeout(poll, document.hidden ? 20000 : 4000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

  let start = location.hash.slice(1);
  if (!TABS.includes(start)) { try { start = sessionStorage.getItem('adminTab') || 'control'; } catch (_) { start = 'control'; } }
  showTab(start, false);
  if (!MCV.admin.token()) { MCV.admin.toLogin(); return; }
  load(true).then(poll).catch(() => {});
})();
