// Подставная сеть для проверок в приложении: расписание и VK отвечают заранее известным днём.
// Три матча итогового турнира WTA сегодня (по часам компьютера):
//   101 — идёт, два эфира на разных каналах;
//   102 — завершён, есть запись;
//   103 — ещё не начался, эфиров нет.
// И три матча Премьер-лиги: 201 — идёт (эфир на футбольном канале), 202 — завершён, 203 — впереди.
const HOUR = 3600e3;
const MIN = 60e3;
const PLAYERS = {
  9820: 'Mirra Andreeva', 8017: 'Diana Shnaider', 3038: 'Aryna Sabalenka', 1797: 'Elina Svitolina', 3626: 'Coco Gauff', 2113: 'Jessica Pegula',
};
const VK_TOKEN_DELAY_MS = 3000; // первое чтение каналов тянется: эфиры должны прийти на страницу сами, после расписания

function create(now = Date.now()) {
  // время матчей — от полудня сегодняшнего дня: расписание не зависит от того, в котором часу идёт проверка
  const noon = new Date(now).setHours(12, 0, 0, 0);
  const kickoff = { 101: noon, 102: noon - 3 * HOUR, 103: noon + 3 * HOUR, 201: noon, 202: noon - 3 * HOUR, 203: noon + 3 * HOUR };
  const side = (id, order, games) => ({
    id: String(id), order,
    athlete: { displayName: PLAYERS[id], shortName: `${PLAYERS[id][0]}. ${PLAYERS[id].split(' ')[1]}`, flag: { href: 'https://a.espncdn.com/i/teamlogos/countries/500/xx.png' } },
    linescores: games.map((value) => ({ value })),
  });
  const match = (id, state, name, home, away) => ({
    id: String(id), date: new Date(kickoff[id]).toISOString(), timeValid: true,
    status: { period: home.linescores.length, type: { state, name, detail: 'x' } },
    round: { displayName: 'Group Stage' }, venue: { court: 'Center Court' },
    competitors: [home, away],
  });
  const board = { events: [{ id: '382-2026', name: 'WTA Finals', groupings: [{ grouping: { slug: 'womens-singles' }, competitions: [
    match(101, 'in', 'STATUS_IN_PROGRESS', side(9820, 1, [6, 2]), side(8017, 2, [4, 1])),
    match(102, 'post', 'STATUS_FINAL', { ...side(3038, 1, [6, 6]), winner: true }, { ...side(1797, 2, [3, 4]), winner: false }),
    match(103, 'pre', 'STATUS_SCHEDULED', side(3626, 1, []), side(2113, 2, [])),
  ] }] }] };

  const club = (homeAway, id, displayName, score) => ({ homeAway, team: { id, displayName }, score });
  const soccer = (id, state, shortDetail, home, away) => ({
    id: String(id), date: new Date(kickoff[id]).toISOString(),
    competitions: [{ competitors: [home, away], status: { type: { state, shortDetail } } }],
  });
  const footballBoard = { events: [
    soccer(201, 'in', '31’', club('home', '359', 'Arsenal', '1'), club('away', '363', 'Chelsea', '0')),
    soccer(202, 'post', 'FT', club('home', '364', 'Liverpool', '2'), club('away', '368', 'Everton', '1')),
    soccer(203, 'pre', '', club('home', '370', 'Fulham'), club('away', '337', 'Brentford')),
  ] };
  const fnl = {
    leagueId: 100, matchId: 7324, date: new Date(noon - 2 * HOUR).toISOString(),
    home: { id: 267, title: 'Спартак Кострома', score: 2 },
    guest: { id: 20, title: 'СКА-Хабаровск', score: 1 },
    tour: { number: 21 }, status: 'FINISHED',
  };
  const fotmob = {
    '/api/data/allLeagues': { international: [{ ccode: 'INT', localizedName: 'Международный', leagues: [{ id: 42, localizedName: 'Лига Чемпионов' }] }], countries: [{ ccode: 'RUS', localizedName: 'Россия', leagues: [{ id: 338, localizedName: 'ФНЛ' }] }] },
    '/api/translationmapping': { Participants: { 359: 'Арсенал', 363: 'Челси', 364: 'Ливерпуль', 368: 'Эвертон', 370: 'Фулхэм', 337: 'Брентфорд', 267: 'Спартак Кострома', 20: 'СКА-Хабаровск' }, TournamentTemplates: { 47: 'Премьер-лига', 338: 'ФНЛ' }, CountryCodes: { ENG: 'Англия', RUS: 'Россия' } },
  };
  const footballFotmob = { leagues: [
    { id: 47, name: 'Premier League', ccode: 'ENG', matches: [
      { id: -201, tournamentStage: '14', home: { id: 359, name: 'Арсенал', score: 1 }, away: { id: 363, name: 'Челси', score: 0 }, status: { utcTime: new Date(kickoff[201]).toISOString(), started: true, finished: false, cancelled: false, liveTime: { short: '31’' } } },
      { id: -202, tournamentStage: '14', home: { id: 364, name: 'Ливерпуль', score: 2 }, away: { id: 368, name: 'Эвертон', score: 1 }, status: { utcTime: new Date(kickoff[202]).toISOString(), started: true, finished: true, cancelled: false, reason: { short: 'FT' } } },
      { id: -203, tournamentStage: '14', home: { id: 370, name: 'Фулхэм', score: null }, away: { id: 337, name: 'Брентфорд', score: null }, status: { utcTime: new Date(kickoff[203]).toISOString(), started: false, finished: false, cancelled: false } },
    ] },
    { id: 338, name: 'ФНЛ', ccode: 'RUS', matches: [
      { id: -1000000007324, tournamentStage: '21', home: { id: 267, name: 'Спартак Кострома', score: 2 }, away: { id: 20, name: 'СКА-Хабаровск', score: 1 }, status: { utcTime: new Date(kickoff[202]).toISOString(), started: true, finished: true, cancelled: false, reason: { short: 'FT' } } },
    ] },
  ] };

  const sec = (ms) => Math.floor(ms / 1000);
  const video = (owner, id, title, o) => ({ owner_id: -owner, id, title, date: sec(noon - 60 * MIN), player: `https://vkvideo.ru/video_ext.php?oid=-${owner}&id=${id}&hash=smoke`, ...o });
  const videos = {
    tennisprimesport: [
      video(1, 1, 'Мирра Андреева - Диана Шнайдер | Комментатор', { live_status: 'started', date: sec(kickoff[101] - 20 * MIN), spectators: 1200 }),
      video(1, 2, 'Арина Соболенко - Элина Свитолина | Комментатор', { live_status: 'postlive', date: sec(kickoff[102] - 10 * MIN), duration: 9000 }),
    ],
    sportcast_tennis: [video(2, 1, 'Мирра Андреева – Диана Шнайдер / Итоговый турнир WTA / Групповой этап', { live_status: 'started', date: sec(kickoff[101] - 5 * MIN), spectators: 300 })],
  };
  videos.englishaccent = [video(5, 1, 'Арсенал — Челси | АПЛ', { live_status: 'started', date: sec(kickoff[201] - 20 * MIN), spectators: 800 })];
  const other = [video(9, 9, 'Обзор дня', { live_status: 'postlive' })]; // без игроков — в эфиры не попадёт

  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  let tokenAsked = false;

  // канал завёл эфир к матчу 103 уже после запуска приложения
  fetch.addStream = (channel, owner) => {
    (videos[channel] ||= []).push(video(owner, 3, 'Коко Гауфф — Джессика Пегула | WTA Finals', { live_status: 'upcoming', date: sec(kickoff[103]) }));
  };
  fetch.asked = []; // куда приложение ходило: адрес или «vk:канал»
  return fetch;

  async function fetch(url, init = {}) {
    const u = new URL(String(url));
    fetch.asked.push(u.hostname === 'api.vkvideo.ru' ? `vk:${/@([\w.-]+)\/lives/.exec(new URLSearchParams(init.body).get('url'))?.[1]}` : u.hostname);
    if (u.hostname === 'site.api.espn.com') {
      const tour = /\/tennis\/(\w+)\/scoreboard$/.exec(u.pathname)?.[1];
      if (tour) return json(tour === 'wta' ? board : { events: [] });
      if (u.pathname.includes('/soccer/')) return json(u.pathname.endsWith('/eng.1/scoreboard') ? footballBoard : { events: [] });
    }
    if (u.hostname === 'tv.fnl.pro' && u.pathname === '/calendar') {
      const initialWeek = u.searchParams.get('date');
      const row = `1a:${JSON.stringify(['$', '$L2d', null, { initialWeek, initial: { days: [{ matches: [fnl] }] } }])}\n`;
      return new Response(`<script>self.__next_f.push(${JSON.stringify([1, row])})</script>`);
    }
    if (u.hostname === 'www.fotmob.com' && u.pathname === '/api/data/matches') {
      fetch.asked.push('fotmob:day');
      return json(footballFotmob);
    }
    if (u.hostname === 'www.fotmob.com' && fotmob[u.pathname]) return json(fotmob[u.pathname]);
    if (u.hostname === 'login.vk.ru') {
      if (!tokenAsked) await new Promise((r) => setTimeout(r, VK_TOKEN_DELAY_MS));
      tokenAsked = true;
      return json({ data: { access_token: 'smoke', expired_at: sec(Date.now()) + 3600 } });
    }
    if (u.hostname === 'api.vkvideo.ru' && u.pathname.endsWith('/catalog.getVideo')) {
      const channel = /@([\w.-]+)\/lives/.exec(new URLSearchParams(init.body).get('url'))?.[1];
      return json({ response: { videos: videos[channel] || other } });
    }
    return new Response('{}', { status: 404 });
  }
}

module.exports = { create };
