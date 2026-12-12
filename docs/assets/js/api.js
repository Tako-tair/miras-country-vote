/*
 * Связь сайта с Google Apps Script — один способ для всех страниц.
 *
 *   fetch(POST, Content-Type: text/plain;charset=utf-8, тело — JSON)
 *     • без своих заголовков и без cookie → браузер не делает предварительный
 *       запрос OPTIONS (Apps Script его не поддерживает);
 *     • Apps Script отвечает переадресацией 302 на script.googleusercontent.com,
 *       fetch проходит её сам; ответ разрешён для чтения (Access-Control-Allow-Origin: *).
 *   Ответ: { ok: true, ... } или { ok: false, error: 'код' }.
 *
 * Секретов здесь нет и быть не должно: этот код виден всем.
 */
(function () {
  'use strict';

  var C = window.MCV_CONFIG || (window.MCV_CONFIG = {});

  function NetError(code, detail) {
    var e = new Error(code + (detail ? ': ' + detail : ''));
    e.code = code;
    return e;
  }
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  // Один запрос. Бросает NetError('network' | 'timeout' | 'bad_response' | 'no_api').
  async function raw(url, bodyText, timeoutMs) {
    if (!url) throw NetError('no_api');
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, timeoutMs || 30000) : null;
    var r;
    try {
      r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: bodyText,
        redirect: 'follow',
        credentials: 'omit',
        cache: 'no-store',
        mode: 'cors',
        referrerPolicy: 'no-referrer',
        signal: ctl ? ctl.signal : undefined,
      });
    } catch (e) {
      throw NetError(e && e.name === 'AbortError' ? 'timeout' : 'network', e && e.message);
    } finally {
      if (timer) clearTimeout(timer);
    }
    var text = await r.text().catch(function () { return ''; });
    var j = null;
    try { j = JSON.parse(text); } catch (_) { j = null; }
    if (!j || typeof j !== 'object') throw NetError('bad_response', 'HTTP ' + r.status);
    return j;
  }

  /*
   * call(action, data, opts)
   *   opts.retry      — сколько раз повторить при обрыве связи (только для безопасных повторов:
   *                     чтение или запросы с requestId). По умолчанию 0.
   *   opts.timeout    — мс, по умолчанию 30000
   * Ответ «busy» (очередь на запись занята) повторяется всегда: действие ещё не выполнено.
   */
  async function call(action, data, opts) {
    opts = opts || {};
    var body = JSON.stringify(Object.assign({}, data || {}, { a: action }));
    var tries = 0;
    var busy = 0;
    for (;;) {
      try {
        var j = await raw(C.apiUrl, body, opts.timeout);
        if (j.ok === false && j.error === 'busy' && busy < 4) {
          busy++;
          await sleep(600 * busy + Math.random() * 600);
          continue;
        }
        if (typeof j.now === 'number') MCV.clock = j.now - Date.now();
        return j;
      } catch (e) {
        if (tries >= (opts.retry || 0) || e.code === 'no_api') throw e;
        tries++;
        await sleep(700 * tries + Math.random() * 500);
      }
    }
  }

  // Случайный идентификатор запроса (защита от повторной записи при повторной отправке)
  function rid() {
    var b = new Uint8Array(18);
    crypto.getRandomValues(b);
    return btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function store(kind) {
    var s = null;
    try { s = window[kind]; s.setItem('mcv_t', '1'); s.removeItem('mcv_t'); } catch (_) { s = null; }
    var mem = {};
    return {
      get: function (k) { try { return s ? s.getItem(k) : (k in mem ? mem[k] : null); } catch (_) { return null; } },
      set: function (k, v) { try { if (s) s.setItem(k, v); else mem[k] = v; } catch (_) { mem[k] = v; } },
      del: function (k) { try { if (s) s.removeItem(k); delete mem[k]; } catch (_) { /* */ } },
      ok: !!s,
    };
  }
  var local = store('localStorage');
  var session = store('sessionStorage');

  // Вход администратора: подписанный сервером токен живёт только в этой вкладке (sessionStorage)
  var admin = {
    token: function () {
      var t = session.get('mcv_adm');
      var exp = Number(session.get('mcv_adm_exp') || 0);
      if (!t || !exp || exp < Date.now()) return null;
      return t;
    },
    set: function (t, exp) { session.set('mcv_adm', t); session.set('mcv_adm_exp', String(exp)); },
    clear: function () { session.del('mcv_adm'); session.del('mcv_adm_exp'); },
    // запрос от имени администратора; при «auth» — на страницу входа
    call: async function (action, data, opts) {
      var t = admin.token();
      if (!t) { admin.toLogin(); throw NetError('auth'); }
      var j = await call(action, Object.assign({}, data || {}, { adm: t }), opts);
      if (j.ok === false && j.error === 'auth') { admin.clear(); admin.toLogin(); throw NetError('auth'); }
      return j;
    },
    toLogin: function () {
      var page = location.pathname.split('/').pop() || 'index.html';
      location.href = 'login.html?next=' + encodeURIComponent(page === 'admin.html' ? 'admin' : 'screen');
    },
  };

  // Сообщения об ошибках связи — понятным языком
  var NET_TEXT = {
    no_api: 'На сайте не указан адрес Apps Script (assets/js/config.js → apiUrl)',
    network: 'Нет связи с сервером',
    timeout: 'Сервер долго не отвечает',
    bad_response: 'Сервер ответил не так, как ожидалось',
    not_configured: 'Сервер не настроен: запустите setup() в Apps Script',
    schema: 'Структура Google Таблицы не совпадает: запустите checkSetup() в Apps Script',
    server: 'Ошибка на сервере (подробности — в журнале выполнений Apps Script)',
    busy: 'Сервер занят, попробуйте ещё раз',
  };

  var MCV = window.MCV = {
    config: C, call: call, raw: raw, rid: rid, local: local, session: session, admin: admin, NET_TEXT: NET_TEXT, clock: 0,
    flagSrc: function (flag) { return 'assets/flags/' + encodeURIComponent(flag) + '.svg'; },
  };
})();
