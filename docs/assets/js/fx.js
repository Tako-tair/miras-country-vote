/* Плавность прежде всего.
   Экономный режим — класс fx-lite на <html>: выключает декоративное движение фона
   (лучи прожекторов, мерцающие звёзды, падающие звёзды, блики). Голоса, звёзды на небе,
   церемония и все кнопки работают как обычно.

   Когда включается:
   • адрес с ?fx=lite — включить и запомнить на этом устройстве; ?fx=full — вернуть полный режим;
   • автоматически: страница сама следит за частотой кадров; если устройство дважды подряд
     не успевает рисовать (меньше 40 кадров в секунду или много пропущенных кадров),
     включается экономный режим и запоминается на неделю;
   • при включённой в телефоне экономии трафика.
   Снег отдельно: ?snow=0 — выключить, ?snow=1 — включить (на большом экране — клавиша W).
   В localStorage хранятся только эти выборы — ничего личного. */
(() => {
  'use strict';
  const KEY = 'mcv_fx';
  const WEEK = 7 * 24 * 3600 * 1000;
  const root = document.documentElement;

  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } };
  const save = (mode, auto) => { try { localStorage.setItem(KEY, JSON.stringify({ mode, auto: !!auto, t: Date.now() })); } catch (e) { /* приватный режим */ } };
  const lite = () => root.classList.contains('fx-lite');
  const setLite = () => root.classList.add('fx-lite');

  const asked = (location.search.match(/[?&]fx=(lite|full)\b/) || [])[1] || null;
  if (asked) save(asked, false);
  const saved = read();
  let mode = asked || (saved && saved.mode) || null;
  // автоматический выбор действует неделю, потом устройство проверяется заново
  if (!asked && saved && saved.auto && Date.now() - saved.t > WEEK) mode = null;
  const conn = navigator.connection;
  if (!mode && conn && conn.saveData) mode = 'lite';
  if (mode === 'lite') setLite();

  // снег: включён, пока его не выключили на этом устройстве
  const SNOW_KEY = 'mcv_snow';
  const snowAsked = (location.search.match(/[?&]snow=(0|1)\b/) || [])[1];
  try { if (snowAsked) localStorage.setItem(SNOW_KEY, snowAsked); } catch (e) { /* приватный режим */ }
  let snowOff = false;
  try { snowOff = localStorage.getItem(SNOW_KEY) === '0'; } catch (e) { /* приватный режим */ }
  root.classList.toggle('no-snow', snowOff);
  const snow = (on) => {
    root.classList.toggle('no-snow', !on);
    try { localStorage.setItem(SNOW_KEY, on ? '1' : '0'); } catch (e) { /* приватный режим */ }
    return on;
  };
  const snowOn = () => !root.classList.contains('no-snow');

  window.MCV_FX = { lite, snow, snowOn };
  if (mode) return; // выбор сделан вручную или уже запомнен — не замеряем
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return; // движения и так почти нет

  // Замер: окно 2 секунды раз в 15 секунд. Два плохих окна подряд — экономный режим.
  const WINDOW = 2000;
  const PAUSE = 15000;
  let bad = 0;
  function measure() {
    if (lite()) return;
    if (document.hidden) { document.addEventListener('visibilitychange', () => setTimeout(measure, 1500), { once: true }); return; }
    const ts = [];
    let t0 = 0;
    function frame(t) {
      if (document.hidden) { setTimeout(measure, PAUSE); return; } // вкладка скрыта — окно не считается
      if (!t0) t0 = t;
      ts.push(t);
      if (t - t0 < WINDOW) { requestAnimationFrame(frame); return; }
      let long = 0;
      for (let i = 1; i < ts.length; i++) if (ts[i] - ts[i - 1] > 34) long++;
      const fps = (ts.length - 1) / ((ts[ts.length - 1] - ts[0]) / 1000);
      bad = fps < 40 || long / (ts.length - 1) > 0.2 ? bad + 1 : 0;
      if (bad >= 2) { setLite(); save('lite', true); return; }
      setTimeout(measure, bad ? 300 : PAUSE); // после плохого окна сразу проверяем ещё раз
    }
    requestAnimationFrame(frame);
  }
  const start = () => setTimeout(measure, 1500); // после появления страницы
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
})();
