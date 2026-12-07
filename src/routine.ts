// The four questions to ask when the opponent plays a move you did not expect.
//   1. What does their move attack?
//   2. Is any of my pieces hanging?
//   3. Can I take something for free?
//   4. If not: develop a piece toward the centre, or castle.
// Questions 1–3 are worked out from the board. Question 4 uses Stockfish to
// make sure every suggestion is actually a good move.

import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';
import { analyse, type Line } from './engine.ts';

export const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
export const NAME: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

export interface Arrow {
  orig: Square;
  dest?: Square;
  brush: 'red' | 'green' | 'blue' | 'yellow';
}

export interface Answer {
  text: string;
  shapes: Arrow[];
}

export interface Candidate {
  san: string;
  from: Square;
  to: Square;
  why: string;
}

function pieces(chess: Chess, color: Color) {
  const out: { sq: Square; type: PieceSymbol }[] = [];
  for (const row of chess.board()) for (const p of row) if (p && p.color === color) out.push({ sq: p.square, type: p.type });
  return out;
}

const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');

/** Q1: what the piece that just moved attacks. `chess` is the position after their move. */
export function whatItAttacks(chess: Chess, last: Move): Answer {
  const me = chess.turn();
  const hits = pieces(chess, me).filter((p) => chess.attackers(p.sq, other(me)).includes(last.to));
  const mover = NAME[last.piece];
  const parts: string[] = [];
  if (chess.inCheck()) parts.push(`It gives check. You must deal with that first.`);
  const named = hits.filter((h) => h.type !== 'k').map((h) => `your ${NAME[h.type]} on ${h.sq}`);
  if (named.length) parts.push(`Their ${mover} on ${last.to} attacks ${list(named)}.`);
  if (!parts.length) parts.push(`Their ${mover} on ${last.to} does not attack any of your pieces right now.`);
  return { text: parts.join(' '), shapes: hits.map((h) => ({ orig: last.to, dest: h.sq, brush: 'red' })) };
}

/** Q2: my pieces that can be taken for free (no defender, or attacked by a cheaper piece). */
export function hanging(chess: Chess): Answer {
  const me = chess.turn();
  const out = pieces(chess, me).filter((p) => {
    if (p.type === 'k') return false;
    const attackers = chess.attackers(p.sq, other(me));
    if (!attackers.length) return false;
    const defenders = chess.attackers(p.sq, me);
    const cheapest = Math.min(...attackers.map((s) => VALUE[chess.get(s)!.type]));
    return !defenders.length || cheapest < VALUE[p.type];
  });
  if (!out.length) return { text: 'No. All your pieces are safe.', shapes: [] };
  return {
    text: `Yes: ${list(out.map((p) => `your ${NAME[p.type]} on ${p.sq}`))}. Move it, protect it, or take something bigger.`,
    shapes: out.map((p) => ({ orig: p.sq, brush: 'red' })),
  };
}

/** Q3: captures that win material straight away. */
export function freeCaptures(chess: Chess): Answer {
  const me = chess.turn();
  const caps = chess.moves({ verbose: true }).filter((m) => {
    if (!m.captured) return false;
    const defended = chess.attackers(m.to, other(me)).length > 0;
    return !defended || VALUE[m.piece] < VALUE[m.captured];
  });
  if (!caps.length) return { text: 'No free pieces to take.', shapes: [] };
  return {
    text: `Yes: ${list(caps.map((m) => `${m.san} takes a ${NAME[m.captured!]}`))}.`,
    shapes: caps.map((m) => ({ orig: m.from, dest: m.to, brush: 'green' })),
  };
}

/** Q4: up to three good moves, preferring ones that follow the opening rules. */
export async function goodMoves(fen: string): Promise<{ best: Line | undefined; moves: Candidate[] }> {
  const lines = await analyse(fen, { depth: 12, multipv: 5 });
  const best = lines[0];
  if (!best) return { best, moves: [] };
  const chess = new Chess(fen);
  const okay = lines.filter((l) => l.score >= best.score - 60);
  const moves = okay.map((l) => {
    const m = chess.move(uciToMove(l.pv[0]));
    chess.undo();
    return { san: m.san, from: m.from, to: m.to, why: reason(chess, m), rank: rank(chess, m) };
  });
  moves.sort((a, b) => a.rank - b.rank);
  return { best, moves: moves.slice(0, 3).map(({ rank: _rank, ...c }) => c) };
}

function rank(chess: Chess, m: Move): number {
  if (m.isKingsideCastle() || m.isQueensideCastle()) return 0;
  if (m.captured && (VALUE[m.piece] < VALUE[m.captured] || !chess.attackers(m.to, other(m.color)).length)) return 0;
  if ((m.piece === 'n' || m.piece === 'b') && isBackRank(m.from, m.color)) return 1;
  if (m.piece === 'p' && 'de'.includes(m.from[0])) return 2;
  if (m.piece === 'q' || m.piece === 'k') return 4;
  return 3;
}

function reason(chess: Chess, m: Move): string {
  if (m.isKingsideCastle() || m.isQueensideCastle()) return 'Castle: your king is safe and a rook joins in.';
  if (m.captured) return `Take the ${NAME[m.captured]}.`;
  const attacked = chess.attackers(m.from, other(m.color)).length > 0;
  if (attacked && m.piece !== 'p') return `Move your ${NAME[m.piece]} out of danger.`;
  if ((m.piece === 'n' || m.piece === 'b') && isBackRank(m.from, m.color))
    return `Bring a ${NAME[m.piece]} out toward the centre.`;
  if (m.piece === 'p' && 'de'.includes(m.from[0])) return 'Push a centre pawn.';
  return 'Stockfish likes this move here.';
}

function isBackRank(sq: Square, color: Color) {
  return sq[1] === (color === 'w' ? '1' : '8');
}

export function uciToMove(uci: string) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
}

/**
 * A basic opening rule this move breaks, in one plain sentence, or null.
 * Engines often say these moves are fine; at beginner level they lose time.
 */
export function ruleBroken(before: Chess, m: Move, myLastTo?: string): string | null {
  const moveNo = Number(before.fen().split(' ')[5]);
  if (moveNo > 12) return null;
  const attacked = before.attackers(m.from, other(m.color)).length > 0;
  if (m.piece === 'p' && !m.captured && 'abgh'.includes(m.from[0]))
    return 'Pushing a pawn on the side of the board does not help you develop.';
  if (m.piece === 'q' && !m.captured && !attacked && moveNo <= 6)
    return 'Bringing the queen out early lets them chase it and gain time.';
  if (m.piece === 'k' && !m.isKingsideCastle() && !m.isQueensideCastle() && !before.inCheck())
    return 'Moving the king means you can no longer castle.';
  if (myLastTo === m.from && !m.captured && !attacked && m.piece !== 'p')
    return 'You moved the same piece twice. Bring out a new piece instead.';
  return null;
}

/** How good the move you played was, by how much it dropped the score. */
export function grade(lossCp: number): { label: string; tone: 'good' | 'ok' | 'bad' } {
  if (lossCp <= 40) return { label: 'Great move', tone: 'good' };
  if (lossCp <= 90) return { label: 'Good move', tone: 'good' };
  if (lossCp <= 200) return { label: 'Inaccuracy', tone: 'ok' };
  if (lossCp <= 400) return { label: 'Mistake', tone: 'bad' };
  return { label: 'Blunder', tone: 'bad' };
}

function list(items: string[]) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
