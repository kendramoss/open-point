// Game state: a line of moves from a start position plus a cursor, so you can
// step back through the game and play a different move from any point.
import { Chess, type Move, type Square } from 'chess.js';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export interface Ply {
  san: string;
  from: Square;
  to: Square;
  fen: string; // position after the move
}

export class Game {
  startFen = START_FEN;
  line: Ply[] = [];
  cursor = 0; // number of plies shown on the board

  /** A chess.js board at the cursor. */
  chess(): Chess {
    return new Chess(this.fen());
  }

  fen(): string {
    return this.cursor === 0 ? this.startFen : this.line[this.cursor - 1].fen;
  }

  lastMove(): Ply | undefined {
    return this.line[this.cursor - 1];
  }

  /** Plays a move at the cursor. Moves after the cursor are dropped. */
  play(move: { from: string; to: string; promotion?: string } | string): Move | null {
    const chess = this.chess();
    let m: Move;
    try {
      m = chess.move(move);
    } catch {
      return null;
    }
    this.line = this.line.slice(0, this.cursor);
    this.line.push({ san: m.san, from: m.from, to: m.to, fen: chess.fen() });
    this.cursor++;
    return m;
  }

  /** Loads a list of SAN moves from the start position. */
  loadMoves(sans: string[]): boolean {
    this.reset();
    for (const san of sans) if (!this.play(san)) return false;
    return true;
  }

  /** Loads a FEN or a PGN. Returns false if neither works. */
  loadText(text: string): boolean {
    text = text.trim();
    try {
      const c = new Chess(text);
      this.reset(c.fen());
      return true;
    } catch {
      /* not a FEN */
    }
    try {
      const c = new Chess();
      c.loadPgn(text);
      const header = c.getHeaders();
      const start = header.FEN ?? START_FEN;
      const moves = c.history();
      this.reset(start);
      for (const san of moves) this.play(san);
      return true;
    } catch {
      return false;
    }
  }

  reset(fen = START_FEN) {
    this.startFen = fen;
    this.line = [];
    this.cursor = 0;
  }

  takeBack() {
    this.line = this.line.slice(0, Math.max(0, this.cursor - 1));
    this.cursor = this.line.length;
  }

  goTo(ply: number) {
    this.cursor = Math.max(0, Math.min(this.line.length, ply));
  }

  pgn(): string {
    const c = new Chess(this.startFen);
    if (this.startFen !== START_FEN) {
      c.setHeader('SetUp', '1');
      c.setHeader('FEN', this.startFen);
    }
    for (const p of this.line) c.move(p.san);
    return c.pgn();
  }
}

/** The part of a FEN that says what the position is (no move counters). */
export function positionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}
