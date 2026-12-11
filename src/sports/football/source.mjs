// Расписание FotMob. Одинаковые запросы, пришедшие одновременно, объединяются; при сбое сети
// отдаются последние полученные данные с пометкой stale: { message, format }, а не ошибка
// (см. core/cache.mjs). Форма каждого ответа проверяется на входе: см. core/shape.mjs.
import { createCache } from '../../core/cache.mjs';
import { expect, isObject } from '../../core/shape.mjs';
import { createHash } from 'node:crypto';

const need = (ok, what) => expect(ok, 'FotMob', what);
const FOTMOB = 'https://www.fotmob.com';
const initialAuth = {
  // FotMob rotated the client constants on 11.12.2026. Keep these values as
  // the fast path, then refresh them from the current app chunk after 401.
  foo: 'production:12e0674bca18c962a5de820f7cd742ffe27ff975',
  buildTime: '1796979466816',
  salt: '9a1cd6f1cb9a4f0e15dcec60c1e9276173bf331d861587e46a83b300940618b5',
};

const relativeUrl = (url) => {
  const parsed = new URL(url, FOTMOB);
  return parsed.pathname + parsed.search;
};

function xmas(path, auth) {
  const body = { url: path, code: Date.now(), foo: auth.foo, buildTime: auth.buildTime };
  const signature = createHash('md5').update(JSON.stringify(body) + auth.salt).digest('hex').toUpperCase();
  return Buffer.from(JSON.stringify({ body, signature }), 'utf8').toString('base64');
}

async function authFromBundle(fetchImpl) {
  const home = await fetchImpl(`${FOTMOB}/`);
  if (!home.ok) throw new Error(`FotMob ответил ${home.status}`);
  const html = await home.text();
  const app = html.match(/(?:src|href)=["']([^"']*(?:_app|app)[^"']+\.js(?:\?[^"']*)?)["']/i)?.[1];
  need(app, 'на странице не найден _app-бандл');
  const bundle = await fetchImpl(new URL(app, FOTMOB).href);
  if (!bundle.ok) throw new Error(`FotMob ответил ${bundle.status}`);
  const js = await bundle.text();
  // Minification changed several times recently. The values are stable, while
  // whitespace, property order and the expression around the salt are not.
  const foo = js.match(/production:[0-9a-f]{40}/i)?.[0];
  const buildTime = js.match(/buildTime\s*[:=]\s*["'](\d{10,})["']/i)?.[1];
  const salt = js.match(/JSON\.stringify\([^)]*\)\s*\+\s*["']([0-9a-f]{64})["']/i)?.[1]
    || js.match(/(?:salt|secret)\s*[:=]\s*["']([0-9a-f]{64})["']/i)?.[1];
  need(foo && buildTime && salt, 'в _app-бандле не найдены значения подписи');
  return { foo, buildTime, salt };
}

export function createFotmob(fetchImpl = fetch) {
  const cache = createCache();
  let auth = { ...initialAuth };
  let authRefresh = null;
  // для диагностики: что спрашивали → { okAt, errorAt, error } — время настоящих ответов FotMob, а не чтений кэша
  const health = new Map();
  const note = (what, patch) => health.set(what, { okAt: null, errorAt: null, error: null, ...health.get(what), ...patch });

  async function signedFetch(url) {
    const path = relativeUrl(url);
    let response = await fetchImpl(url, {
      signal: AbortSignal.timeout(15e3),
      headers: { 'x-mas': xmas(path, auth) },
    });
    const rejected = response.status === 401 ? response.headers.get('x-mas-rejected') : null;
    if (rejected && !authRefresh) {
      authRefresh = authFromBundle(fetchImpl).then((next) => { auth = next; return next; }).finally(() => { authRefresh = null; });
    }
    if (rejected) {
      await authRefresh;
      response = await fetchImpl(url, {
        signal: AbortSignal.timeout(15e3),
        headers: { 'x-mas': xmas(path, auth) },
      });
    }
    return response;
  }

  // check(j) проверяет форму ответа и может вернуть исправленный ответ
  async function getJson(what, url, check) {
    try {
      const r = await signedFetch(url);
      if (!r.ok) throw new Error(`FotMob ответил ${r.status}`);
      const j = await r.json();
      const checked = check(j) ?? j;
      note(what, { okAt: Date.now() });
      return checked;
    } catch (e) {
      note(what, { errorAt: Date.now(), error: e.message });
      throw e;
    }
  }

  return {
    health: () => [...health].map(([what, h]) => ({ what, ...h })),
    // русские названия команд, турниров и стран
    names: () => cache.get('ru', 24 * 3600e3, () => getJson('названия', 'https://www.fotmob.com/api/translationmapping?locale=ru',
      (j) => need(isObject(j?.Participants), 'в названиях нет словаря Participants'))),
    // все матчи дня date (ГГГГММДД) в часовом поясе tz: { leagues: [{ id, matches }], stale, fetchedAt }
    day: (date, tz) => cache.get(`day:${date}:${tz}`, 45e3, () =>
      getJson('расписание', `https://www.fotmob.com/api/data/matches?date=${date}&timezone=${encodeURIComponent(tz)}`, (j) => {
        if (j === null) return { leagues: [] }; // так FotMob отвечает на день за пределами своего расписания
        return need(Array.isArray(j?.leagues), 'в расписании нет списка leagues');
      })),
    // все турниры с русскими названиями — для турниров, добавленных в настройках по номеру
    leagues: () => cache.get('leagues', 24 * 3600e3, () => getJson('турниры', 'https://www.fotmob.com/api/data/allLeagues?locale=ru',
      (j) => need(Array.isArray(j?.countries) && Array.isArray(j?.international), 'в справочнике турниров нет списков countries и international'))),
    // «Обновить» по кнопке: расписание спросим заново, не дожидаясь срока. Полученное раньше
    // остаётся — его покажем, если FotMob не ответит.
    refresh() {
      cache.expire((key) => key.startsWith('day:'));
    },
  };
}
