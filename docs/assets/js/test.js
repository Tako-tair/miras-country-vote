/* Проверка связи GitHub Pages → Apps Script (страница test.html). Ничего в таблице не меняет. */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const C = window.MCV_CONFIG || {};
  $('#url').value = C.apiUrl || '';
  $('#envOrigin').textContent = location.origin + location.pathname;
  $('#envUa').textContent = navigator.userAgent;

  const ICON = { ok: '✓', bad: '✕', warn: '!', info: 'i', run: '…' };
  let report = [];

  function add(status, title, detail) {
    const li = document.createElement('li');
    li.className = status;
    const ic = document.createElement('span');
    ic.className = 'ic';
    ic.textContent = ICON[status];
    const t = document.createElement('span');
    t.className = 't';
    t.textContent = title;
    const d = document.createElement('span');
    d.className = 'd';
    d.textContent = detail || '';
    li.append(ic, t, d);
    $('#steps').append(li);
    report.push(`[${status.toUpperCase()}] ${title}${detail ? ' — ' + detail : ''}`);
    return li;
  }

  async function timed(fn) {
    const t0 = performance.now();
    const v = await fn();
    return [v, Math.round(performance.now() - t0)];
  }
  async function fetchJson(url, init) {
    const r = await fetch(url, Object.assign({ credentials: 'omit', cache: 'no-store', redirect: 'follow', referrerPolicy: 'no-referrer', mode: 'cors' }, init));
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) { json = null; }
    return { r, text, json };
  }
  const post = (url, body, type) => fetchJson(url, { method: 'POST', headers: { 'Content-Type': type || 'text/plain;charset=utf-8' }, body });
  const hostOf = (u) => { try { return new URL(u).host; } catch (_) { return '?'; } };
  const via = (r) => (r.redirected ? `переадресация → ${hostOf(r.url)}` : `без переадресации (${hostOf(r.url)})`);
  const why = (e) => `${(e && e.name) || 'Error'}: ${(e && e.message) || e}`;
  const CORS_HELP = 'Браузер не смог прочитать ответ. Частые причины: доступ к развертыванию не «Все» (Anyone); ' +
    'адрес заканчивается на /dev вместо /exec; после изменения кода не создана новая версия развертывания; ' +
    'школьный фильтр или блокировщик рекламы закрывает script.google.com.';

  async function run(url) {
    report = [`Проверка связи · ${new Date().toISOString()}`, `Сайт: ${location.origin}${location.pathname}`, `Браузер: ${navigator.userAgent}`, `API: ${url}`, ''];
    $('#steps').textContent = '';
    $('#resultCard').hidden = false;
    const sum = $('#summary');
    sum.className = 'summary';
    sum.textContent = 'Проверяем…';
    let fails = 0;
    let warns = 0;
    const bad = (t, d) => { fails++; add('bad', t, d); };
    const warn = (t, d) => { warns++; add('warn', t, d); };

    if (!url) {
      bad('Адрес не указан', 'Вставьте адрес веб-приложения или заполните apiUrl в assets/js/config.js');
      return finish();
    }
    if (/\/dev(\?|$)/.test(url)) warn('Адрес заканчивается на /dev', 'Адрес /dev работает только для владельца скрипта. Нужен адрес /exec.');
    else if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url)) add('info', 'Нестандартный адрес', 'Обычно он выглядит так: https://script.google.com/macros/s/…/exec');

    // 1. GET
    let ready = null;
    try {
      const [{ r, json }, ms] = await timed(() => fetchJson(url + (url.includes('?') ? '&' : '?') + 'a=ping'));
      if (json && json.ok && json.pong) {
        add('ok', 'GET: ответ получен и прочитан', `${ms} мс · HTTP ${r.status} · ${via(r)} · версия сервера ${json.version}`);
        ready = json.ready;
      } else bad('GET: ответ пришёл, но это не ответ голосования', `HTTP ${r.status} · ${via(r)}`);
    } catch (e) {
      bad('GET: браузер не смог прочитать ответ', `${why(e)}. ${CORS_HELP}`);
      return finish();
    }

    // 2. POST (тот же способ, что используют все страницы сайта)
    try {
      const [{ r, json }, ms] = await timed(() => post(url, JSON.stringify({ a: 'ping' })));
      if (json && json.ok && json.pong && json.method === 'POST') add('ok', 'POST (text/plain): ответ прочитан', `${ms} мс · ${via(r)}`);
      else bad('POST: неожиданный ответ', `HTTP ${r.status}`);
    } catch (e) {
      bad('POST: браузер не смог прочитать ответ', `${why(e)}. ${CORS_HELP}`);
      return finish();
    }

    // 3–4. запись и чтение записанного
    const nonce = window.MCV.rid();
    try {
      const [{ json }, ms] = await timed(() => post(url, JSON.stringify({ a: 'diag_write', nonce })));
      if (json && json.ok && json.stored === nonce) add('ok', 'POST-запись: сервер записал значение и вернул результат', `${ms} мс · ожидание очереди ${json.lockWaitMs} мс`);
      else bad('POST-запись: не подтверждена', JSON.stringify(json));
    } catch (e) { bad('POST-запись: ошибка', why(e)); }
    try {
      const { json } = await post(url, JSON.stringify({ a: 'diag_read' }));
      if (json && json.ok && json.nonce === nonce) add('ok', 'Чтение записанного следующим запросом', 'значение совпало — запись действительно сохраняется на сервере');
      else warn('Чтение записанного: значение другое', 'возможно, страницу проверяют одновременно с другого устройства — повторите');
    } catch (e) { bad('Чтение записанного: ошибка', why(e)); }

    // 5–6. ошибки приходят понятным JSON, а не «падением» запроса
    try {
      const { json } = await post(url, JSON.stringify({ a: 'no_such_action' }));
      if (json && json.ok === false && json.error === 'unknown_action') add('ok', 'Ошибка сервера читается как JSON', 'код unknown_action');
      else bad('Ошибка сервера: неожиданный ответ', JSON.stringify(json));
    } catch (e) { bad('Ошибка сервера не читается', why(e)); }
    try {
      const { json } = await post(url, '{oops');
      if (json && json.ok === false && json.error === 'bad_json') add('ok', 'Неверный запрос отклоняется понятной ошибкой', 'код bad_json');
      else bad('Неверный запрос: неожиданный ответ', JSON.stringify(json));
    } catch (e) { bad('Неверный запрос: ответ не читается', why(e)); }

    // 7. одновременные записи (как несколько телефонов сразу)
    try {
      const [res, ms] = await timed(() => Promise.all([0, 1, 2, 3, 4].map(() => post(url, JSON.stringify({ a: 'diag_write', nonce: window.MCV.rid() })))));
      const good = res.filter((x) => x.json && x.json.ok).length;
      if (good === 5) add('ok', '5 одновременных записей выполнены', `${ms} мс на все`);
      else warn(`Одновременные записи: успешно ${good} из 5`, 'сервер может быть перегружен; приложение повторяет такие запросы само');
    } catch (e) { warn('Одновременные записи: обрыв связи', why(e)); }

    // 8. задержка
    try {
      const times = [];
      for (let i = 0; i < 5; i++) {
        const [, ms] = await timed(() => post(url, JSON.stringify({ a: 'ping' })));
        times.push(ms);
      }
      times.sort((a, b) => a - b);
      const med = times[2];
      (med > 4000 ? (t, d) => warn(t, d) : (t, d) => add('info', t, d))('Задержка ответа', `медиана ${med} мс (мин ${times[0]}, макс ${times[4]}). Обычно Apps Script отвечает за 0,5–2 с.`);
    } catch (e) { warn('Задержка: обрыв связи', why(e)); }

    // 9. для сравнения: JSON-заголовок требует предварительного запроса, который Apps Script не поддерживает
    try {
      const { json } = await post(url, JSON.stringify({ a: 'ping' }), 'application/json');
      add('info', 'application/json тоже прошёл', json && json.ok ? 'неожиданно, но не мешает: сайт всё равно использует text/plain' : 'ответ не JSON');
    } catch (e) {
      add('info', 'application/json не проходит (так и ожидалось)', 'поэтому сайт отправляет запросы как text/plain без своих заголовков');
    }

    // 10. настроен ли сервер (без подробностей — только «да/нет»)
    if (ready === true) add('ok', 'Сервер настроен', 'таблица, ключ подписи и пароль заданы');
    else warn('Связь есть, но сервер ещё не настроен', 'в Apps Script задайте SPREADSHEET_ID и ADMIN_PASSWORD и запустите setup() (шаги A–C инструкции)');
    return finish();

    function finish() {
      if (fails) {
        sum.className = 'summary bad';
        sum.textContent = 'Связь НЕ работает';
        const s = document.createElement('span');
        s.className = 'why';
        s.textContent = 'Голосование с этого устройства работать не будет. Посмотрите красные пункты ниже.';
        sum.append(s);
      } else if (warns) {
        sum.className = 'summary warn';
        sum.textContent = 'Связь работает, но есть замечания';
      } else {
        sum.className = 'summary ok';
        sum.textContent = 'Связь работает: сайт читает ответы Apps Script';
      }
      report.push('', 'ИТОГ: ' + sum.firstChild.textContent);
      $('#run').disabled = false;
      return { fails, warns };
    }
  }

  $('#form').addEventListener('submit', (e) => {
    e.preventDefault();
    $('#run').disabled = true;
    run($('#url').value.trim());
  });
  $('#copy').addEventListener('click', async () => {
    const text = report.join('\n');
    try { await navigator.clipboard.writeText(text); $('#copy').textContent = 'Скопировано'; } catch (_) { prompt('Скопируйте отчёт:', text); }
  });
  // ?run — сразу начать проверку
  if (/[?&]run\b/.test(location.search) && C.apiUrl) { $('#run').disabled = true; run(C.apiUrl); }
})();
