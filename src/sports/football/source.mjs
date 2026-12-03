// Расписание FotMob. Одинаковые запросы, пришедшие одновременно, объединяются; при сбое сети
// отдаются последние полученные данные с пометкой stale: { message, format }, а не ошибка
// (см. core/cache.mjs). Форма каждого ответа проверяется на входе: см. core/shape.mjs.
import { createCache } from '../../core/cache.mjs';
import { expect, isObject } from '../../core/shape.mjs';
import { createHash } from 'node:crypto';

const need = (ok, what) => expect(ok, 'FotMob', what);
const FOTMOB = 'https://www.fotmob.com';
const initialAuth = {
  foo: 'production:9b6849a4c9fa5ef19091f4105717770b5bf48748',
  buildTime: '1796312866257',
  salt: '446ec1996a129d75e5b7d5377d0ef13c00a40488431f14a5e2d6640272c3f65d',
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
  const app = html.match(/src="([^"']*_app-[^"']+\.js)"/i)?.[1];
  need(app, 'на странице не найден _app-бандл');
  const bundle = await fetchImpl(new URL(app, FOTMOB).href);
  if (!bundle.ok) throw new Error(`FotMob ответил ${bundle.status}`);
  const js = await bundle.text();
  const values = js.match(/foo:"(production:[0-9a-f]+)",buildTime:"([^"]+)"/i);
  const secret = js.match(/JSON\.stringify\([^)]*\)([0-9a-f]{64})/i);
  need(values && secret, 'в _app-бандле не найдены значения подписи');
  return { foo: values[1], buildTime: values[2], salt: secret[1] };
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
