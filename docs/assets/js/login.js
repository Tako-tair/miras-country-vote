/* Вход организатора. Пароль проверяет только Apps Script; в ответ приходит подписанный токен,
   он хранится только в этой вкладке (sessionStorage) и действует 12 часов. */
(() => {
  'use strict';
  const form = document.getElementById('form');
  const pw = document.getElementById('pw');
  const btn = document.getElementById('btn');
  const errBox = document.getElementById('err');
  // разрешаем переход только на свои страницы
  const next = new URLSearchParams(location.search).get('next');
  const target = next === 'admin' ? 'admin.html' : 'screen.html';
  const TEXT = {
    wrong: 'Неверный пароль',
    rate_login: 'Слишком много попыток. Подождите 10 минут.',
    no_password: 'Пароль ещё не задан: в Google Таблице откройте меню «🗳 Голосование» → «Настроить и задать пароль»',
    no_api: 'Сайт ещё не подключён к Google Таблице (адрес Apps Script не указан в config.js)',
  };
  if (MCV.admin.token()) { location.replace(target); return; }
  pw.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true;
    errBox.hidden = true;
    try {
      const dev = MCV.local.get('mcv_dev') || '';
      const r = await MCV.call('login', { password: pw.value, dev });
      if (r.ok && r.token) {
        MCV.admin.set(r.token, r.exp);
        location.replace(target);
        return;
      }
      errBox.textContent = TEXT[r.error] || MCV.NET_TEXT[r.error] || 'Не удалось войти';
    } catch (err) {
      errBox.textContent = MCV.NET_TEXT[err.code] || MCV.NET_TEXT.network;
    }
    errBox.hidden = false;
    form.classList.remove('shake');
    void form.offsetWidth;
    form.classList.add('shake');
    btn.disabled = false;
    pw.select();
  });
})();
