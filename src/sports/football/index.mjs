// Английские турниры читаются из ESPN, Лига PARI — из ФНЛ ТВ.
// Общее ядро (src/core) знает о виде спорта только то, что перечислено в этом описании.
import { readFile } from 'node:fs/promises';
import { shiftDay, ymdIn } from '../../core/dates.mjs';
import { buildDay } from './day.mjs';
import { parseTeams } from './match.mjs';
import { createFootballEspn, espnLeagues } from './espn.mjs';
import { createFnl, fnlLeague } from './fnl.mjs';

const defaults = JSON.parse(await readFile(new URL('./defaults.json', import.meta.url), 'utf8'));

export default {
  id: 'football',
  label: 'Футбол',
  sourceName: 'ESPN / ФНЛ ТВ',
  // каналы VK, турниры и написания команд по умолчанию
  defaults,
  // Сохраняем ранее выбранные номера в настройках, включая недоступные турниры.
  openLeagues: true,
  // откуда страница может брать картинки: логотипы команд и турниров
  imageHosts: ['https://a.espncdn.com', 'https://tv.fnl.pro'],
  // слова вида спорта: счётчики диагностического отчёта и ошибки настроек
  texts: {
    leagues: 'турниров',
    favorites: 'избранных команд',
    pickLeague: 'Выберите хотя бы один турнир',
    aliases: 'Написания команд',
  },

  createSource({ fetchImpl = fetch, nodeFetch = fetch } = {}) {
    const espn = createFootballEspn(nodeFetch);
    const fnl = createFnl(fetchImpl);
    return {
      espn, fnl,
      async day(date, { tz, leagues }) {
        const yesterday = date === ymdIn(Date.now(), tz) ? shiftDay(date, -1) : null;
        const requests = defaults.knownLeagues.filter(({ id }) => leagues.includes(id) && espnLeagues.has(id))
          .map((league) => ({ name: league.name, load: espn.league(league, date, tz, yesterday) }));
        if (leagues.includes(fnlLeague)) requests.push({ name: 'Лига PARI', load: fnl.day(date, tz) });
        const results = await Promise.allSettled(requests.map(({ load }) => load));
        const parts = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
        if (!parts.length && results.length) throw results[0].reason;

        const stale = parts.length && parts.every((part) => part.stale)
          ? parts.find((part) => part.stale.format)?.stale || parts[0].stale : null;
        const warnings = results.flatMap((result, index) => {
          const label = requests[index].name;
          if (result.status === 'rejected') return [`${label} — ${result.reason.message}`];
          if (!stale && result.value.stale) return [`${label} — показаны прежние данные. ${result.value.stale.message}`];
          return [];
        });
        const unsupported = leagues.filter((id) => !espnLeagues.has(id) && id !== fnlLeague);
        if (unsupported.length) warnings.push(`Нет источника для турниров № ${unsupported.join(', ')}`);
        return {
          fm: {
            leagues: parts.flatMap((part) => part.leagues), stale,
            fetchedAt: parts.length ? Math.min(...parts.map((part) => part.fetchedAt)) : null,
          },
          ru: {}, warnings,
        };
      },
      refresh() {
        espn.refresh();
        fnl.refresh();
      },
    };
  },
  dayQuery: (settings, tz) => ({ tz, leagues: settings.leagues }),
  // { data, settings, snapshot } → { leagues, stale, fetchedAt }
  buildDay: ({ data, settings, snapshot }) => buildDay({ ...data, settings, snapshot }),
  // состояние источника для отчёта: [{ name, okAt, errorAt, error }]
  health: (source) => [...source.espn.health(), ...source.fnl.health()],
  // заголовок эфира VK → { teams } или null
  parseTitle(title) {
    const teams = parseTeams(title);
    return teams ? { teams } : null;
  },
};
