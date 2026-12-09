/*
 * ─────────────────────────────────────────────────────────────
 *  НАСТРОЙКИ МЕРОПРИЯТИЯ
 *  Здесь можно поменять названия, страны, классы и предметы.
 *  После изменения перезапустите сервер (npm start).
 * ─────────────────────────────────────────────────────────────
 */
module.exports = {
  // Заголовок на большом экране (ru / kk / en)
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
  // Логотип: положите файл в public/assets/img/ и укажите путь, например '/assets/img/logo.png'
  logo: null,

  // Страны, за которые голосуют. flag — файл из public/assets/flags (код страны), color — цвет подсветки команды
  teams: [
    { id: 'kz', flag: 'kz', color: '#22D3EE', name: { ru: 'Казахстан', kk: 'Қазақстан', en: 'Kazakhstan' } },
    { id: 'se', flag: 'se', color: '#FFD43B', name: { ru: 'Швеция', kk: 'Швеция', en: 'Sweden' } },
    { id: 'it', flag: 'it', color: '#2EE59D', name: { ru: 'Италия', kk: 'Италия', en: 'Italy' } },
    { id: 'fr', flag: 'fr', color: '#7B72FF', name: { ru: 'Франция', kk: 'Франция', en: 'France' } },
    { id: 'es', flag: 'es', color: '#FF8A3D', name: { ru: 'Испания', kk: 'Испания', en: 'Spain' } },
    { id: 'gb', flag: 'gb', color: '#FF4D6A', name: { ru: 'Великобритания', kk: 'Ұлыбритания', en: 'United Kingdom' } },
    { id: 'no', flag: 'no', color: '#C06BFF', name: { ru: 'Норвегия', kk: 'Норвегия', en: 'Norway' } },
    { id: 'gr', flag: 'gr', color: '#4F9DFF', name: { ru: 'Греция', kk: 'Грекия', en: 'Greece' } },
    { id: 'ua', flag: 'ua', color: '#A8E63A', name: { ru: 'Украина', kk: 'Украина', en: 'Ukraine' } },
    { id: 'de', flag: 'de', color: '#FF5CC8', name: { ru: 'Германия', kk: 'Германия', en: 'Germany' } },
  ],

  // Максимум голосов за одну страну (0 = без ограничения)
  maxPerTeam: 0,

  // Классы учеников: номер + буква (9А, 9Б, …). Если буквы не нужны — letters: []
  grades: [9, 10, 11, 12],
  letters: ['А', 'Б', 'В', 'Г'],

  // Предметы учителей
  subjects: [
    { id: 'math', name: { ru: 'Математика', kk: 'Математика', en: 'Mathematics' } },
    { id: 'physics', name: { ru: 'Физика', kk: 'Физика', en: 'Physics' } },
    { id: 'chemistry', name: { ru: 'Химия', kk: 'Химия', en: 'Chemistry' } },
    { id: 'biology', name: { ru: 'Биология', kk: 'Биология', en: 'Biology' } },
    { id: 'cs', name: { ru: 'Информатика', kk: 'Информатика', en: 'Computer Science' } },
    { id: 'history', name: { ru: 'История', kk: 'Тарих', en: 'History' } },
    { id: 'geography', name: { ru: 'География', kk: 'География', en: 'Geography' } },
    { id: 'economics', name: { ru: 'Экономика', kk: 'Экономика', en: 'Economics' } },
    { id: 'kazakh', name: { ru: 'Казахский язык', kk: 'Қазақ тілі', en: 'Kazakh' } },
    { id: 'russian', name: { ru: 'Русский язык', kk: 'Орыс тілі', en: 'Russian' } },
    { id: 'english', name: { ru: 'Английский язык', kk: 'Ағылшын тілі', en: 'English' } },
    { id: 'languages', name: { ru: 'Другие языки', kk: 'Басқа тілдер', en: 'Other languages' } },
    { id: 'arts', name: { ru: 'Искусство и музыка', kk: 'Өнер және музыка', en: 'Arts & Music' } },
    { id: 'pe', name: { ru: 'Физкультура', kk: 'Дене шынықтыру', en: 'Physical Education' } },
    { id: 'admin', name: { ru: 'Администрация', kk: 'Әкімшілік', en: 'Administration' } },
    { id: 'other', name: { ru: 'Другое', kk: 'Басқа', en: 'Other' } },
  ],

  // Требовать имя И фамилию (минимум 2 слова)
  requireFullName: true,

  // QR-код меняется каждые N секунд. Ссылка из старого QR работает ещё один период,
  // поэтому сфотографированный и разосланный QR быстро перестаёт работать.
  qrRotateSeconds: 60,
  // Сколько минут после сканирования человек может заполнять форму
  ticketMinutes: 30,

  // Язык большого экрана по умолчанию: 'auto' (меняется ru → kk → en), 'ru', 'kk' или 'en'
  screenLang: 'auto',
};
