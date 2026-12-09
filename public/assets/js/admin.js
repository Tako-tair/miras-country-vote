/* Панель организатора */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const ERR = {
    name_invalid: 'Имя: только буквы, пробел и дефис',
    name_full: 'Нужны имя и фамилия',
    name_bad: 'Недопустимое имя',
    name_taken: 'Человек с таким именем в этом классе / предмете уже проголосовал',
    team_full: 'За эту страну больше нельзя голосовать',
    bad_request: 'Проверьте поля',
    rate: 'Слишком много запросов',
    auth: 'Сессия истекла — войдите снова',
    no_votes: 'Пока нет ни одного голоса',
    results_active: 'Сначала вернитесь к голосованию',
    not_started: 'Церемония ещё не начата',
  };

  let S = null;
  let seen = new Set();
  let first = true;
  let reveal = false; // показывать ли голоса по странам (по умолчанию скрыты — вдруг экран ноутбука виден залу)

  async function api(path, body) {
    const opt = { method: body ? 'POST' : 'GET', cache: 'no-store', headers: {} };
    if (body) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    const r = await fetch(path, opt);
    if (r.status === 401) { location.href = '/login?next=/admin'; throw new Error('auth'); }
    let j = {};
    try { j = await r.json(); } catch (_) { /* */ }
    return { ok: r.ok, status: r.status, data: j };
  }

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, 2600);
  }

  const team = (id) => S.teams.find((x) => x.id === id) || { id, name: { ru: id }, flag: id, color: '#F5CF72' };
  const teamName = (id) => team(id).name.ru;
  function groupText(p) {
    if (p.role === 'teacher') {
      const s = S.config.subjects.find((x) => x.id === p.group);
      return 'Учитель · ' + (s ? s.name.ru : p.group);
    }
    return 'Ученик · ' + p.group;
  }
  function flagImg(id) {
    const img = new Image();
    img.src = `/assets/flags/${encodeURIComponent(team(id).flag)}.svg`;
    img.alt = '';
    return img;
  }

  async function load() {
    const r = await api('/api/admin/state');
    if (!r.ok) return;
    S = r.data;
    render();
  }

  function render() {
    $('#label').textContent = S.config.label || '';
    const st = S.settings;
    const results = st.stage === 'results';

    // цифры
    $('#stTotal').textContent = String(S.totals.total);
    $('#stStudents').textContent = String(S.totals.students);
    $('#stTeachers').textContent = String(S.totals.teachers);
    $('#stStage').textContent = results ? 'Итоги' : st.open ? 'Голосуют' : 'Пауза';
    $('.stat--stage').dataset.state = results ? 'results' : st.open ? 'open' : 'closed';

    // приём голосов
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
    $('#joinBase').textContent = S.joinBase + '/j/…';
    const local = /\/\/(localhost|127\.|\[::1\])/.test(S.joinBase);
    $('#joinWarn').hidden = !local;
    $('#joinWarn').textContent = 'Телефоны не смогут открыть localhost. Подключите ноутбук к той же Wi-Fi сети, что и телефоны, или задайте PUBLIC_URL (см. README).';

    renderCeremony();
    renderBars();

    // форма добавления
    const teamSel = $('#addTeam');
    if (!teamSel.options.length) {
      for (const t of S.teams) teamSel.append(new Option(t.name.ru, t.id));
      fillGroups();
    }
    renderRows();
    renderLog();
  }

  /* ── церемония ── */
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
        chip.append(flagImg(e.id), el('b', null, teamName(e.id)), el('em', null, `${e.count} гол.`));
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

  async function results(action, confirmText) {
    if (confirmText && !confirm(confirmText)) return;
    const r = await api('/api/admin/results', { action });
    if (!r.ok) return toast(ERR[r.data.error] || 'Не получилось');
    load();
  }

  /* ── голоса по странам ── */
  function renderBars() {
    document.body.classList.toggle('secret', !reveal);
    $('#eye').textContent = reveal ? 'Скрыть голоса' : 'Показать голоса';
    const max = Math.max(1, ...S.teams.map((t) => t.count));
    const bars = $('#bars');
    bars.textContent = '';
    S.teams.slice().sort((a, b) => b.count - a.count).forEach((t) => {
      const row = el('div', 'bar');
      const track = el('div', 'bar__track');
      const fill = el('div', 'bar__fill');
      fill.style.width = (t.count / max) * 100 + '%';
      fill.style.setProperty('--c', t.color);
      track.append(fill);
      row.append(flagImg(t.id), el('div', 'bar__name', t.name.ru), track, el('div', 'bar__num', String(t.count)));
      bars.append(row);
    });
  }

  function fillGroups() {
    const sel = $('#addGroup');
    const prev = sel.value;
    sel.textContent = '';
    if ($('#addRole').value === 'teacher') {
      for (const s of S.config.subjects) sel.append(new Option(s.name.ru, s.id));
    } else {
      for (const g of S.config.grades) {
        if (S.config.letters.length) for (const l of S.config.letters) sel.append(new Option(`${g}${l}`, `${g}${l}`));
        else sel.append(new Option(String(g), String(g)));
      }
    }
    if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
  }

  /* ── список голосов ── */
  function renderRows() {
    const q = $('#search').value.trim().toLowerCase();
    const list = S.participants
      .slice()
      .sort((a, b) => b.at - a.at)
      .filter((p) => !q || `${p.no} ${p.name} ${groupText(p)}`.toLowerCase().includes(q));
    $('#count').textContent = q ? `${list.length} из ${S.participants.length}` : String(S.participants.length);
    const body = $('#rows');
    body.textContent = '';
    $('#empty').hidden = S.participants.length > 0;
    for (const p of list.slice(0, 500)) {
      const tr = el('tr');
      if (!first && !seen.has(p.id)) tr.classList.add('fresh');
      const time = new Date(p.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const nameTd = el('td', 'name', p.name);
      if (p.via === 'admin') nameTd.append(el('span', 'tag', 'вручную'));
      const sel = el('select');
      for (const t of S.teams) sel.append(new Option(t.name.ru, t.id));
      sel.value = p.teamId;
      sel.addEventListener('change', async () => {
        if (!confirm(`Изменить голос «${p.name}» на «${teamName(sel.value)}»?`)) { sel.value = p.teamId; return; }
        const r = await api('/api/admin/move', { id: p.id, teamId: sel.value });
        toast(r.ok ? 'Голос изменён' : 'Не удалось изменить');
      });
      const del = el('button', 'del', 'Удалить');
      del.type = 'button';
      del.addEventListener('click', async () => {
        if (!confirm(`Удалить голос «${p.name}»? Этот человек сможет проголосовать заново.`)) return;
        const r = await api('/api/admin/remove', { id: p.id });
        toast(r.ok ? 'Голос удалён' : 'Не удалось удалить');
      });
      const tdSel = el('td', 'vote secret-box'); tdSel.append(sel);
      const tdDel = el('td'); tdDel.append(del);
      tr.append(el('td', 'no', String(p.no)), el('td', 'time', time), nameTd, el('td', null, groupText(p)), tdSel, tdDel);
      body.append(tr);
    }
    seen = new Set(S.participants.map((p) => p.id));
    first = false;
  }

  /* ── журнал ── */
  const ACTIONS = {
    'results:start': 'Начата церемония результатов',
    'results:next': 'Открыто следующее место',
    'results:prev': 'Шаг церемонии назад',
    'results:all': 'Показаны все места',
    'results:auto': 'Авто-режим церемонии переключён',
    'results:auto-step': 'Авто: открыто следующее место',
    'results:stop': 'Возврат к голосованию',
    backup: 'Резервная копия базы',
    'timer-closed': 'Таймер: время вышло, приём голосов закрыт',
    export: 'Выгрузка CSV',
  };
  function logText(e) {
    const i = e.info || {};
    switch (e.type) {
      case 'vote': return `Голос №${i.no || '?'}: ${i.name || ''}${i.via === 'admin' ? ' (вручную)' : ''}`;
      case 'remove': return `Удалён голос: ${i.name || ''}`;
      case 'move': return `Изменён голос: ${i.name || ''}`;
      case 'reset': return 'Сброс: голоса перенесены в архив';
      case 'restore': return `Сервер перезапустился — восстановлено голосов: ${i.n || 0}`;
      case 'login': return 'Вход в панель';
      case 'login-failed': return 'Неверный пароль';
      case 'admin':
        if (i.action === 'settings') {
          const parts = [];
          if ('open' in i) parts.push(i.open ? 'приём голосов открыт' : 'приём голосов закрыт');
          if ('lang' in i) parts.push(`язык экрана: ${i.lang}`);
          if ('deadline' in i) parts.push(i.deadline ? `таймер до ${new Date(i.deadline).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : 'таймер отменён');
          return 'Настройки: ' + parts.join(', ');
        }
        return (ACTIONS[i.action] || i.action) + (i.action && i.action.startsWith('results:') && i.action !== 'results:stop' ? ` (${i.reveal})` : '');
      default: return e.type;
    }
  }
  function renderLog() {
    const box = $('#log');
    box.textContent = '';
    for (const e of S.log) {
      const li = el('li', 'log__' + e.type);
      li.append(el('time', null, new Date(e.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })), el('span', null, logText(e)));
      box.append(li);
    }
  }

  // таймер закрытия голосования
  let clock = 0;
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

  async function setSettings(patch) {
    const r = await api('/api/admin/settings', patch);
    if (!r.ok) return toast(ERR[r.data.error] || 'Не получилось');
    load();
  }

  /* ── события ── */
  $('#open').addEventListener('click', () => {
    const next = !S.settings.open;
    if (!next && !confirm('Закрыть приём голосов? Новые голоса не будут приниматься, пока вы снова его не откроете.')) return;
    setSettings({ open: next });
  });
  $('#lang').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setSettings({ lang: b.dataset.v }); });
  $('#timer').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const v = Number(b.dataset.v);
    if (v === 0) return setSettings({ timer: 0 });
    const min = v / 60;
    if (!S.settings.open && !confirm(`Открыть приём голосов и автоматически закрыть его через ${min} мин?`)) return;
    setSettings({ timer: v });
  });
  $('#eye').addEventListener('click', () => { reveal = !reveal; renderBars(); });
  $('#cerStart').addEventListener('click', () => results('start', 'Начать объявление результатов?\n\nПриём голосов закроется, большой экран переключится на табло итогов.'));
  $('#cerNextBtn').addEventListener('click', () => results('next'));
  $('#cerPrev').addEventListener('click', () => results('prev'));
  $('#cerAll').addEventListener('click', () => results('all', 'Сразу показать все места, включая победителя?'));
  $('#cerAuto').addEventListener('click', () => results('auto'));
  $('#cerRestart').addEventListener('click', () => results('start', 'Начать церемонию заново? Итоги будут пересчитаны по текущим голосам, все места снова скроются.'));
  $('#cerStop').addEventListener('click', () => results('stop', 'Вернуться к голосованию? Табло итогов исчезнет с большого экрана. Приём голосов останется закрытым — откройте его переключателем, если нужно.'));
  $('#addRole').addEventListener('change', fillGroups);
  $('#search').addEventListener('input', renderRows);
  $('#addForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = { name: $('#addName').value, role: $('#addRole').value, group: $('#addGroup').value, teamId: $('#addTeam').value };
    const r = await api('/api/admin/add', body);
    const box = $('#addErr');
    if (r.ok) {
      box.hidden = true;
      $('#addName').value = '';
      toast(`Голос добавлен: ${r.data.participant.name}`);
    } else {
      box.textContent = ERR[r.data.error] || 'Ошибка';
      box.hidden = false;
    }
  });
  $('#backup').addEventListener('click', async () => {
    const r = await api('/api/admin/backup', {});
    toast(r.ok ? 'Резервная копия сохранена в папке data/backups' : 'Не удалось');
  });
  $('#reset').addEventListener('click', async () => {
    const v = prompt('Будут удалены ВСЕ голоса (копия останется в архиве базы). Чтобы подтвердить, напишите СБРОС');
    if (v === null) return;
    if (v.trim().toUpperCase() !== 'СБРОС') return toast('Сброс отменён');
    const r = await api('/api/admin/reset', { confirm: 'СБРОС' });
    toast(r.ok ? 'Голоса сброшены, можно начинать заново' : 'Не удалось сбросить');
  });
  $('#logout').addEventListener('click', async () => {
    await api('/api/logout', {}).catch(() => {});
    location.href = '/login?next=/admin';
  });

  // живые обновления: сервер присылает сигнал «изменилось», и страница перечитывает данные
  let reloadT;
  function soon() { clearTimeout(reloadT); reloadT = setTimeout(() => load().catch(() => {}), 150); }
  function setConn(ok) {
    $('#conn').classList.toggle('off', !ok);
    $('#conn span').textContent = ok ? 'на связи' : 'нет связи…';
  }
  function connect() {
    const es = new EventSource('/api/stream?for=admin');
    es.addEventListener('changed', () => { setConn(true); soon(); });
    es.onerror = () => {
      setConn(false);
      if (es.readyState === 2) setTimeout(() => { load().catch(() => {}); connect(); }, 4000);
    };
  }

  // хранитель (keeper.js) вернул голоса после перезапуска сервера
  window.addEventListener('mt:restored', (e) => {
    toast(`Сервер перезапускался. Голоса восстановлены: ${e.detail.n}`);
    soon();
  });

  load().then(connect).catch(() => {});
})();
