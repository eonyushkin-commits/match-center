import { createCache } from '../../core/cache.mjs';
import { shiftDay } from '../../core/dates.mjs';
import { expect } from '../../core/shape.mjs';

const SCOREBOARD = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard';
const CANCELLED = new Set(['STATUS_CANCELED', 'STATUS_CANCELLED', 'STATUS_POSTPONED', 'STATUS_FORFEIT']);
const CUP_ROUNDS = [
  [/Group (?:Play|Stage)/i, 'Групповой этап'],
  [/Quarterfinals/i, 'Четвертьфинал'],
  [/Semifinals/i, 'Полуфинал'],
  [/Championship|Finals?/i, 'Финал'],
];
// Коды ESPN отличаются от названий раундов НБА: QTR/SEMI — полуфинал/финал конференции.
const PLAYOFF_ROUNDS = new Map([
  ['RD16', 'Первый раунд'],
  ['QTR', 'Полуфинал конференции'],
  ['SEMI', 'Финал конференции'],
  ['FINAL', 'Финал НБА'],
]);

function readMatch(event) {
  const game = event?.competitions?.[0];
  const type = (game?.status ?? event?.status)?.type;
  const utcTime = game?.date ?? event?.date;
  const id = Number(event?.id);
  expect(Number.isSafeInteger(id) && id > 0 && typeof utcTime === 'string' && Number.isFinite(Date.parse(utcTime))
    && ['pre', 'in', 'post'].includes(type?.state) && typeof type.name === 'string'
    && Array.isArray(game?.competitors), 'ESPN', 'у матча НБА нет номера, времени, статуса или команд');

  const cancelled = CANCELLED.has(type.name);
  const started = !cancelled && type.state !== 'pre';
  const finished = started && type.state === 'post';
  const status = game.status ?? event.status;
  const liveTime = status.period > 0 && !['STATUS_HALFTIME', 'STATUS_END_PERIOD'].includes(type.name)
    ? [status.period <= 4 ? `Q${status.period}` : `ОТ${status.period - 4}`, status.displayClock].filter(Boolean).join(' ')
    : type.shortDetail;
  const cup = game.notes?.find(({ headline }) => /^NBA Cup\b/i.test(headline))?.headline;
  const seasonType = event.season?.type;
  const stage = cup
    ? CUP_ROUNDS.find(([pattern]) => pattern.test(cup))?.[1] ?? null
    : seasonType === 3 ? PLAYOFF_ROUNDS.get(game.type?.abbreviation) ?? null : null;

  function side(homeAway) {
    const competitor = game.competitors.find((c) => c?.homeAway === homeAway);
    const team = competitor?.team;
    const teamId = Number(team?.id);
    // В сетке Кубка ESPN отдаёт «TBD» с временными ID -1/-2 до определения участников.
    if (team?.displayName === 'TBD' && teamId < 0)
      return { id: null, ids: [], name: 'Команда не определена', score: null, winner: false };
    expect(Number.isSafeInteger(teamId) && teamId > 0 && typeof team.displayName === 'string',
      'ESPN', `у матча НБА ${id} не указаны команды`);
    const score = competitor.score;
    return {
      id: teamId, ids: [teamId], name: team.displayName, shortName: team.name,
      abbreviation: team.abbreviation, logo: team.logo,
      score: started && /^\d+$/.test(score) ? Number(score) : null,
      winner: finished && competitor.winner === true,
    };
  }

  return {
    id, utcTime, stage, isCup: !!cup, seasonType,
    home: side('home'), away: side('away'),
    timeKnown: game.timeValid !== false,
    started, finished, cancelled, liveTime: started && !finished ? liveTime : null,
    reason: type.name === 'STATUS_POSTPONED' ? 'Перенесён' : cancelled ? 'Отменён' : finished ? 'Оконч.' : null,
  };
}

export function createEspn(fetchImpl) {
  const cache = createCache();
  const health = { name: 'НБА', okAt: null, errorAt: null, error: null };
  const board = (date) => cache.get(date, 45e3, async () => {
    try {
      const response = await fetchImpl(`${SCOREBOARD}?dates=${date}`, { signal: AbortSignal.timeout(15e3) });
      if (!response.ok) throw new Error(`ESPN ответил ${response.status}`);
      const data = await response.json();
      expect(Array.isArray(data?.events), 'ESPN', 'в табло НБА нет списка events');
      const matches = data.events.map(readMatch);
      health.okAt = Date.now();
      return { matches };
    } catch (error) {
      Object.assign(health, { errorAt: Date.now(), error: error.message });
      throw error;
    }
  });

  return {
    async day(date) {
      // ESPN группирует по американской дате и не принимает диапазон для этого табло.
      // Соседние даты нужны для перевода в часовой пояс пользователя и для ночного лайва.
      const dates = [date, shiftDay(date, -1), shiftDay(date, 1)];
      const results = await Promise.allSettled(dates.map(board));
      const boards = results.flatMap((r) => r.status === 'fulfilled' ? [r.value] : []);
      if (!boards.length) throw results[0].reason;
      const matches = new Map();
      // Дубли: сначала более свежий ответ; при равной свежести — табло запрошенного дня.
      const ordered = [...boards].sort((a, b) => Number(!!a.stale) - Number(!!b.stale) || b.fetchedAt - a.fetchedAt);
      for (const { matches: entries } of ordered)
        for (const match of entries) if (!matches.has(match.id)) matches.set(match.id, match);

      const staleBoards = boards.map((b) => b.stale).filter(Boolean);
      const stale = staleBoards.length === boards.length ? staleBoards.find((s) => s.format) ?? staleBoards[0] : null;
      const warnings = results.flatMap((r, i) => {
        if (r.status === 'rejected') return [`ESPN НБА (${dates[i]}) — ${r.reason.message}`];
        if (!stale && r.value.stale) return [`ESPN НБА (${dates[i]}) — показаны прежние данные. ${r.value.stale.message}`];
        return [];
      });
      return { matches: [...matches.values()], fetchedAt: Math.min(...boards.map((b) => b.fetchedAt)), stale, warnings };
    },
    refresh: () => cache.expire(),
    health: () => health.okAt || health.errorAt ? [{ ...health }] : [],
  };
}
