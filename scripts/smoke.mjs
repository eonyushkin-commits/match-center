// Проверки в настоящем приложении (npm run smoke): запускает Electron со сценариями
// test/smoke/app.cjs во временном профиле и с подставной сетью, печатает итог.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TIMEOUT_MS = 120e3;
const electron = createRequire(import.meta.url)('electron'); // из Node это путь к electron.exe
const dir = mkdtempSync(path.join(os.tmpdir(), 'mc-smoke-'));
const out = path.join(dir, 'result.json');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE; // с ней Electron работает как обычный Node (см. scripts/electron.mjs)

const entry = fileURLToPath(new URL('../test/smoke/app.cjs', import.meta.url));
// Electron читает метаданные из каталога запуска: сохраняем имя и версию приложения.
// productName на кириллице не переносим: Electron включает его в HTTP User-Agent,
// который protocol.handle в smoke преобразует в ByteString.
const { name, version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version, main: entry }));
// --hidden — запуск сразу в трей, как при автозапуске с Windows
// При сбое Windows spellchecker может оставить Microsoft/Spelling относительно cwd.
// Все следы проверочного процесса должны оставаться во временной папке, а не в проекте.
const child = spawn(electron, [dir, '--hidden', `--user-data-dir=${path.join(dir, 'profile')}`, `--smoke-out=${out}`], { stdio: 'inherit', env, cwd: dir });
const timer = setTimeout(() => child.kill(), TIMEOUT_MS);

child.on('exit', () => {
  clearTimeout(timer);
  let report = { results: [] };
  try {
    report = JSON.parse(readFileSync(out, 'utf8'));
  } catch {}
  const unexpected = readdirSync(dir).filter((name) => !['package.json', 'profile', 'result.json'].includes(name));
  const checks = [
    ...report.results,
    { name: '«Выход» завершает приложение', ok: report.quit === true },
    { name: 'Electron не оставляет посторонние файлы и папки в cwd', ok: unexpected.length === 0,
      ...(unexpected.length ? { error: JSON.stringify(unexpected) } : {}) },
  ];
  for (const c of checks) console.log(`${c.ok ? '✔' : '✖'} ${c.name}${c.error ? `\n    ${c.error}` : ''}`);
  const failed = checks.filter((c) => !c.ok).length;
  console.log(`\n${checks.length - failed} из ${checks.length} проверок прошли`);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  process.exit(failed || report.results.length === 0 ? 1 : 0);
});
