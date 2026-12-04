// Виды спорта матч-центра. Первый в списке — вид по умолчанию.
import football from './football/index.mjs';
import nba from './nba/index.mjs';
import tennis from './tennis/index.mjs';

export const sports = [tennis, football, nba];
export const defaultSport = sports[0];
export const sportById = (id) => sports.find((s) => s.id === id) || null;
