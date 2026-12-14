/*
 * ─────────────────────────────────────────────────────────────
 *  ПУБЛИЧНЫЕ НАСТРОЙКИ САЙТА (GitHub Pages)
 *
 *  Этот файл видит любой посетитель сайта. Здесь НЕЛЬЗЯ хранить
 *  пароли, ключи, ID Google Таблицы или ссылки на неё.
 *
 *  apiUrl — адрес веб-приложения Google Apps Script
 *           (Развертывание → Управление развертываниями → «URL веб-приложения»,
 *            заканчивается на /exec). Этот адрес не секретный.
 * ─────────────────────────────────────────────────────────────
 */
window.MCV_CONFIG = {
  apiUrl: 'https://script.google.com/macros/s/AKfycbxMmJldXcauUiiP2iRghlNoJzi4N5n42i-tpeT7d-6gHEDT6LapNMwW--E6J9cT6kybZA/exec',

  // Заголовок на большом экране и на телефоне (ru / kk / en)
  title: {
    ru: 'Выбери свою страну',
    kk: 'Еліңді таңда',
    en: 'Choose your country',
  },
  subtitle: {
    ru: 'Сканируй QR-код и голосуй — итоги объявим в финале',
    kk: 'QR-кодты сканерле де, дауыс бер — қорытынды финалда',
    en: 'Scan the QR code and vote — results at the grand finale',
  },
  // Маленькая подпись в углу экрана
  label: 'MIRAS INTERNATIONAL SCHOOL · ALMATY',
  // Логотип: положите файл в docs/assets/img/ и укажите путь, например 'assets/img/logo.png'
  logo: null,
};
