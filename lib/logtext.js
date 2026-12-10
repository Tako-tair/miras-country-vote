'use strict';
/* Человеческое описание записей журнала (для админки и Excel) */

const ACTIONS = {
  'results:start': 'Церемония: начата',
  'results:next': 'Церемония: следующее место',
  'results:prev': 'Церемония: шаг назад',
  'results:all': 'Церемония: показаны все места',
  'results:auto': 'Церемония: автопоказ',
  'results:auto-step': 'Церемония: автопоказ — следующее место',
  'results:stop': 'Церемония: возврат к голосованию',
  'round:next': 'Начат новый раунд',
  'round:prev': 'Отмена пустого раунда',
  'timer-closed': 'Таймер: приём голосов закрыт автоматически',
  backup: 'Резервная копия базы',
  export: 'Скачан файл Excel',
  'excel:on': 'Живая ссылка для Excel включена',
  'excel:new': 'Живая ссылка для Excel заменена',
  'excel:off': 'Живая ссылка для Excel выключена',
  'team:add': 'Страна добавлена',
  'team:update': 'Страна изменена',
  'team:delete': 'Страна удалена',
  'team:order': 'Изменён порядок стран',
};

function time(ms) {
  return new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: process.env.TZ || 'Asia/Almaty' });
}

function describe(e, teamName) {
  const i = e.info || {};
  const tn = (id) => (id ? teamName(id) || id : '');
  const r = i.round ? ` · раунд ${i.round}` : '';
  switch (e.type) {
    case 'vote': return `Голос №${i.no || '?'}: ${i.name || ''}${i.via === 'admin' ? ' (вручную)' : ''}${r}`;
    case 'remove': return `Удалён голос: ${i.name || ''}${r}`;
    case 'move': return `Изменён голос: ${i.name || ''} — ${tn(i.from)} → ${tn(i.to)}${r}`;
    case 'person': return `Исправлено имя: ${i.from || ''} → ${i.name || ''}${i.group ? ` (${i.group})` : ''}`;
    case 'person-delete': return `Удалён участник: ${i.name || ''} (голосов: ${i.votes || 0})`;
    case 'reset': return 'Сброс: все голоса перенесены в архив';
    case 'restore': return `Сервер перезапустился — восстановлено голосов: ${i.n || 0}`;
    case 'login': return 'Вход в панель';
    case 'login-failed': return 'Неверный пароль';
    case 'admin': {
      if (i.action === 'settings') {
        const p = [];
        if ('open' in i) p.push(i.open ? 'приём голосов открыт' : 'приём голосов закрыт');
        if ('lang' in i) p.push(`язык экрана: ${i.lang}`);
        if ('deadline' in i) p.push(i.deadline ? `таймер до ${time(i.deadline)}` : 'таймер отменён');
        if ('uniqueTeam' in i) p.push(i.uniqueTeam ? 'за одну страну — один раз' : 'за страну можно повторно');
        if ('maxPerTeam' in i) p.push(i.maxPerTeam ? `лимит на страну: ${i.maxPerTeam}` : 'без лимита на страну');
        if ('classes' in i) p.push('изменён список классов');
        return 'Настройки: ' + p.join(', ');
      }
      let s = ACTIONS[i.action] || i.action || '';
      if (i.action && i.action.startsWith('round:') && i.round) s += ` — № ${i.round}`;
      if (i.action && i.action.startsWith('team:') && i.team) s += `: ${i.name || teamName(i.team) || i.team}`;
      if (i.action && i.action.startsWith('results:') && i.action !== 'results:stop' && i.reveal != null) s += ` (${i.reveal})`;
      return s;
    }
    default: return e.type;
  }
}

module.exports = { describe };
