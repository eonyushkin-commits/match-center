import { readFile } from 'node:fs/promises';
import { shiftDay, ymdIn } from '../../core/dates.mjs';
import { matchStreams, namesOf } from './match.mjs';

const teams = JSON.parse(await readFile(new URL('./teams.json', import.meta.url), 'utf8'));

export function buildDay({ data, date, tz, settings, snapshot, now = Date.now() }) {
  const yesterday = date === ymdIn(now, tz) ? shiftDay(date, -1) : null;
  const favorites = new Set(settings.favorites.map(({ id }) => id));
  const reminders = new Set(settings.favoriteMatches.map(({ id }) => id));
  const matches = data.matches.filter((match) => {
    const localDate = ymdIn(Date.parse(match.utcTime), tz);
    return localDate === date || (localDate === yesterday && match.started && !match.finished && !match.cancelled);
  }).map((match) => {
    const home = teams[match.home.id] ?? [];
    const away = teams[match.away.id] ?? [];
    return {
      ...match,
      home: { ...match.home, name: home[0] ?? match.home.name },
      away: { ...match.away, name: away[0] ?? match.away.name },
      remind: reminders.has(match.id),
      favorite: reminders.has(match.id) || favorites.has(match.home.id) || favorites.has(match.away.id),
      streams: matchStreams(match, namesOf(match.home, home, settings.teamAliases),
        namesOf(match.away, away, settings.teamAliases), snapshot.streams),
    };
  });
  matches.sort((a, b) => Number(b.timeKnown) - Number(a.timeKnown) || Date.parse(a.utcTime) - Date.parse(b.utcTime));
  return {
    leagues: matches.length ? [{ id: 46, name: 'НБА', country: '', matches }] : [],
    stale: data.stale, fetchedAt: data.fetchedAt, warnings: data.warnings,
  };
}
