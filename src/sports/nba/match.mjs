import { ymdIn } from '../../core/dates.mjs';
import { streamOrder } from '../../core/matching.mjs';

const HOUR = 3600e3;
const MOSCOW = 'Europe/Moscow';
const norm = (text) => String(text ?? '').toLowerCase().replaceAll('ё', 'е')
  .replace(/[^a-zа-я0-9]+/g, ' ').trim();

export function parseTitle(title) {
  if (/\b(?:ncaa|wnba|g league)\b|(?:^|[^а-я])жнба(?:$|[^а-я])/i.test(title)) return null;
  for (const segment of String(title ?? '').split('|')) {
    // У AANBA сезон перед командами, у «Взял Мяч» — после них.
    const pair = segment.replace(/^\s*(?:НБА|NBA)(?:\s+\d{2,4}\s*[/–-]\s*\d{2,4})?\s*:\s*/i, '');
    const teams = pair.split(/\s+(?:—|–|-|vs\.?|@|против|×)\s+/i).map(norm);
    if (teams.length === 2 && teams.every(Boolean)) return { teams };
  }
  return null;
}

export function namesOf(team, local, aliases) {
  const variants = [team.name, team.shortName, team.abbreviation, ...local].map(norm).filter(Boolean);
  const names = new Set(variants);
  for (const [name, extra] of Object.entries(aliases)) {
    if (!variants.includes(norm(name))) continue;
    for (const alias of extra.map(norm).filter(Boolean)) names.add(alias);
  }
  return names;
}

function broadcastDate(title) {
  const match = /(?:^|\|)\s*(?:Прямой эфир\s+)?(\d{2})\.(\d{2})\.(\d{4}|\d{2})(?=\s*(?:\||$))/i.exec(title);
  if (!match) return null;
  const [, day, month, year] = match;
  return `${year.length === 2 ? `20${year}` : year}${month}${day}`;
}

export function matchStreams(match, home, away, streams) {
  if (match.cancelled || match.home.id == null || match.away.id == null) return [];
  const kickoff = Date.parse(match.utcTime);
  const moscowDate = ymdIn(kickoff, MOSCOW);
  return streams.filter((stream) => {
    if (!stream.teams || stream.status === 'failed' || (match.finished && stream.status === 'upcoming')) return false;
    const [a, b] = stream.teams;
    // Сравниваем целые варианты, а не отдельные слова: «Лос-Анджелес» не отличает два клуба.
    if (!(home.has(a) && away.has(b)) && !(home.has(b) && away.has(a))) return false;
    // AANBA может создать запись накануне; дата в заголовке важнее времени создания.
    // Повторные встречи той же пары не должны получить чужую запись.
    const date = broadcastDate(stream.title);
    return date ? date === moscowDate : Number.isFinite(stream.time)
      && stream.time >= kickoff - 12 * HOUR && stream.time <= kickoff + 6 * HOUR;
  }).sort(streamOrder).map(({ teams, doubles, ...stream }) => stream);
}
