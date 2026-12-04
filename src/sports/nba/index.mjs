import { readFile } from 'node:fs/promises';
import { buildDay } from './day.mjs';
import { parseTitle } from './match.mjs';
import { createEspn } from './source.mjs';

const defaults = JSON.parse(await readFile(new URL('./defaults.json', import.meta.url), 'utf8'));

export default {
  id: 'nba',
  label: 'НБА',
  sourceName: 'ESPN',
  defaults,
  imageHosts: ['https://a.espncdn.com'],
  texts: {
    leagues: 'лиг',
    favorites: 'избранных команд',
    pickLeague: 'Выберите НБА',
    aliases: 'Написания команд',
  },
  createSource: ({ nodeFetch = fetch } = {}) => createEspn(nodeFetch),
  dayQuery: () => undefined, // для этой вкладки источник всегда один
  health: (source) => source.health(),
  parseTitle,
  buildDay,
};
