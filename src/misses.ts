// The openings you got wrong in Frenzy, remembered until you fix them.
//
// Each miss is one position: the moves that led to it, the move you should have
// played, and how often you missed it. Frenzy steers back to these positions.
// Getting one right twice in a row takes it off the list.
// Saved through store.ts, so the list syncs with the rest of your progress.

import { Chess, type Move } from 'chess.js';
import * as store from './store.ts';
import { hash } from './lessons.ts';
import { nameFor } from './openings.ts';

export interface Miss {
  path: string[]; // SAN moves from the start to the position you got wrong
  right: string; // the move to play there
  n: number; // times missed
  streak: number; // times right in a row since then
}

const FIXED_AFTER = 2;

const id = (rep: string, key: string) => `miss|${rep}|${hash(key).toString(36)}`;

export function add(rep: string, key: string, path: string[], right: string) {
  const old = store.get<Miss | null>(id(rep, key));
  store.set(id(rep, key), { path, right, n: (old?.n ?? 0) + 1, streak: 0 } satisfies Miss);
}

/** You got this position right. Returns true if that takes it off the list. */
export function gotRight(rep: string, key: string): boolean {
  const m = store.get<Miss | null>(id(rep, key));
  if (!m) return false;
  const fixed = m.streak + 1 >= FIXED_AFTER;
  store.set(id(rep, key), fixed ? null : { ...m, streak: m.streak + 1 });
  return fixed;
}

/** Everything still on the list for a repertoire, or for all of them. */
export function open(rep?: string): Miss[] {
  return store
    .entries()
    .filter(([k, e]) => e.v && k.startsWith(rep ? `miss|${rep}|` : 'miss|'))
    .map(([, e]) => e.v as Miss);
}

/** The opponent's next moves from here that lead to a missed position. */
export function leadsFrom(rep: string, played: string[]): Set<string> {
  const next = new Set<string>();
  for (const m of open(rep)) if (m.path.length > played.length && played.every((s, i) => s === m.path[i])) next.add(m.path[played.length]);
  return next;
}

/** Plays a miss through. Null if its moves are not legal (damaged data). */
function replay(m: Pick<Miss, 'path' | 'right'>): { name: string; move: Move } | null {
  try {
    const c = new Chess();
    const fens = m.path.map((s) => (c.move(s), c.fen()));
    return { name: nameFor(fens)?.name ?? 'Opening', move: c.move(m.right) };
  } catch {
    return null;
  }
}

/** The idea behind a move, in plain words, or null if it has no simple one. */
function ideaOf(m: Move): string | null {
  const white = m.color === 'w';
  if (m.isKingsideCastle() || m.isQueensideCastle()) return 'castle';
  if (m.captured) return 'look for something to take';
  if (m.piece === 'p') {
    if ('de'.includes(m.to[0]) && '45'.includes(m.to[1])) return 'take the centre with a pawn';
    if (white && m.to === 'c3') return 'take the centre with a pawn';
    if (m.to === (white ? 'd3' : 'd6')) return 'protect your centre pawn';
  }
  if ((m.piece === 'n' || m.piece === 'b') && m.from[1] === (white ? '1' : '8')) return 'bring out a knight or bishop';
  return null;
}

/** "5 of 14 share one idea: take the centre with a pawn (d4, c3, e5)." or '' if nothing stands out. */
export function pattern(misses: Pick<Miss, 'path' | 'right'>[]): string {
  const ideas = new Map<string, string[]>();
  for (const m of misses) {
    const r = replay(m);
    const idea = r && ideaOf(r.move);
    if (idea) ideas.set(idea, [...(ideas.get(idea) ?? []), r.move.san]);
  }
  const [idea, sans] = [...ideas].sort((a, b) => b[1].length - a[1].length)[0] ?? ['', []];
  if (sans.length < 2 || sans.length * 3 < misses.length) return '';
  const which = [...new Set(sans)].slice(0, 4).join(', ');
  return `<p>${sans.length} of ${misses.length} share one idea: <b>${idea}</b> (${which}).</p>`;
}

/** HTML list of openings with how often you missed each. */
export function listHtml(title: string, counts: Map<string, number>, misses: Pick<Miss, 'path' | 'right'>[]): string {
  const items = [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([name, n]) => `<li>${name}${n > 1 ? ` <span class="muted">×${n}</span>` : ''}</li>`)
    .join('');
  return `<b>${title}</b><ul>${items}</ul>${pattern(misses)}`;
}

/** The saved list, for the Train tab. '' if there is nothing on it. */
export function savedReport(): string {
  const misses = open();
  const counts = new Map<string, number>();
  for (const m of misses) {
    const r = replay(m);
    if (r) counts.set(r.name, (counts.get(r.name) ?? 0) + m.n);
  }
  if (!counts.size) return '';
  return `${listHtml('Openings to practise', counts, misses)}<p class="muted">Frenzy brings these back more often. Get one right twice in a row to clear it.</p>`;
}
