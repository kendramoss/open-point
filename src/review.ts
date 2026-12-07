// Game review: Stockfish in your browser goes through every move of a game.
// No account and no limit: it all runs on your device.
//
// Each move is graded by how much it lowered your chance of winning (the
// same idea Lichess uses): 15+ points lost is a blunder, 10+ a mistake,
// 5+ an inaccuracy. Accuracy per move comes from the same loss, averaged
// over the game.
//
// Games come from the Chess.com public API (no key needed) or a pasted PGN.
// Reviews are kept on this device so a game is only analysed once.

import { Chess } from 'chess.js';
import { analyse } from './engine.ts';
import { repertoires } from './repertoire.ts';
import { positionKey } from './game.ts';

export const DEPTH = 14;

export type Grade = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';

export interface MoveReview {
  ply: number; // 1 = White's first move
  san: string;
  from: string;
  to: string;
  color: 'w' | 'b';
  grade: Grade;
  drop: number; // winning chance lost, 0–100
  best?: { san: string; from: string; to: string };
  cpBefore: number; // White's view, centipawns (mate = ±10000)
  cpAfter: number;
}

export interface GameInfo {
  id: string;
  pgn: string;
  white: string;
  black: string;
  whiteElo?: string;
  blackElo?: string;
  result: string; // 1-0, 0-1, 1/2-1/2, *
  date?: string;
  url?: string;
  timeClass?: string;
  end?: number; // when the game ended (ms), for sorting
  source?: 'chesscom' | 'pasted';
}

export interface Review {
  id: string;
  moves: MoveReview[];
  accuracy: { w: number; b: number };
}

// ---------- maths ----------

/** White's chance of winning, 0–100, from White's score in centipawns. */
export function winChance(cp: number): number {
  if (cp >= 9000) return 100;
  if (cp <= -9000) return 0;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

const moveAccuracy = (drop: number) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * drop) - 3.1669));

function gradeFor(drop: number, isBest: boolean): Grade {
  if (isBest) return 'best';
  if (drop >= 15) return 'blunder';
  if (drop >= 10) return 'mistake';
  if (drop >= 5) return 'inaccuracy';
  return 'good';
}

export const GRADE_MARK: Record<Grade, string> = { best: '★', good: '', inaccuracy: '?!', mistake: '?', blunder: '??' };
export const GRADE_NAME: Record<Grade, string> = {
  best: 'Best move',
  good: 'Good move',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  blunder: 'Blunder',
};

// ---------- reading games ----------

function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** Reads a PGN. Throws a plain message if it isn't one. */
export function parseGame(pgn: string, extra: Partial<GameInfo> = {}): GameInfo {
  if (!pgn.trim()) throw new Error('Paste a Chess.com game link or a PGN first.');
  const c = new Chess();
  try {
    c.loadPgn(pgn.trim());
  } catch {
    throw new Error('That is not a PGN or a Chess.com game link. On Chess.com: open the game, press Share, then PGN, then Copy.');
  }
  const h = c.getHeaders();
  if (!c.history().length) throw new Error('That game has no moves.');
  const moves = c.history().join(' ');
  return {
    id: hash(`${h.FEN ?? ''}|${moves}`),
    pgn: pgn.trim(),
    white: h.White ?? 'White',
    black: h.Black ?? 'Black',
    whiteElo: h.WhiteElo,
    blackElo: h.BlackElo,
    result: h.Result ?? '*',
    date: h.Date?.replace(/\./g, '-'),
    url: h.Link,
    end: Date.parse(h.Date?.replace(/\./g, '-') ?? '') || Date.now(),
    source: 'pasted',
    ...extra,
  };
}

interface ChessComGame {
  pgn?: string;
  url: string;
  end_time: number;
  time_class: string;
  rules: string;
}

export const BLOCKED_MSG =
  'Could not reach Chess.com. Work and school Wi-Fi often block chess sites: try mobile data or home Wi-Fi. Or copy the PGN instead (on Chess.com: open the game, press Share, then PGN, then Copy) and paste it in the game box.';

const TIMEOUT = 20_000; // ms for one Chess.com request

async function chessCom<T>(url: string, username: string): Promise<T> {
  // Some networks drop chess sites silently, so the request never ends. Give up
  // after a while instead of showing "Checking…" forever.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), TIMEOUT);
  let res: Response;
  try {
    res = await fetch(url, { signal: stop.signal });
  } catch {
    clearTimeout(timer);
    throw new Error(BLOCKED_MSG);
  }
  if (res.status === 404) {
    clearTimeout(timer);
    throw new Error(`No Chess.com player called "${username}".`);
  }
  if (!res.ok) {
    clearTimeout(timer);
    throw new Error(`Chess.com error ${res.status}. Try again later, or paste the PGN in the game box.`);
  }
  // A Wi-Fi block page, sign-in page or bot check can come back as 200 with HTML.
  // res.json() would then throw the browser's own error (Safari: "The string did
  // not match the expected pattern."), so read the text and check it ourselves.
  let text: string;
  try {
    text = await res.text();
  } catch {
    throw new Error(BLOCKED_MSG);
  } finally {
    clearTimeout(timer);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(BLOCKED_MSG);
  }
}

const fromChessCom = (g: ChessComGame) =>
  parseGame(g.pgn!, {
    url: g.url,
    timeClass: g.time_class,
    date: new Date(g.end_time * 1000).toLocaleDateString(),
    end: g.end_time * 1000,
    source: 'chesscom',
  });

async function archivesOf(username: string): Promise<string[]> {
  const user = encodeURIComponent(username.trim().toLowerCase());
  const { archives } = await chessCom<{ archives?: string[] }>(`https://api.chess.com/pub/player/${user}/games/archives`, username);
  return Array.isArray(archives) ? archives : [];
}

// ---------- your game library (kept on this device) ----------

const LIBRARY = 'open-point:games';
const CHECKED = 'open-point:games-checked';
const MAX_GAMES = 200;

/** Every game you loaded or pasted, newest first. */
export function library(): GameInfo[] {
  try {
    return JSON.parse(localStorage.getItem(LIBRARY) ?? '[]');
  } catch {
    return [];
  }
}

/** Adds games (skipping ones already there). Returns how many were new. */
export function addToLibrary(games: GameInfo[]): number {
  const all = library();
  const known = new Set(all.map((g) => g.id));
  const fresh = games.filter((g) => !known.has(g.id));
  const next = [...fresh, ...all].sort((a, b) => (b.end ?? 0) - (a.end ?? 0)).slice(0, MAX_GAMES);
  try {
    localStorage.setItem(LIBRARY, JSON.stringify(next));
  } catch {
    /* storage full: keep what fits */
  }
  return fresh.length;
}

export const lastChecked = () => Number(localStorage.getItem(CHECKED) ?? 0);

/**
 * Asks Chess.com only for games newer than the ones already kept: the latest
 * month (two if you have none yet). Returns how many new games were added.
 */
export async function checkNewGames(username: string): Promise<number> {
  const haveAny = library().some((g) => g.source === 'chesscom');
  const months = (await archivesOf(username)).slice(haveAny ? -1 : -2);
  const games: GameInfo[] = [];
  for (const m of months) {
    const { games: list = [] } = await chessCom<{ games?: ChessComGame[] }>(m, username);
    for (const g of list.filter((x) => x.rules === 'chess' && x.pgn)) {
      try {
        games.push(fromChessCom(g));
      } catch {
        /* skip a game that won't read */
      }
    }
  }
  localStorage.setItem(CHECKED, String(Date.now()));
  return addToLibrary(games);
}

/** Forgets the Chess.com games kept for another username. */
export function clearChessCom() {
  const kept = library().filter((g) => g.source !== 'chesscom');
  localStorage.setItem(LIBRARY, JSON.stringify(kept));
  localStorage.removeItem(CHECKED);
}

/** Your latest Chess.com games, newest first (last two months). */
export async function chessComGames(username: string): Promise<GameInfo[]> {
  const months = (await archivesOf(username)).slice(-2).reverse();
  const out: GameInfo[] = [];
  for (const m of months) {
    const { games = [] } = await chessCom<{ games?: ChessComGame[] }>(m, username);
    for (const g of games.filter((x) => x.rules === 'chess' && x.pgn).sort((a, b) => b.end_time - a.end_time)) {
      try {
        out.push(fromChessCom(g));
      } catch {
        /* skip a game that won't read */
      }
    }
    if (out.length >= 30) break;
  }
  return out.slice(0, 30);
}

/** The game id in a Chess.com game link (…/game/live/123, …/game/daily/123, …/live/game/123), or null. */
export function chessComGameId(text: string): string | null {
  const m = /chess\.com\/(?:[a-z]{2}\/)?(?:analysis\/)?(?:game\/(?:live|daily)|live\/game|daily\/game|game)\/(\d+)/i.exec(text);
  return m ? m[1] : null;
}

/** Finds one of your games by its Chess.com link, searching your last 6 months. */
export async function chessComGame(link: string, username: string): Promise<GameInfo> {
  const id = chessComGameId(link)!;
  const months = (await archivesOf(username)).slice(-6).reverse();
  for (const m of months) {
    const { games = [] } = await chessCom<{ games?: ChessComGame[] }>(m, username);
    const g = games.find((x) => x.url.endsWith(`/${id}`) && x.pgn);
    if (g) return fromChessCom(g);
  }
  throw new Error(`That game is not in ${username}'s last 6 months on Chess.com. Check the username above, or paste the PGN.`);
}

// ---------- reviewing ----------

const CACHE = 'open-point:review:';

export function cached(id: string): Review | null {
  try {
    return JSON.parse(localStorage.getItem(CACHE + id) ?? 'null');
  } catch {
    return null;
  }
}

/** Score of a position from White's view, plus the best move there. */
async function evaluate(fen: string): Promise<{ cp: number; best?: string }> {
  const c = new Chess(fen);
  const white = c.turn() === 'w';
  if (c.isCheckmate()) return { cp: white ? -10000 : 10000 };
  if (c.isDraw() || c.isStalemate()) return { cp: 0 };
  const [line] = await analyse(fen, { depth: DEPTH });
  if (!line) return { cp: 0 };
  return { cp: white ? line.score : -line.score, best: line.pv[0] };
}

/**
 * Goes through every move. `onProgress(done, total)` after each position.
 * `cancelled()` is checked between positions so leaving stops the work.
 */
export async function review(
  game: GameInfo,
  onProgress: (done: number, total: number) => void,
  cancelled: () => boolean,
): Promise<Review | null> {
  const hit = cached(game.id);
  if (hit) return hit;
  const c = new Chess();
  c.loadPgn(game.pgn);
  const history = c.history({ verbose: true });
  const fens = [history[0]?.before ?? c.fen(), ...history.map((m) => m.after)];
  const evals: { cp: number; best?: string }[] = [];
  for (let i = 0; i < fens.length; i++) {
    if (cancelled()) return null;
    evals.push(await evaluate(fens[i]));
    onProgress(i + 1, fens.length);
  }
  const moves: MoveReview[] = history.map((m, i) => {
    const before = evals[i];
    const after = evals[i + 1];
    const sign = m.color === 'w' ? 1 : -1;
    const drop = Math.max(0, sign * (winChance(before.cp) - winChance(after.cp)));
    const uci = m.from + m.to + (m.promotion ?? '');
    let best: MoveReview['best'];
    if (before.best) {
      const b = new Chess(fens[i]).move({ from: before.best.slice(0, 2), to: before.best.slice(2, 4), promotion: before.best[4] });
      best = { san: b.san, from: b.from, to: b.to };
    }
    return {
      ply: i + 1,
      san: m.san,
      from: m.from,
      to: m.to,
      color: m.color,
      grade: gradeFor(drop, before.best === uci),
      drop: Math.round(drop * 10) / 10,
      best,
      cpBefore: before.cp,
      cpAfter: after.cp,
    };
  });
  const avg = (color: 'w' | 'b') => {
    const mine = moves.filter((m) => m.color === color);
    return mine.length ? Math.round(mine.reduce((a, m) => a + moveAccuracy(m.drop), 0) / mine.length) : 0;
  };
  const result: Review = { id: game.id, moves, accuracy: { w: avg('w'), b: avg('b') } };
  try {
    localStorage.setItem(CACHE + game.id, JSON.stringify(result));
  } catch {
    /* storage full: the review still shows, it just isn't kept */
  }
  return result;
}

/** Grades a move you try on the board while reviewing (not part of the game). */
export async function gradeTry(fenBefore: string, move: { from: string; to: string; san: string }): Promise<{ grade: Grade; best?: string }> {
  const c = new Chess(fenBefore);
  const mover = c.turn();
  const played = c.move(move.san);
  const [before, after] = [await evaluate(fenBefore), await evaluate(c.fen())];
  const sign = mover === 'w' ? 1 : -1;
  const drop = Math.max(0, sign * (winChance(before.cp) - winChance(after.cp)));
  let best: string | undefined;
  if (before.best) {
    try {
      best = new Chess(fenBefore).move({ from: before.best.slice(0, 2), to: before.best.slice(2, 4), promotion: before.best[4] }).san;
    } catch {
      /* no legal best move */
    }
  }
  return { grade: gradeFor(drop, before.best === played.from + played.to + (played.promotion ?? '')), best };
}

/** Where the game left your repertoire, if it was one of yours. */
export function repertoireNote(game: GameInfo, side: 'white' | 'black'): string | null {
  const rep = repertoires().find((r) => r.side === side);
  if (!rep) return null;
  const c = new Chess();
  c.loadPgn(game.pgn);
  const history = c.history({ verbose: true });
  const mine = side === 'white' ? 'w' : 'b';
  for (let i = 0; i < history.length; i++) {
    const m = history[i];
    const node = rep.nodes.get(positionKey(m.before));
    const moveNo = `${Math.floor(i / 2) + 1}${m.color === 'w' ? '.' : '…'}`;
    if (m.color === mine) {
      if (!node?.mine) return i === 0 ? null : `Your plan (${rep.name}) ran out after move ${moveNo.replace(/[.…]$/, '')}.`;
      if (node.mine.san !== m.san) return `You left your plan at ${moveNo}${m.san}. Your plan plays ${moveNo}${node.mine.san}.`;
    } else if (!node?.replies?.some((r) => r.san === m.san)) {
      return i === 0 ? null : `They left your plan at ${moveNo}${m.san}. Practise this with Surprise me.`;
    }
  }
  return `The whole game stayed inside your plan (${rep.name}).`;
}
