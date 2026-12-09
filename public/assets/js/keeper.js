/*
 * «Хранитель» данных. Подключён на большом экране и в админке.
 * Каждые 10 секунд забирает с сервера зашифрованную копию всех голосов и хранит её в браузере.
 * Прочитать копию браузер не может (ключ только у сервера), поэтому интрига не страдает.
 * Если сервер перезапустился с пустой базой (бесплатный хостинг стирает диск),
 * хранитель сам возвращает копию на сервер — голоса не теряются.
 */
(function () {
  'use strict';
  const KEY = 'mt_snapshot';
  const PERIOD = 10 * 1000;
  let busy = false;

  function load() {
    try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { return null; }
  }
  function save(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (_) { /* нет места — не страшно */ }
  }

  async function restore(stored) {
    const r = await fetch('/api/admin/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ blob: stored.blob }),
    });
    const data = await r.json().catch(() => ({}));
    if (r.ok) {
      window.dispatchEvent(new CustomEvent('mt:restored', { detail: { n: data.n } }));
      return true;
    }
    if (data.error === 'bad_snapshot') save(Object.assign(stored, { broken: true }));
    return false;
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const stored = load();
      const q = stored && !stored.broken ? `?boot=${encodeURIComponent(stored.boot)}&rev=${stored.rev}` : '';
      const r = await fetch('/api/admin/snapshot' + q, { cache: 'no-store' });
      if (!r.ok) return;
      const s = await r.json();
      // сервер начал с чистого листа, а у нас есть голоса с прошлого запуска — возвращаем их
      if (stored && !stored.broken && stored.total > 0 && s.canRestore && s.total === 0 && stored.boot !== s.boot) {
        if (await restore(stored)) return; // следующая проверка заберёт уже восстановленную копию
      }
      if (s.blob) save({ boot: s.boot, rev: s.rev, total: s.total, blob: s.blob, at: Date.now() });
    } catch (_) {
      /* сервер недоступен — попробуем позже */
    } finally {
      busy = false;
    }
  }

  setTimeout(tick, 1500);
  setInterval(tick, PERIOD);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
})();
