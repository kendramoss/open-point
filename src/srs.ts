// Spaced repetition for the positions where it is your move.
// A position you get right moves up a box and comes back later.
// A position you get wrong goes back to box 1 and comes back soon.
// Saved through store.ts, so it syncs when you are signed in.

import * as store from './store.ts';

const DAY = 24 * 60 * 60 * 1000;
export const WAIT = [0, 0, 1 * DAY, 3 * DAY, 7 * DAY, 14 * DAY, 30 * DAY]; // by box

interface Card {
  box: number;
  due: number;
}

const id = (rep: string, key: string) => `srs|${rep}|${key}`;
const card = (rep: string, key: string) => store.get<Card | null>(id(rep, key)) ?? undefined;

export function pass(rep: string, key: string) {
  const box = Math.min((card(rep, key)?.box ?? 0) + 1, WAIT.length - 1);
  store.set(id(rep, key), { box, due: Date.now() + WAIT[box] });
}

export function fail(rep: string, key: string) {
  store.set(id(rep, key), { box: 1, due: Date.now() });
}

/** True if this position is new, was missed, or is due for review. */
export function isDue(rep: string, key: string): boolean {
  const c = card(rep, key);
  return !c || c.due <= Date.now();
}

/** A position counts as learned after two correct answers in a row. */
export function isLearned(rep: string, key: string): boolean {
  return (card(rep, key)?.box ?? 0) >= 2;
}

export function resetAll(rep: string) {
  store.remove(`srs|${rep}|`);
}
