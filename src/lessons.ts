// Lessons (the Learn lines) by name, and how well you do in each.
//
// A lesson's name is the deepest named opening position along its moves
// (lichess chess-openings). Lines that end up with the same name get the
// opponent's last move added, so every lesson reads differently.
//
// After each drill the result is saved: how many of your moves you got right
// first time, out of how many. Each device keeps its own tally, so tallies
// from a sync link add up instead of replacing each other.

import { Chess } from 'chess.js';
import * as store from './store.ts';
import { linesOf, type Repertoire } from './repertoire.ts';
import { nameFor, openingsLoaded } from './openings.ts';
import { OPENINGS, TIERS, type Tier } from './catalog.ts';

export const SURPRISE = 'surprise';

export interface Lesson {
  index: number; // position in linesOf()
  id: string; // stable id from the moves
  name: string;
  moves: string[];
  namedAt: number; // ply count where the name was matched
  level: Tier; // how hard, as an Elo range
}

/**
 * A lesson's level: the level of its opening in the catalog (by name), raised
 * if the lesson is long or full of captures and checks you must remember.
 */
function levelOf(fullName: string, moves: string[], side: 'white' | 'black'): Tier {
  // 1 per move of yours, +1 for each of your captures and checks
  const c = new Chess();
  let load = 0;
  moves.forEach((m, i) => {
    const mv = c.move(m);
    if ((i % 2 === 0) === (side === 'white')) load += 1 + (mv.captured || mv.san.includes('+') ? 1 : 0);
  });
  const byLoad = load <= 3 ? 0 : load <= 5 ? 1 : load <= 7 ? 2 : 3;
  const match = OPENINGS.map((o) => ({ o, name: o.name.replace(/\s*\(.*\)$/, '') }))
    .filter((x) => fullName.startsWith(x.name))
    .sort((a, b) => b.name.length - a.name.length)[0];
  const byName = match ? TIERS.findIndex((t) => t.id === match.o.tier) : 0;
  return TIERS[Math.max(byLoad, byName)];
}

export interface Tally {
  runs: number;
  right: number; // your moves right first time, all runs
  asked: number; // your moves asked, all runs
  lastRight: number;
  lastAsked: number;
}

/** Short id for a string, the same on every device. FNV-1a, 32 bits. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

const lineId = (moves: string[]) => hash(moves.join(' ')).toString(36);

/** This device's id, so its tallies stay separate from other devices'. Never synced. */
function device(): string {
  const k = 'open-point:device';
  let d = localStorage.getItem(k);
  if (!d) {
    d = Math.random().toString(36).slice(2, 8);
    localStorage.setItem(k, d);
  }
  return d;
}

const moveLabel = (ply: number, san: string) => `${Math.floor(ply / 2) + 1}${ply % 2 ? '…' : '.'}${san}`;

const cache = new Map<string, Lesson[]>();

/** The lessons of a repertoire, named. Names need the openings table loaded (loadOpenings). */
export function lessonsOf(rep: Repertoire): Lesson[] {
  const hit = cache.get(rep.id);
  if (hit) return hit;
  const raw = linesOf(rep).map((l, index) => {
    const c = new Chess();
    const fens = l.moves.map((m) => (c.move(m), c.fen()));
    const named = nameFor(fens);
    let name = named?.name ?? '';
    // "Italian Game: Giuoco Piano" inside the Italian Game repertoire: drop the repeated part.
    if (name.startsWith(`${rep.name}: `)) name = name.slice(rep.name.length + 2);
    const level = levelOf(named?.name ?? '', l.moves, rep.side);
    return { index, id: lineId(l.moves), name, moves: l.moves, namedAt: named?.ply ?? 0, level };
  });
  const groups = new Map<string, Lesson[]>();
  for (const l of raw) {
    if (!l.name) l.name = `Line ${l.index + 1}`;
    groups.set(l.name, [...(groups.get(l.name) ?? []), l]);
  }
  const theirs = rep.side === 'white' ? 1 : 0; // ply parity of the opponent's moves
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // Same name: add the first of their moves (after the named position) that no look-alike shares.
    for (const l of group) {
      const after = l.moves.map((_, i) => i).filter((i) => i % 2 === theirs && i >= l.namedAt);
      const pick = after.find((i) => group.every((o) => o === l || o.moves[i] !== l.moves[i]));
      // None: the same moves in another order. The lesson number tells them apart.
      if (pick !== undefined) l.name += ` · ${moveLabel(pick, l.moves[pick])}`;
    }
  }
  if (openingsLoaded()) cache.set(rep.id, raw); // before then, names are placeholders
  return raw;
}

/** Saves one finished drill. `lesson` is a lesson id, or SURPRISE. */
export function record(rep: string, lesson: string, right: number, asked: number) {
  if (!asked) return;
  const key = `stat|${rep}|${lesson}|${device()}`;
  const t = store.get<Tally>(key) ?? { runs: 0, right: 0, asked: 0, lastRight: 0, lastAsked: 0 };
  store.set(key, {
    runs: t.runs + 1,
    right: t.right + right,
    asked: t.asked + asked,
    lastRight: right,
    lastAsked: asked,
  });
}

/** All devices' tallies for one lesson (or SURPRISE), added up. The last run is the newest one. */
export function tally(rep: string, lesson: string): Tally | null {
  const prefix = `stat|${rep}|${lesson}|`;
  let sum: Tally | null = null;
  let newest = -1;
  for (const [k, e] of store.entries()) {
    const t = e.v as Tally | null;
    if (!t || !k.startsWith(prefix)) continue;
    sum ??= { runs: 0, right: 0, asked: 0, lastRight: 0, lastAsked: 0 };
    sum.runs += t.runs;
    sum.right += t.right;
    sum.asked += t.asked;
    if (e.t > newest) {
      newest = e.t;
      sum.lastRight = t.lastRight;
      sum.lastAsked = t.lastAsked;
    }
  }
  return sum;
}

/** All Learn lessons and Surprise drills of a repertoire, added up. */
export function repTally(rep: string): Tally | null {
  const ids = new Set<string>();
  for (const [k] of store.entries()) {
    const [kind, r, lesson] = k.split('|');
    if (kind === 'stat' && r === rep) ids.add(lesson);
  }
  let sum: Tally | null = null;
  for (const id of ids) {
    const t = tally(rep, id);
    if (!t) continue;
    sum ??= { runs: 0, right: 0, asked: 0, lastRight: 0, lastAsked: 0 };
    sum.runs += t.runs;
    sum.right += t.right;
    sum.asked += t.asked;
  }
  return sum;
}

export const rate = (t: Tally) => Math.round((t.right / t.asked) * 100);
