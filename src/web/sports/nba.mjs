import { esc } from '../format.mjs';
import { starHtml } from './parts.mjs';

export default {
  id: 'nba',
  sourceName: 'ESPN',
  searchPlaceholder: 'Команда',
  emptyHint: '',
  leagueHeadHtml: (lg) => `<img loading="lazy" src="https://a.espncdn.com/i/teamlogos/leagues/500/nba.png" alt=""> ${esc(lg.name)}`,
  leagueTag: (lg) => lg.name,
  metaOf: (m) => m.stage ? [m.stage] : [],
  whenText(m, live, time) {
    if (m.cancelled || m.finished) return m.reason;
    if (live) return m.liveTime || 'LIVE';
    return m.timeKnown ? time : '—';
  },
  teamHtml(t, other, m, o) {
    const score = o.hidden ? o.mask : `<span class="score">${esc(t.score)}</span>`;
    return `<div class="team${!o.hidden && m.finished && t.winner ? ' win' : ''}">
      ${t.logo ? `<img loading="lazy" src="${esc(t.logo)}" alt="">` : ''}
      <span class="name">${esc(t.name)}</span>
      ${t.id != null ? starHtml(t, o.fav, 'В избранное — уведомлю о начале каждого матча команды') : ''}
      ${o.showScore ? score : ''}</div>`;
  },
  settings: {
    channelExample: 'vk.ru/got_ball',
    leaguesTitle: 'Лига',
    leaguesHint: '',
    leagueAdd: null,
    notifyLabel: 'Уведомлять о матчах избранных команд',
    notifyHint: 'Когда матч фактически начался — для избранных команд (★) и отмеченных матчей (🔔).',
    favoritesWord: 'Команды',
    aliasesTitle: 'Написание команд',
    aliasesPlaceholder: 'Нью-Йорк Никс = Нью-Йорк, Никс',
    aliasesHint: 'Если канал пишет команду иначе: по строке на команду, слева — название из расписания.',
    aliasWord: 'Команда',
  },
};
