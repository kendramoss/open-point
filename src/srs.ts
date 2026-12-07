// Spaced repetition for the positions where it is your move.
// A position you get right moves up a box and comes back later.
// A position you get wrong goes back to box 1 and comes back soon.
// Saved in this browser only (localStorage).

const STORE = 'open-point:srs';
const DAY = 24 * 60 * 60 * 1000;
const WAIT = [0, 0, 1 * DAY, 3 * DAY, 7 * DAY, 14 * DAY, 30 * DAY]; // by box

interface Card {
  box: number;
  due: number;
}

let cards: Record<string, Card> = load();

function load(): Record<string, Card> {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? '{}');
  } catch {
    return {};
  }
}

function save() {
  localStorage.setItem(STORE, JSON.stringify(cards));
}

const id = (rep: string, key: string) => `${rep}|${key}`;

export function pass(rep: string, key: string) {
  const c = cards[id(rep, key)] ?? { box: 0, due: 0 };
  c.box = Math.min(c.box + 1, WAIT.length - 1);
  c.due = Date.now() + WAIT[c.box];
  cards[id(rep, key)] = c;
  save();
}

export function fail(rep: string, key: string) {
  cards[id(rep, key)] = { box: 1, due: Date.now() };
  save();
}

/** True if this position is new, was missed, or is due for review. */
export function isDue(rep: string, key: string): boolean {
  const c = cards[id(rep, key)];
  return !c || c.due <= Date.now();
}

/** A position counts as learned after two correct answers in a row. */
export function isLearned(rep: string, key: string): boolean {
  return (cards[id(rep, key)]?.box ?? 0) >= 2;
}

export function resetAll(rep: string) {
  for (const k of Object.keys(cards)) if (k.startsWith(`${rep}|`)) delete cards[k];
  save();
}
