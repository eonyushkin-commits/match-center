import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from '../src/core/settings.mjs';
import nba from '../src/sports/nba/index.mjs';

const TZ = 'Europe/Moscow';
const NOW = Date.parse('2026-12-04T12:00Z');
const SETTINGS = resolve({}, nba);

function event(id, date, state, name, extra = {}) {
  const team = (id, name, abbreviation, homeAway, score) => ({
    homeAway, score, team: { id, displayName: name, abbreviation },
  });
  return {
    id: String(id), date, season: { type: 2 },
    competitions: [{
      status: { period: 5, displayClock: '1:21', type: { state, name } },
      competitors: [
        team('27', 'Washington Wizards', 'WSH', 'away', '121'),
        team('14', 'Miami Heat', 'MIA', 'home', '125'),
      ],
      ...extra,
    }],
  };
}

function output(data, snapshot = { streams: [] }, settings = SETTINGS, tz = TZ) {
  return nba.buildDay({ data, date: '20261204', tz, settings, snapshot, now: NOW });
}

test('НБА: ESPN по соседним датам, местный день, ночной лайв, статусы и кэш', async () => {
  const end = event(1, '2026-12-04T00:30Z', 'post', 'STATUS_FINAL');
  const live = event(2, '2026-12-03T20:30Z', 'in', 'STATUS_IN_PROGRESS');
  const scheduled = event(3, '2026-12-04T21:30Z', 'pre', 'STATUS_SCHEDULED', { timeValid: false });
  const postponed = event(4, '2026-12-04T02:30Z', 'post', 'STATUS_POSTPONED');
  const cup = event(5, '2026-12-04T05:00Z', 'pre', 'STATUS_SCHEDULED', {
    timeValid: false, notes: [{ headline: 'NBA Cup - Semifinals - May be played on Dec. 9' }],
    competitors: [
      { homeAway: 'home', team: { id: '-1', displayName: 'TBD' } },
      { homeAway: 'away', team: { id: '-2', displayName: 'TBD' } },
    ],
  });
  const days = { 20261203: [end, live, postponed], 20261204: [end, scheduled, cup], 20261205: [] };
  const asked = [];
  let bad = null;
  const source = nba.createSource({ nodeFetch: async (url) => {
    const request = new URL(url);
    assert.equal(request.pathname, '/apis/site/v2/sports/basketball/nba/scoreboard');
    const date = request.searchParams.get('dates');
    asked.push(date);
    return Response.json(bad === date ? {} : { events: days[date] });
  } });
  const data = await source.day('20261204');
  const { leagues } = output(data);
  const matches = leagues.flatMap((league) => league.matches);
  assert.deepEqual(asked.sort(), ['20261203', '20261204', '20261205']);
  assert.deepEqual(leagues.map(({ name, matches }) => [name, matches.map((m) => m.id)]),
    [['НБА · Регулярный сезон', [2, 1, 4]], ['Кубок НБА', [5]]], 'дубли и соседний местный день исключены');
  assert.deepEqual(matches.map((m) => [m.home.score, m.liveTime, m.reason]),
    [[125, 'ОТ1 1:21', null], [125, null, 'Оконч.'], [null, null, 'Перенесён'], [null, null, null]]);
  const semifinal = matches.at(-1);
  assert.deepEqual([semifinal.stage, semifinal.home.id, semifinal.away.ids, semifinal.timeKnown],
    ['Полуфинал', null, [], false]);
  assert.deepEqual(output({ ...data, matches: data.matches.filter(({ isCup }) => isCup) }).leagues.map(({ name }) => name), ['Кубок НБА']);
  const next = output(data, undefined, SETTINGS, 'America/New_York').leagues[0].matches.find(({ id }) => id === 3);
  assert.deepEqual([next.id, next.timeKnown, next.home.score], [3, false, null]);
  await source.day('20261204');
  assert.equal(asked.length, 3);

  bad = '20261203';
  source.refresh();
  const partial = await source.day('20261204');
  assert.deepEqual(output(partial).leagues.flatMap((league) => league.matches.map((m) => m.id)), [2, 1, 4, 5]);
  assert.match(partial.warnings[0], /20261203.*показаны прежние данные.*формат/);
  assert.equal(partial.stale, null);
});

test('НБА: плей-офф с раундом и без него, плей-ин не попадает в плей-офф', async () => {
  const date = '2026-12-04T00:30Z';
  const events = [
    { ...event(1, date, 'post', 'STATUS_FINAL', { type: { abbreviation: 'SEMI' } }), season: { type: 3 } },
    { ...event(2, date, 'post', 'STATUS_FINAL'), season: { type: 3 } },
    { ...event(3, date, 'post', 'STATUS_FINAL'), season: { type: 5 } },
  ];
  const source = nba.createSource({ nodeFetch: async () => Response.json({ events }) });
  const day = output(await source.day('20261204'));
  assert.deepEqual(day.leagues.map(({ name, matches }) => [name, matches.map(({ id, stage }) => [id, stage])]),
    [['НБА', [[3, null]]], ['Плей-офф НБА', [[1, 'Финал конференции'], [2, null]]]]);
});

test('НБА: обе записи матча, переставленные команды, дата заголовка и избранное', async () => {
  const date = '2026-12-04T00:30Z';
  const source = nba.createSource({ nodeFetch: async () => Response.json({
    events: [event(1, date, 'post', 'STATUS_FINAL')],
  }) });
  const data = await source.day('20261204');
  const stream = (title, status = 'finished', time = Date.parse('2026-12-03T09:48Z')) =>
    ({ title, status, time, teams: nba.parseTitle(title)?.teams });
  const a = stream('НБА 26/27: Вашингтон - Майами | Прямой эфир 04.12.26 | AANBA | ААНБА');
  const b = stream('Майами — Вашингтон | Сезон НБА 2026/27 | 04.12.2026 | Взял Мяч', 'finished', Date.parse(date));
  const other = [
    stream('Вашингтон - Майами | 03.12.2026', 'finished', Date.parse(date)),
    stream('Майами — Вашингтон | Сезон NCAA 2026/27 | 04.12.2026'),
    stream('Майами — Вашингтон | 04.12.2026', 'upcoming'),
    stream('Майами — Чикаго | 04.12.2026'),
    stream('Майами — Вашингтон', 'finished', null),
  ];
  assert.equal(nba.parseTitle(other[1].title), null);
  const settings = { ...SETTINGS, favorites: [{ id: 27 }], favoriteMatches: [{ id: 1 }] };
  const [regular] = output(data, { streams: [b, ...other, a] }, settings).leagues;
  const [match] = regular.matches;
  assert.deepEqual([match.home.name, match.away.name, match.favorite, match.remind],
    ['Майами Хит', 'Вашингтон Уизардс', true, true]);
  assert.deepEqual(match.streams.map(({ title }) => title), [a.title, b.title]);
});
