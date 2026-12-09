(() => {
  'use strict';
  const form = document.getElementById('form');
  const pw = document.getElementById('pw');
  const btn = document.getElementById('btn');
  const errBox = document.getElementById('err');
  // разрешаем переход только на свои страницы
  const next = new URLSearchParams(location.search).get('next');
  const target = next === '/admin' ? '/admin' : '/';
  pw.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true;
    errBox.hidden = true;
    try {
      const r = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pw.value }),
      });
      if (r.ok) { location.href = target; return; }
      errBox.textContent = r.status === 429 ? 'Слишком много попыток. Подождите 10 минут.' : 'Неверный пароль';
    } catch (_) {
      errBox.textContent = 'Нет связи с сервером';
    }
    errBox.hidden = false;
    form.classList.remove('shake');
    void form.offsetWidth;
    form.classList.add('shake');
    btn.disabled = false;
    pw.select();
  });
})();
