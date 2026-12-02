import { createCache } from '../../core/cache.mjs';
import { ymdIn } from '../../core/dates.mjs';
import { expect } from '../../core/shape.mjs';

export const fnlLeague = 338; // номер турнира в настройках
const sourceName = 'ФНЛ ТВ';
const calendarUrl = 'https://tv.fnl.pro/calendar';
const need = (ok, detail) => expect(ok, sourceName, detail);
const unavailable = new Map([
  ['CANCELLED', 'Отменён'], ['CANCELED', 'Отменён'], ['POSTPONED', 'Перенесён'], ['ABANDONED', 'Прерван'],
]);

// Данные календаря лежат в начальном ответе Next.js. Читаем JSON, не выполняя скрипты страницы.
function calendarProps(value) {
  if (!value || typeof value !== 'object') return;
  if (typeof value.initialWeek === 'string' && Array.isArray(value.initial?.days)) return value;
  for (const child of Object.values(value)) {
    const found = calendarProps(child);
    if (found) return found;
  }
}

function readCalendar(html, week) {
  const chunks = [];
  for (const [, payload] of html.matchAll(/self\.__next_f\.push\((.*?)\)<\/script>/gs)) {
    try {
      const [kind, data] = JSON.parse(payload);
      if (kind === 1 && typeof data === 'string') chunks.push(data);
    } catch { /* посторонний скрипт */ }
  }
  for (const row of chunks.join('').split('\n')) {
    if (!row.includes('"initialWeek"')) continue;
    let value;
    try {
      value = JSON.parse(row.slice(row.indexOf(':') + 1));
    } catch {
      continue;
    }
    const props = calendarProps(value);
    if (props?.initialWeek === week) return props.initial.days;
  }
  need(false, 'нет данных запрошенной недели');
}

// Положительные ID остались у FotMob, небольшие отрицательные заняты ESPN.
const validId = (id) => Number.isSafeInteger(id) && id > 0;
const ownId = (id) => -1_000_000_000_000 - id;

function teamOf(side, finished) {
  need(validId(side?.id) && typeof side.title === 'string' && side.title.length, 'нет данных клуба');
  if (finished) need(Number.isInteger(side.score) && side.score >= 0, 'нет итогового счёта');
  return {
    id: ownId(side.id), name: side.title,
    score: finished ? side.score : null,
    fnlLogo: /^\/fnl\/team\/team-100-\d+$/.test(side.logoUrl) ? side.logoUrl : null,
  };
}

function matchOf(match) {
  need(validId(match.matchId) && typeof match.status === 'string' &&
    typeof match.date === 'string' && Number.isFinite(Date.parse(match.date)),
    'нет номера, времени или статуса матча');
  const finished = match.status === 'FINISHED';
  const reason = unavailable.get(match.status);
  return {
    id: ownId(match.matchId),
    home: teamOf(match.home, finished),
    away: teamOf(match.guest, finished),
    tournamentStage: match.tour?.number,
    status: {
      utcTime: match.date, started: finished, finished, cancelled: !!reason,
      reason: reason ? { short: reason } : null,
    },
  };
}

function weeksFor(date, tz) {
  const utc = Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8));
  // День в другом часовом поясе может захватывать соседний день календаря ФНЛ.
  const shifts = tz === 'Europe/Moscow' ? [0] : [-1, 0, 1];
  return [...new Set(shifts.map((shift) => {
    const day = new Date(utc);
    day.setUTCDate(day.getUTCDate() + shift);
    day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
    return day.toISOString().slice(0, 10);
  }))];
}

export function createFnl(fetchImpl) {
  const cache = createCache();
  const health = { name: sourceName, okAt: null, errorAt: null, error: null };
  const weekOf = (week) => cache.get(week, 45e3, async () => {
    try {
      const response = await fetchImpl(`${calendarUrl}?league=pari&date=${week}`, { signal: AbortSignal.timeout(15e3) });
      if (!response.ok) throw new Error(`${sourceName} ответил ${response.status}`);
      const days = readCalendar(await response.text(), week);
      const matches = days.flatMap((day) => {
        need(Array.isArray(day?.matches), 'нет списка матчей дня');
        return day.matches.filter((match) => match?.leagueId === 100 && match.date !== null).map(matchOf);
      });
      health.okAt = Date.now();
      return { matches };
    } catch (error) {
      Object.assign(health, { errorAt: Date.now(), error: error.message });
      throw error;
    }
  });
  return {
    async day(date, tz) {
      const weeks = await Promise.all(weeksFor(date, tz).map(weekOf));
      const byId = new Map();
      for (const week of weeks) {
        for (const match of week.matches) {
          if (ymdIn(Date.parse(match.status.utcTime), tz) === date) byId.set(match.id, match);
        }
      }
      const matches = [...byId.values()].sort((a, b) => Date.parse(a.status.utcTime) - Date.parse(b.status.utcTime));
      return {
        leagues: matches.length ? [{ id: fnlLeague, name: 'ФНЛ', ccode: 'Россия', provider: sourceName, matches }] : [],
        fetchedAt: Math.min(...weeks.map((week) => week.fetchedAt)),
        stale: weeks.find((week) => week.stale?.format)?.stale || weeks.find((week) => week.stale)?.stale,
      };
    },
    refresh: () => cache.expire(),
    health: () => health.okAt || health.errorAt ? [{ ...health }] : [],
  };
}
