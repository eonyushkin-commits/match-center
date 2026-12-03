// Футбольное расписание и счёт читаются из FotMob.
// Общее ядро (src/core) знает о виде спорта только то, что перечислено в этом описании.
import { readFile } from 'node:fs/promises';
import { shiftDay, ymdIn } from '../../core/dates.mjs';
import { buildDay } from './day.mjs';
import { createFootballEspn, espnLeagues } from './espn.mjs';
import { createFnl, fnlLeague } from './fnl.mjs';
import { parseTeams } from './match.mjs';
import { createFotmob } from './source.mjs';

const defaults = JSON.parse(await readFile(new URL('./defaults.json', import.meta.url), 'utf8'));
const usesFotmob = () => true;

export default {
  id: 'football',
  label: 'Футбол',
  sourceName: 'FotMob',
  // каналы VK, турниры и написания команд по умолчанию
  defaults,
  // в настройках можно выбрать любой турнир FotMob по номеру, а не только из knownLeagues
  openLeagues: true,
  // откуда страница может брать картинки: логотипы команд и турниров
  imageHosts: ['https://images.fotmob.com', 'https://a.espncdn.com', 'https://tv.fnl.pro'],
  // слова вида спорта: счётчики диагностического отчёта и ошибки настроек
  texts: {
    leagues: 'турниров',
    favorites: 'избранных команд',
    pickLeague: 'Выберите хотя бы один турнир',
    aliases: 'Написания команд',
  },

  createSource({ fetchImpl = fetch, nodeFetch = fetch } = {}) {
    const fotmob = createFotmob(fetchImpl);
    const espn = createFootballEspn(nodeFetch);
    const fnl = createFnl(fetchImpl);
    return {
      fotmob, espn, fnl,
      async day(date, { tz, leagues }) {
        const yesterday = date === ymdIn(Date.now(), tz) ? shiftDay(date, -1) : null;
        const requests = [];
        if (leagues.some(usesFotmob)) {
          const loadFotmob = async (day) => {
            const fm = await fotmob.day(day, tz);
            let remaining = fm.leagues.filter((league) => {
              const id = league.primaryId ?? league.id;
              return leagues.includes(id);
            });
            if (day === yesterday) {
              remaining = remaining.map((league) => ({
                ...league, matches: (league.matches || []).filter(({ status }) =>
                  status?.started && !status.finished && !status.cancelled),
              })).filter((league) => league.matches.length);
            }
            const ru = remaining.length ? await fotmob.names().catch(() => ({})) : {};
            return { ...fm, leagues: remaining, ru };
          };
          requests.push({ name: 'Турниры FotMob', load: loadFotmob(date) });
          if (yesterday) requests.push({ name: 'Вчерашние матчи FotMob', load: loadFotmob(yesterday) });
        }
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
        return {
          fm: {
            leagues: parts.flatMap((part) => part.leagues), stale,
            fetchedAt: parts.length ? Math.min(...parts.map((part) => part.fetchedAt)) : null,
          },
          ru: parts.find((part) => part.ru?.Participants)?.ru || {}, warnings,
        };
      },
      refresh() {
        fotmob.refresh();
      },
    };
  },
  dayQuery: (settings, tz) => ({ tz, leagues: settings.leagues }),
  // { data, settings, snapshot } → { leagues, stale, fetchedAt }
  buildDay: ({ data, settings, snapshot }) => buildDay({ ...data, settings, snapshot }),
  // состояние источника для отчёта: [{ name, okAt, errorAt, error }]
  health: (source) => [
    ...source.fotmob.health().map(({ what, ...h }) => ({ name: what, ...h })),
  ],
  // заголовок эфира VK → { teams } или null
  parseTitle(title) {
    const teams = parseTeams(title);
    return teams ? { teams } : null;
  },
  // Русские названия всех турниров FotMob для выбора в настройках: { номер: «Россия · ФНЛ» },
  // у международных — без страны
  async leagueCatalog(source) {
    const j = await source.fotmob.leagues();
    const names = {};
    for (const g of [...(j.international || []), ...(j.countries || [])]) {
      for (const l of g.leagues || []) {
        const name = l.localizedName || l.name;
        names[l.id] = g.ccode === 'INT' ? name : `${g.localizedName || g.name} · ${name}`;
      }
    }
    return names;
  },
};
