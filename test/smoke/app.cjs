// Проверки в настоящем приложении: главный процесс как есть, сеть подставная, профиль временный.
// Запуск: npm run smoke (scripts/smoke.mjs передаёт --user-data-dir и --smoke-out).
const { app, BrowserWindow, nativeImage, net, session, shell } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { create: fakeNet } = require('./fake-net.cjs');
const playerHtml = require('./vk-player.cjs');
const networkFetch = net.fetch.bind(net);

const OUT = app.commandLine.getSwitchValue('smoke-out');
const results = [];
const save = (extra = {}) => fs.writeFileSync(OUT, JSON.stringify({ results, ...extra }, null, 1));

const external = []; // что приложение хотело открыть в браузере
shell.openExternal = async (url) => { external.push(url); };
const fake = fakeNet();
net.fetch = fake;
globalThis.fetch = fake; // ESPN приложение спрашивает встроенным fetch Node.js
// окно, закрытое другими окнами, Chromium считает скрытым — проверкам это мешает
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
// подсказку про трей не показываем — это настоящее уведомление Windows
fs.mkdirSync(app.getPath('userData'), { recursive: true });
fs.writeFileSync(path.join(app.getPath('userData'), 'settings.json'), JSON.stringify({ version: 2, ui: { trayHintShown: true }, sports: {} }));
require('../../src/electron/main.cjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const js = (w, code) => w.webContents.executeJavaScript(`(async () => (${code}))()`);
async function until(what, check, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await check()) return;
  throw new Error(`не дождались: ${what}`);
}
async function step(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (e) {
    results.push({ name, ok: false, error: e.stack || e.message });
  }
  save();
}

app.on('quit', () => save({ quit: true }));
app.whenReady().then(async () => {
  session.fromPartition('matchcenter').protocol.handle('https', (request) => {
    const url = new URL(request.url);
    if (url.hostname === 'vkvideo.ru' && url.pathname === '/video_ext.php') {
      return new Response(playerHtml, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    return networkFetch(request, { bypassCustomProtocolHandlers: true });
  });
  // сколько раз страница подписывалась на ленту
  let subscriptions = 0;
  session.fromPartition('matchcenter').webRequest.onBeforeRequest((d, cb) => {
    if (d.url.includes('/api/events')) subscriptions++;
    cb({});
  });
  let win;
  await until('главное окно', () => (win = BrowserWindow.getAllWindows()[0]) && !win.webContents.isLoading() && win.webContents.getURL().startsWith('http'));
  const page = (code) => js(win, code);
  const on = (code, what, ms) => until(what || code, () => page(code), ms);
  const click = (selector) => page(`document.querySelector(${JSON.stringify(selector)}).click(), true`);
  const players = () => BrowserWindow.getAllWindows().filter((w) => w !== win);
  const audioReady = (w, muted) => until('начальная громкость плеера', async () =>
    !w.webContents.isAudioMuted() && await js(w, `window.playerState?.volume === 0.5 && window.playerState?.muted === ${muted}`));
  const frame = (w = win) => js(w, `document.querySelector('iframe')?.src ?? null`);

  await step('запуск в трей: окно скрыто, страница не подписана на ленту', async () => {
    await sleep(1500);
    assert.equal(win.isVisible(), false);
    assert.equal(await page('document.hidden'), true);
    assert.equal(subscriptions, 0);
  });

  await step('значок приложения: PNG/ICO читаются, углы прозрачные, изображение трея не пустое', async () => {
    const png = nativeImage.createFromPath(path.join(__dirname, '../../src/assets/icon.png'));
    const ico = nativeImage.createFromPath(path.join(__dirname, '../../src/assets/icon.ico'));
    assert.equal(png.isEmpty(), false);
    assert.deepEqual(png.getSize(), { width: 512, height: 512 });
    const bitmap = png.toBitmap(); // BGRA
    const alpha = (x, y) => bitmap[(y * 512 + x) * 4 + 3];
    for (const [x, y] of [[0, 0], [511, 0], [0, 511], [511, 511]]) assert.equal(alpha(x, y), 0);
    assert.ok(alpha(256, 256) >= 250, 'содержимое значка остаётся непрозрачным с допуском на обработку alpha');
    assert.equal(ico.isEmpty(), false);
    assert.equal(png.resize({ width: 16, height: 16 }).isEmpty(), false);
  });

  await step('показ окна: расписание загружено, идущий матч — в блоке «Идут сейчас»', async () => {
    win.showInactive();
    await on(`document.querySelectorAll('[data-key^="m:"]').length === 3`, 'три матча в списке');
    assert.equal(subscriptions, 1);
    // каналы дочитываются позже расписания: эфиры появляются сами, без запроса со страницы
    await on(`/эфиров/.test(document.querySelector('#status-text').textContent)`, 'статус каналов');
    await on(`!!document.querySelector('[data-key="m:101"] .stream[data-play]')`, 'эфиры у матча');
    assert.ok(await page(`!!document.querySelector('[data-key="live"] [data-key="live:101"]')`));
    assert.equal(await page(`document.querySelector('[data-key="m:101"] .name').textContent`), 'Mirra Andreeva');
    assert.equal(await page(`[...document.querySelectorAll('[data-key="m:101"] .team:first-child .set')].map((n) => n.textContent).join(' ')`), '6 2');
    // время последнего ответа ESPN — в подвале, без пометки «не обновляется»
    assert.match(await page(`document.querySelector('#foot').textContent`), /счёт ESPN от \d\d:\d\d ·/);
  });

  await step('полоса дат: сегодня отмечено независимо от выбранного дня', async () => {
    assert.equal(await page(`document.querySelectorAll('#dates [aria-current="date"]').length`), 1);
    assert.equal(await page(`document.querySelector('#dates .today').getAttribute('aria-pressed')`), 'true');
    await click('#dates button[data-date]:not(.shift):not(.today)');
    assert.equal(await page(`document.querySelector('#dates .today').getAttribute('aria-current')`), 'date');
    assert.equal(await page(`document.querySelector('#dates .today').getAttribute('aria-pressed')`), 'false');
    assert.equal(await page(`!!document.querySelector('#dates .on:not(.today)')`), true);
    await click('#dates .today');
    await on(`!!document.querySelector('[data-key="m:101"]')`, 'возврат к сегодняшним матчам');
    assert.equal(await page(`document.querySelector('#dates .today').getAttribute('aria-pressed')`), 'true');
  });

  // каналы перечитываются раз в минуту, так что за несколько секунд новый эфир покажет только кнопка
  const streamsOf103 = (n) => on(`document.querySelectorAll('[data-key="m:103"] .stream[data-play]').length === ${n}`, `эфиров у матча 103: ${n}`, 6000);

  await step('кнопка ↻: каналы перечитываются, новый эфир появляется сразу', async () => {
    fake.addStream('tennisprimesport', 1);
    fake.addStream('sportcast_tennis', 2);
    await click('#refresh');
    await streamsOf103(2);
    await on(`!document.querySelector('#refresh').classList.contains('spin')`, 'значок перестал крутиться');
  });

  await step('эфир открывается напрямую в защищённом окне VK', async () => {
    for (const src of ['https://example.com/video_ext.php', 'http://vkvideo.ru/video_ext.php', 'https://vkvideo.ru/other']) {
      await page(`window.mc.openPlayer({src:${JSON.stringify(src)}})`);
    }
    assert.equal(players().length, 0, 'IPC отклоняет посторонние адреса');
    await click('[data-key="live:101"] .stream[data-play]');
    await until('окно эфира', () => players().length === 1 && players()[0].webContents.getURL().includes('video_ext.php'));
    const child = players()[0];
    assert.match(child.webContents.getURL(), /oid=-1&id=1&/);
    assert.equal(child.isAlwaysOnTop(), true);
    const prefs = child.webContents.getLastWebPreferences();
    assert.equal(prefs.nodeIntegration, false);
    assert.equal(prefs.contextIsolation, true);
    assert.equal(prefs.sandbox, true);
    assert.equal(child.webContents.session.isSpellCheckerEnabled(), false);
    assert.equal(await js(child, `localStorage.getItem('vk_player_preferred_default_quality_settings')`), '{"type":"high_quality"}');
    assert.equal(await js(child, 'window.qualityAtStart'), '{"type":"high_quality"}', 'настройка записана до скриптов плеера');
    assert.equal(await js(child, 'typeof require + typeof process'), 'undefinedundefined');
    assert.equal(new URL(child.webContents.getURL()).searchParams.get('mute'), '0');
    assert.equal(new URL(child.webContents.getURL()).searchParams.get('js_api'), '1');
    await audioReady(child, false);
    // Инициализация не должна сбрасывать последующие ручные изменения.
    await js(child, `window.postMessage({method:'set_volume',volume:0.2},location.origin), true`);
    await sleep(350);
    assert.equal(await js(child, 'window.playerState.volume'), 0.2);
    assert.equal(await frame(), null);
  });
  await step('запись открывается вторым самостоятельным плеером', async () => {
    await click('[data-key="m:102"] .stream[data-play]');
    await until('два окна', () => players().length === 2 && players().some(w => /id=2&/.test(w.webContents.getURL())));
    const second = players().find(w => /id=2&/.test(w.webContents.getURL()));
    await audioReady(second, true);
    assert.equal(new URL(second.webContents.getURL()).searchParams.get('mute'), '1');
    await click('[data-key="m:102"] .stream[data-play]');
    await until('три окна', () => players().length === 3 && players().filter(w => /id=2&/.test(w.webContents.getURL())).length === 2);
    const third = players().find(w => w !== second && /id=2&/.test(w.webContents.getURL()));
    await audioReady(third, true);
    await js(second, `window.postMessage({method:'unmute'},location.origin), true`);
    await sleep(350);
    assert.equal(await js(second, 'window.playerState.muted'), false, 'звук можно включить в VK');
    assert.equal(await js(third, 'window.playerState.muted'), true, 'третье окно остаётся без звука');
    assert.equal(await js(players().find(w => w !== second && w !== third), 'window.playerState.volume'), 0.2);
    for (const w of players()) if (/id=2&/.test(w.webContents.getURL())) w.close();
    await until('осталось окно эфира', () => players().length === 1);
    assert.equal(await frame(), null);
  });

  await step('после закрытия всех плееров новое окно снова со звуком 50%', async () => {
    for (const w of players()) w.close();
    await until('все плееры закрыты', () => players().length === 0);
    await click('[data-key="live:101"] .stream[data-play]');
    await until('новое первое окно', () => players().length === 1);
    await audioReady(players()[0], false);
  });

  await step('окна не уходят на чужой сайт: такая ссылка открывается в браузере', async () => {
    const child = players()[0];
    const before = child.webContents.getURL();
    await js(child, `location.href = 'https://vkvideo.ru/@tennis_bolshe', true`);
    await js(win, `location.href = 'https://example.com/', true`);
    await until('ссылки ушли в браузер', () => external.includes('https://vkvideo.ru/@tennis_bolshe') && external.includes('https://example.com/'));
    assert.equal(child.webContents.getURL(), before);
    assert.ok(win.webContents.getURL().startsWith('http://127.0.0.1:'));
  });

  await step('переключатель: футбол — расписание FotMob и эфиры футбольных каналов, свои настройки; обратно — теннис', async () => {
    assert.deepEqual(await page(`[...document.querySelectorAll('#sports [data-sport]')].map((b) => b.textContent + (b.classList.contains('on') ? '*' : ''))`), ['Теннис*', 'Футбол', 'НБА']);
    assert.equal(await page('document.title'), 'Матч-центр | Теннис');
    assert.ok(!fake.asked.includes('www.fotmob.com') && !fake.asked.includes('vk:englishaccent'), 'пока открыт теннис, футбол не спрашиваем');
    await click('#sports [data-sport="football"]');
    await on(`document.querySelectorAll('[data-key^="m:"]').length === 4 && !!document.querySelector('[data-key="m:-201"]')`, 'три матча АПЛ и матч ФНЛ');
    assert.equal(await page('document.title'), 'Матч-центр | Футбол');
    assert.equal(await page(`document.querySelector('[data-key="m:-201"] .name').textContent`), 'Арсенал');
    assert.deepEqual(await page(`[...document.querySelectorAll('[data-key="m:-201"] .score')].map((n) => n.textContent)`), ['1', '0']);
    assert.equal(await page(`document.querySelector('[data-key="m:-201"] .when').textContent`), '31’');
    assert.match(await page(`document.querySelector('[data-key="lg:47"] .lhead').textContent`), /Премьер-лига.*Англия/);
    assert.match(await page(`document.querySelector('[data-key="lg:338"] .lhead').textContent`), /ФНЛ\s+21-й тур\s+Россия/);
    assert.deepEqual(await page(`[...document.querySelectorAll('[data-key="m:-1000000007324"] .score')].map((n) => n.textContent)`), ['2', '1']);
    assert.ok(fake.asked.includes('fotmob:day'), 'футбольное расписание загружается через FotMob');
    assert.equal(await page(`document.querySelector('#q').placeholder`), 'Команда или турнир');
    // каналы футбола начинают читаться только сейчас: эфир появляется сам
    await on(`!!document.querySelector('[data-key="live:-201"] .stream[data-play]')`, 'эфир футбольного матча');
    assert.ok(fake.asked.includes('vk:englishaccent'));
    assert.match(await page(`document.querySelector('#foot').textContent`), /счёт FotMob от \d\d:\d\d ·.*1 2 3 вид спорта/);
    // настройки — футбольные: четыре канала, турниры, добавление по номеру с названием из справочника
    await click('#open-settings');
    assert.deepEqual(await page(`[...document.querySelectorAll('#settings h3')].map((h) => h.textContent)`),
      ['Каналы VK · Футбол', 'Турниры · Футбол', 'Обновление и уведомления · все виды спорта', 'Написание команд · Футбол']);
    assert.equal(await page(`document.querySelectorAll('#settings #chan-list li').length`), 5);
    assert.equal(await page(`document.querySelectorAll('#settings input[name="league"]').length`), 6);
    assert.deepEqual(await page(`[...document.querySelectorAll('#settings input[name="league"]')].map((i) => i.closest('label').textContent.trim())`),
      ['Англия · Премьер-лига', 'Англия · Чемпионшип', 'Англия · Кубок Англии', 'Англия · Кубок английской лиги', 'Англия · Суперкубок Англии', 'Россия · ФНЛ']);
    await on(`(document.querySelector('#settings #league-id').value = 'fotmob.com/leagues/42/x', document.querySelector('#settings #league-add').click(), document.querySelectorAll('#settings input[name="league"]').length === 7)`, 'турнир добавлен по номеру');
    await on(`[...document.querySelectorAll('#settings input[name="league"]')].at(-1).closest('label').textContent.trim() === 'Лига Чемпионов'`, 'название турнира из справочника FotMob', 3000);
    await page(`document.querySelector('#settings').close(), true`);
    // звезда у команды сохраняется в футбольном разделе настроек и теннис не задевает
    await click('[data-key="m:-203"] .star');
    await on(`document.querySelector('[data-key="m:-203"]').classList.contains('fav')`, 'матч избранной команды отмечен');
    const settingsFile = path.join(app.getPath('userData'), 'settings.json');
    await until('избранное записано в раздел футбола', () => {
      const saved = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
      return saved.ui.sport === 'football' && saved.sports.football?.favorites?.[0]?.name === 'Фулхэм' && !saved.sports.tennis?.favorites;
    });

    // клавиша 1 — обратно в теннис: расписание и эфиры на месте
    const asked = fake.asked.length;
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: '1' });
    win.webContents.sendInputEvent({ type: 'char', keyCode: '1' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: '1' });
    await on(`!!document.querySelector('[data-key="m:101"] .stream[data-play]')`, 'теннис с эфирами');
    assert.equal(await page('document.title'), 'Матч-центр | Теннис');
    assert.equal(await page(`document.querySelectorAll('[data-key^="m:2"]').length`), 0);
    await sleep(1500);
    assert.ok(!fake.asked.slice(asked).some((a) => a === 'vk:englishaccent' || a === 'vk:pl_forever'), 'каналы футбола после переключения больше не читаются');
  });

  await step('НБА: клавиша 3, счёт ESPN, эфиры двух каналов VK и отдельное окно плеера', async () => {
    assert.ok(!fake.asked.some((a) => ['espn:nba', 'vk:got_ball', 'vk:all_about_nba'].includes(a)));
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: '3' });
    win.webContents.sendInputEvent({ type: 'char', keyCode: '3' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: '3' });
    const row = '[data-key="m:301"]';
    await on(`document.querySelectorAll('${row} .stream[data-play]').length === 2`, 'матч НБА и оба эфира');
    assert.equal(await page('document.title'), 'Матч-центр | НБА');
    assert.match(await page(`document.querySelector('[data-key="lg:46"] .lhead').textContent`), /Регулярный сезон/);
    assert.match(await page(`document.querySelector('[data-key="lg:nba-cup"] .lhead').textContent`), /Кубок НБА/);
    assert.deepEqual(await page(`[...document.querySelectorAll('[data-key="m:302"] .meta')].map((n) => n.textContent)`), ['Четвертьфинал']);
    assert.match(await page(`document.querySelector('[data-key="lg:nba-playoffs"] .lhead').textContent`), /Плей-офф НБА/);
    assert.deepEqual(await page(`[...document.querySelectorAll('[data-key="m:303"] .meta')].map((n) => n.textContent)`), ['Первый раунд']);
    assert.deepEqual(await page(`[...document.querySelectorAll('${row} .name')].map((n) => n.textContent)`), ['Майами Хит', 'Вашингтон Уизардс']);
    assert.deepEqual(await page(`[...document.querySelectorAll('${row} .score')].map((n) => n.textContent)`), ['82', '77']);
    assert.equal(await page(`document.querySelector('${row} .when').textContent`), 'Q3 4:03');
    assert.ok(['espn:nba', 'vk:got_ball', 'vk:all_about_nba'].every((a) => fake.asked.includes(a)));
    const [width, height] = win.getSize();
    try {
      win.setSize(380, height);
      await on('innerWidth <= 380', 'узкое окно');
      assert.ok(await page(`document.querySelector('#sports').getBoundingClientRect().right
        <= document.querySelector('#status').getBoundingClientRect().left`), 'три вкладки не перекрывают кнопки');
    } finally {
      win.setSize(width, height);
    }
    await click(`${row} .stream[data-play]`);
    const nbaPlayer = () => players().find((w) => /oid=-6&id=1&/.test(w.webContents.getURL()));
    await until('плеер первого канала НБА', nbaPlayer);
    nbaPlayer().close();
    await click('#sports [data-sport="tennis"]');
    await on(`!!document.querySelector('[data-key="m:101"]')`, 'обратно в теннис');
  });

  await step('настройки открываются сразу: пять каналов и четыре разряда', async () => {
    await click('#open-settings');
    assert.equal(await page(`document.querySelector('#settings').open`), true);
    const labels = await page(`[...document.querySelectorAll('#settings input[name="league"]')].map((i) => i.closest('label').textContent.trim())`);
    assert.deepEqual(labels, ['Мужчины · одиночный разряд', 'Женщины · одиночный разряд', 'Мужчины · парный разряд', 'Женщины · парный разряд']);
    assert.deepEqual(await page(`[...document.querySelectorAll('#settings input[name="league"]')].map((i) => i.checked)`), [true, true, false, false], 'пары по умолчанию выключены');
    assert.equal(await page(`document.querySelectorAll('#settings #chan-list li').length`), 5);
    await page(`document.querySelector('#settings').close(), true`);
  });

  await step('«Скопировать отчёт» в панели каналов: отчёт в буфере обмена, без имени пользователя', async () => {
    const { clipboard } = require('electron');
    // буфер обмена общий с системой — вернём как было; в Electron 44 он асинхронный
    const saved = await clipboard.readText().catch(() => null);
    try {
      await clipboard.writeText('');
      await click('#status');
      await click('#status-pop [data-action="diagnostics"]');
      await until('кнопка подтвердила копирование', () => page(`document.querySelector('#status-pop [data-action="diagnostics"]')?.textContent === 'Отчёт скопирован'`));
      const report = await clipboard.readText();
      assert.match(report, /^Матч-центр — диагностический отчёт/);
      assert.match(report, new RegExp(`Версия: ${app.getVersion().replaceAll('.', '\\.')} \\(запуск из исходников\\)`));
      assert.match(report, /ESPN:\n {2}atp: последний успех \d{4}-/);
      assert.match(report, /ok {3}tennisprimesport: через api/);
      assert.match(report, /=== Футбол ===[^=]*FotMob:\n[^=]*расписание: последний успех \d{4}-[^=]*VK: круг чтения завершён [^\n]* \(опрос остановлен\)/);
      const user = require('node:os').userInfo().username;
      if (user.length > 2) assert.ok(!report.toLowerCase().includes(user.toLowerCase()), 'в отчёте нет имени пользователя');
      await page(`document.body.click(), true`);
    } finally {
      if (typeof saved === 'string') await clipboard.writeText(saved).catch(() => {});
    }
  });

  await step('клик по уведомлению: скрытое окно показывается и открывает идущий матч в плеере', async () => {
    win.hide();
    await sleep(300);
    const { ymdIn } = await import('../../src/core/dates.mjs');
    win.showInactive(); // как openMatch в main.cjs: показать окно и попросить страницу раскрыть матч
    win.webContents.send('open-match', { date: ymdIn(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone), id: 101 });
    await until('окно из уведомления', () => players().length === 2);
    assert.equal(win.isVisible(), true);
  });

  await step('клик по уведомлению о матче другого вида спорта: окно переключается на него и открывает эфир', async () => {
    const { ymdIn } = await import('../../src/core/dates.mjs');
    assert.match(win.getTitle(), /^Матч-центр \| Теннис · v\d/);
    win.webContents.send('open-match', { sport: 'football', date: ymdIn(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone), id: -201 });
    await until('окно эфира футбольного матча', () => players().some((w) => /oid=-5&id=1&/.test(w.webContents.getURL())));
    assert.equal(await page(`document.querySelector('#sports .on').textContent`), 'Футбол');
    assert.ok(await page(`!!document.querySelector('[data-key="m:-201"]')`));
    assert.match(win.getTitle(), /^Матч-центр \| Футбол · v\d/, 'в заголовке окна — открытый вид спорта и версия');
    await click('#sports [data-sport="tennis"]');
    await on(`!!document.querySelector('[data-key="m:101"]')`, 'обратно в теннис');
  });

  await step('крестик прячет окно в трей: приложение работает, лента закрыта и открывается при показе', async () => {
    for (const w of players()) w.destroy();
    assert.equal(await frame(), null);
    win.close();
    await sleep(500);
    assert.equal(win.isDestroyed(), false);
    assert.equal(win.isVisible(), false);
    const before = subscriptions;
    win.showInactive();
    await until('новая подписка при показе', () => subscriptions === before + 1);
    win.close();
    await sleep(300);
  });

  setTimeout(() => app.exit(1), 5000).unref(); // «Выход» не сработал — runner увидит, что quit не записан
  app.quit();
}).catch((e) => {
  results.push({ name: 'запуск проверок', ok: false, error: String(e.message) });
  save();
  app.exit(1);
});
