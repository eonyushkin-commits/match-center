import { readFile } from 'node:fs/promises';
import { createCache } from '../../core/cache.mjs';
import { shiftDay, ymdIn } from '../../core/dates.mjs';
import { expect } from '../../core/shape.mjs';

export const espnLeagues = new Map([
  [47, 'eng.1'], [48, 'eng.2'], [132, 'eng.fa'], [133, 'eng.league_cup'], [247, 'eng.charity'],
]);

const teamNames = JSON.parse(await readFile(new URL('./espn-teams.json', import.meta.url), 'utf8'));
const base = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const need = (ok, message) => expect(ok, 'ESPN', message);
const terminal = new Map([
  ['STATUS_POSTPONED', 'Перенесён'], ['STATUS_CANCELED', 'Отменён'],
  ['STATUS_CANCELLED', 'Отменён'], ['STATUS_ABANDONED', 'Прерван'],
]);
const cupRounds = new Map([
  ['first-round', '1'], ['second-round', '2'], ['third-round', '3'],
  ['fourth-round', '4'], ['fifth-round', '5'], ['quarterfinals', 'quarterfinals'],
  ['semifinals', 'semifinals'], ['final', 'final'],
]);

function teamOf(side, started) {
  const team = side?.team;
  need(Number.isSafeInteger(Number(team?.id)) && Number(team.id) > 0 && typeof team.displayName === 'string',
    'в матче нет команды');
  const score = side.score;
  return {
    id: -Number(team.id), name: teamNames[team.id] || team.displayName,
    shortName: team.shortDisplayName, longName: team.displayName,
    espnId: team.id,
    score: started && /^\d+$/.test(score) ? Number(score) : null,
  };
}

function matchOf(event) {
  const competition = event?.competitions?.[0];
  const status = competition?.status || event?.status;
  const type = status?.type;
  const id = Number(event?.id);
  const utcTime = competition?.date || event?.date;
  need(Number.isSafeInteger(id) && id > 0 && Number.isFinite(Date.parse(utcTime)) &&
    ['pre', 'in', 'post'].includes(type?.state) && Array.isArray(competition?.competitors), 'в матче нет времени, статуса или участников');
  const cancelled = terminal.get(type.name);
  const started = !cancelled && type.state !== 'pre';
  return {
    id: -id, // положительные номера уже используются для матчей другого источника
    home: teamOf(competition.competitors.find((side) => side.homeAway === 'home'), started),
    away: teamOf(competition.competitors.find((side) => side.homeAway === 'away'), started),
    tournamentStage: cupRounds.get(event.season?.slug),
    timeKnown: competition.timeValid !== false && competition.timeTBD !== true,
    status: {
      utcTime, started, finished: !cancelled && type.state === 'post', cancelled: !!cancelled,
      liveTime: type.state === 'in' ? { short: type.shortDetail || status.displayClock } : null,
      reason: { short: cancelled || type.shortDetail },
    },
  };
}

export function createFootballEspn(fetchImpl) {
  const cache = createCache({ maxEntries: 90 });
  const health = new Map();
  const note = (name, change) => health.set(name, { name, okAt: null, errorAt: null, error: null, ...health.get(name), ...change });

  const board = (code, date) => cache.get(`${code}:${date}`, 45e3, async () => {
    const name = `ESPN · ${code}`;
    try {
      const response = await fetchImpl(`${base}/${code}/scoreboard?dates=${date}&limit=100`, { signal: AbortSignal.timeout(15e3) });
      if (!response.ok) throw new Error(`ESPN ответил ${response.status}`);
      const data = await response.json();
      need(Array.isArray(data?.events), 'в табло нет списка events');
      const matches = data.events.map(matchOf);
      note(name, { okAt: Date.now() });
      return { matches };
    } catch (error) {
      note(name, { errorAt: Date.now(), error: error.message });
      throw error;
    }
  });

  return {
    async league(league, date, tz, yesterday) {
      const parts = await Promise.all([-1, 0, 1].map((shift) => board(espnLeagues.get(league.id), shiftDay(date, shift))));
      const matches = new Map();
      const newest = [...parts].sort((a, b) => b.fetchedAt - a.fetchedAt);
      for (const part of newest) {
        for (const match of part.matches) {
          if (!matches.has(match.id)) matches.set(match.id, match);
        }
      }
      const selected = [...matches.values()].filter(({ status }) => {
        const kickoffDay = ymdIn(Date.parse(status.utcTime), tz);
        return kickoffDay === date || (kickoffDay === yesterday && status.started && !status.finished && !status.cancelled);
      });
      return {
        leagues: selected.length ? [{
          id: league.id, name: league.name.split(' · ')[1], ccode: 'Англия', provider: 'ESPN',
          matches: selected.sort((a, b) => Date.parse(a.status.utcTime) - Date.parse(b.status.utcTime)),
        }] : [],
        fetchedAt: Math.min(...parts.map((part) => part.fetchedAt)),
        stale: parts.find((part) => part.stale?.format)?.stale || parts.find((part) => part.stale)?.stale,
      };
    },
    refresh: () => cache.expire(),
    health: () => [...health.values()],
  };
}
