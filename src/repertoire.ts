// Opening trees for the trainer.
//
// Each line is written as SAN moves. A move can carry:
//   [n]       how often the opponent plays it here (only on the opponent's moves)
//   {text}    a short note, shown when the move is played
// Lines are merged by position, so transpositions (different move orders
// reaching the same position) join up on their own.
//
// The [n] weights are estimates for players rated about 400–1000.
// TODO: replace them with Lichess explorer counts (0–1000 rating band)
// once the explorer is reachable.

import { Chess } from 'chess.js';
import { positionKey, START_FEN } from './game.ts';
import type { Side } from './catalog';
import { REPLY_NOTES } from './reply-notes.ts';

export interface Reply {
  san: string;
  weight: number;
  note?: string;
  /** The moves that first led here, for error messages. */
  path?: string;
}

export interface TreeNode {
  /** Your move in this position, when it is your turn. */
  mine?: { san: string; note?: string };
  /** What the opponent plays here, when it is their turn. */
  replies?: Reply[];
}

export interface Repertoire {
  id: string;
  name: string;
  side: Side;
  summary: string;
  nodes: Map<string, TreeNode>;
}

interface Source {
  id: string;
  name: string;
  side: Side;
  summary: string;
  lines: string[];
}

const ITALIAN: Source = {
  id: 'italian',
  name: 'Italian Game',
  side: 'white',
  summary: 'You play 1.e4. Covers 1…e5 and the other common first replies.',
  lines: [
    // Main line
    'e4{Take the centre and open lines for your queen and bishop.} e5[55] Nf3{Bring out a knight and attack the e5 pawn.} Nc6[70]{They defend e5.} Bc4{Bishop to c4 looks at f7, the weakest square near their king.} Bc5[45]{They copy you.} c3{Get ready to push d4 and take the centre.} Nf6[60]{They attack your e4 pawn.} d3{Protect e4. Calm and safe.} d6[50] O-O{Castle: your king is safe and your rook joins in.}',
    'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 O-O[30] O-O{Castle too.}',
    'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 d6[25] d4{Now take the centre.} exd4[60] cxd4{Take back with the pawn: two pawns in the centre.} Bb4+[50]{Check.} Nc3{Block the check and develop a piece.}',
    // Two Knights
    'e4 e5 Nf3 Nc6 Bc4 Nf6[30]{Two Knights: they attack your e4 pawn.} d3{Protect e4. (Ng5 is sharper, but learn the calm move first.)} Bc5[40] c3{Get ready for d4.} d6[50] O-O{Castle.}',
    'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7[30] O-O{Castle.} O-O[50] Re1{Rook to the centre file, behind your e4 pawn.}',
    'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 d6[20] c3{Make room for the queen and prepare d4.}',
    'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 h6[10]{A slow move.} O-O{Castle. Their move did nothing for development.}',
    // Blackburne Shilling trap
    'e4 e5 Nf3 Nc6 Bc4 Nd4[8]{Careful! If you take e5 with Nxe5, then Qg5 hits your knight and g2, and you can lose fast.} Nxd4{Just take the knight. Simple and safe.} exd4[90] O-O{Castle. You are ahead in development.}',
    // Slow third moves
    'e4 e5 Nf3 Nc6 Bc4 d6[7]{Solid but slow.} c3{Get ready for d4.} Nf6[50] d4{Take the centre now.}',
    'e4 e5 Nf3 Nc6 Bc4 h6[5]{A slow move. It does not develop a piece.} c3{Carry on with your plan: c3, then d4.} Nf6[50] d4{Take the centre.}',
    'e4 e5 Nf3 Nc6 Bc4 a6[5]{A slow move. It does not develop a piece.} c3{Carry on with your plan: c3, then d4.}',
    'e4 e5 Nf3 Nc6 Bc4 Be7[5] d4{Take the centre right away.} exd4[60] Nxd4{Take back with the knight.}',
    'e4 e5 Nf3 Nc6 Bc4 Qf6[3]{Queen out early.} Nc3{Develop. Your knight can jump to d5 and hit the queen and c7.}',
    // Rousseau Gambit
    'e4 e5 Nf3 Nc6 Bc4 f5[3]{Rousseau Gambit: they push a pawn next to their king and attack e4.} d3{Protect e4. Calm and strong: their king is now weak.} fxe4[50]{They take your e4 pawn.} dxe4{Take back. The centre is yours.} Nf6[50]{Their knight comes out and attacks e4.} O-O{Castle. Your king is safe and theirs is not.}',
    'e4 e5 Nf3 Nc6 Bc4 f5 d3 Nf6[40]{Their knight comes out and attacks e4 again.} O-O{Castle. Your e4 pawn is protected.}',
    // Second-move alternatives
    'e4 e5 Nf3 d6[10]{Philidor: solid but passive.} d4{Hit the centre now.} exd4[55] Nxd4{Take back with the knight.} Nf6[55] Nc3{Develop and protect e4.}',
    'e4 e5 Nf3 d6 d4 Nf6[25] Nc3{Develop and protect e4.}',
    'e4 e5 Nf3 d6 d4 Nd7[20] Bc4{Bishop to c4, aiming at f7 again.}',
    'e4 e5 Nf3 Nf6[10]{Petrov: they attack your e4 pawn instead of defending e5.} Nc3{Defend e4 and develop.} Nc6[50] Bb5{Four Knights. Here Bb5 is safer than Bc4.}',
    'e4 e5 Nf3 Nf6 Nc3 Bb4[25] Bc4{Develop. Your king is ready to castle.}',
    'e4 e5 Nf3 Qf6[3]{Queen out early.} Nc3{Develop. Your knight can jump to d5 and hit the queen.}',
    'e4 e5 Nf3 Bc5[5]{Bishop out before the knight.} c3{Get ready for d4: it will hit the bishop.}',
    'e4 e5 Nf3 f6[3]{This weakens their king.} Nxe5{Take the pawn! If fxe5, then Qh5+ is very strong.}',
    'e4 e5 Nf3 f5[3]{Latvian Gambit: they attack e4 but leave e5 without a defender.} Nxe5{Take the free pawn.} Qf6[50]{Their queen attacks your knight.} d4{Protect the knight and take the centre.} d6[70]{They chase your knight.} Nc4{Step back to a safe square. You are still better.}',
    'e4 e5 Nf3 d5[4]{Elephant Gambit: they attack e4 but leave e5 without a defender.} exd5{Take the pawn.} e4[45]{They push the pawn and attack your knight.} Qe2{Pin the e4 pawn. It cannot take your knight, because your queen would then attack their king.} Nf6[60]{They protect e4.} d3{Attack the e4 pawn again.}',
    'e4 e5 Nf3 d5 exd5 Qxd5[40]{Their queen comes out early.} Nc3{Develop and attack the queen. They must move it again.}',
    'e4 e5 Nf3 d5 exd5 Bd6[15]{They protect e5 with the bishop.} d4{Take the centre. You are a pawn ahead.}',
    // First-move alternatives
    'e4 d5[8]{Scandinavian: they attack your e4 pawn right away.} exd5{Take the pawn.} Qxd5[75]{Their queen comes out early.} Nc3{Develop and attack the queen. They must move it again.} Qa5[45] d4{Take the centre.} Nf6[60] Nf3{Develop.}',
    'e4 d5 exd5 Qxd5 Nc3 Qd8[20] d4{Take the centre.} Nf6[60] Nf3{Develop.}',
    'e4 d5 exd5 Qxd5 Nc3 Qd6[25] d4{Take the centre.} Nf6[50] Nf3{Develop.}',
    'e4 d5 exd5 Qxd5 Nc3 Qe5+[10]{Check.} Be2{Block with a bishop. Next Nf3 hits the queen again.}',
    'e4 d5 exd5 Nf6[25]{They will take back with the knight.} d4{Take the centre.} Nxd5[70] Nf3{Develop.}',
    'e4 c5[8]{Sicilian.} Nf3{Develop. Same idea as always.} d6[35] d4{Open the centre.} cxd4[85] Nxd4{Take back with the knight.} Nf6[70] Nc3{Protect e4 and develop.}',
    'e4 c5 Nf3 Nc6[35] d4{Open the centre.} cxd4[85] Nxd4{Take back with the knight.} Nf6[45] Nc3{Protect e4 and develop.}',
    'e4 c5 Nf3 e6[25] d4{Open the centre.} cxd4[85] Nxd4{Take back with the knight.} Nf6[40] Nc3{Protect e4 and develop.}',
    'e4 e6[6]{French.} d4{Take the centre with two pawns.} d5[85]{They attack e4.} Nc3{Protect e4 with a knight.} Nf6[40]{They attack e4 again.} e5{Push the pawn and chase the knight away.} Nfd7[90] Nf3{Develop.}',
    'e4 e6 d4 d5 Nc3 dxe4[20]{They take.} Nxe4{Take back. You keep a good centre.}',
    'e4 e6 d4 d5 Nc3 Bb4[35]{They pin your knight.} e5{Push for space.}',
    'e4 c6[5]{Caro-Kann.} d4{Take the centre with two pawns.} d5[85]{They attack e4.} Nc3{Protect e4 with a knight.} dxe4[75] Nxe4{Take back.} Bf5[50] Ng3{Attack the bishop: it has to move again.}',
    'e4 Nc6[6]{A knight move first.} Nf3{Develop. If they play e5 now, you are back in the Italian.} e5[60] Bc4',
    'e4 Nc6 Nf3 d5[20] exd5{Take the pawn.} Qxd5[80] Nc3{Develop and attack the queen.}',
    'e4 d6[4] d4{Take the centre with two pawns.} Nf6[55] Nc3{Protect e4.} g6[60] Nf3{Develop.}',
    'e4 g6[4] d4{Take the centre with two pawns.} Bg7[80] Nc3{Develop.} d6[60] Nf3{Develop.}',
    'e4 Nf6[2]{Alekhine: they attack e4.} e5{Push the pawn and chase the knight.} Nd5[85] d4{Take more centre.}',
  ],
};

const BLACK: Source = {
  id: 'black-e5-d5',
  name: 'As Black: 1…e5 and 1…d5',
  side: 'black',
  summary: 'Against 1.e4 play 1…e5, against 1.d4 play 1…d5. Covers the common White setups and traps.',
  lines: [
    // 1.e4 e5
    'e4[50]{They take the centre with the king pawn.} e5{Take your share of the centre.} Nf3[65]{They attack e5.} Nc6{Defend e5 and develop.} Bc4[40]{Italian.} Bc5{Bishop to c5, just like them.} c3[30]{They want d4.} Nf6{Develop and attack e4.} d3[55] d6{Protect e5.} O-O[50] O-O{Castle.}',
    'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4[30]{They take the centre.} exd4{Take.} cxd4[60] Bb4+{Check. Then the bishop is safe.}',
    'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O[20] Nf6{Develop and attack e4.} d3[50] d6{Protect e5.}',
    'e4 e5 Nf3 Nc6 Bc4 Bc5 d3[25] Nf6{Develop.} O-O[40] d6{Protect e5.}',
    'e4 e5 Nf3 Nc6 Bc4 Bc5 Ng5[10]{They aim at f7 with the knight and bishop.} Nh6{Defend f7 with the knight.} O-O[30] O-O{Castle.}',
    'e4 e5 Nf3 Nc6 Bc4 Bc5 Nc3[15] Nf6{Develop.} d3[50] d6{Protect e5.}',
    'e4 e5 Nf3 Nc6 Bb5[20]{Ruy Lopez: they pressure the knight that guards e5.} a6{Ask the bishop: go back or trade?} Ba4[60] Nf6{Develop and attack e4.} O-O[70] Be7{Get ready to castle.}',
    'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6[40]{They trade.} dxc6{Take back. This opens a line for your queen and bishop.} Nxe5[45]{They take the pawn.} Qd4{The queen hits the knight and the e4 pawn at the same time. You win the pawn back.}',
    'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O[40] f6{Protect e5 with a pawn.}',
    'e4 e5 Nf3 Nc6 d4[20]{Scotch: they open the centre.} exd4{Take.} Nxd4[80] Nf6{Develop and attack e4.} Nc3[60] Bb4{Pin the knight that defends e4.}',
    'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6[25] bxc6{Take back toward the centre.}',
    'e4 e5 Nf3 Nc6 Nc3[15] Nf6{Four Knights.} Bc4[40] Bc5{Same as the Italian.}',
    'e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5[40] Bb4{Copy them: pin the knight.}',
    'e4 e5 Nf3 Nc6 Nc3 Nf6 d4[20] exd4{Take.} Nxd4[80] Bb4{Pin the knight that defends e4.}',
    'e4 e5 Qh5[8]{Scholar\'s Mate try! The queen hits e5 and f7.} Nc6{Defend e5 first.} Bc4[80]{Now they threaten Qxf7 checkmate!} g6{Block the queen\'s path to f7 and attack the queen.} Qf3[85]{They threaten mate on f7 again!} Nf6{Block the f-file. f7 is safe, and you develop a piece.}',
    'e4 e5 Bc4[10]{Bishop first.} Nf6{Develop and attack e4.} d3[40] Bc5{Develop.} Nf3[50] Nc6{Develop.}',
    'e4 e5 Bc4 Nf6 Qf3[15]{The queen aims at f7.} Nc6{Develop. Your knight on f6 already blocks the queen.}',
    'e4 e5 Nc3[8]{Vienna.} Nf6{Develop and attack e4.} Bc4[40] Nc6{Develop.}',
    'e4 e5 Nc3 Nf6 f4[20]{Vienna Gambit.} d5{Hit the centre back.}',
    'e4 e5 d4[5]{Centre Game.} exd4{Take.} Qxd4[80]{Their queen comes out early.} Nc6{Develop and attack the queen.}',
    'e4 e5 f4[5]{King\'s Gambit: they offer a pawn.} exf4{Take the pawn.} Nf3[70] Nf6{Develop.}',
    // 1.d4 d5
    'd4[30]{They take the centre with the queen pawn.} d5{Take your share of the centre.} c4[40]{Queen\'s Gambit: they offer the c-pawn.} e6{Keep d5 safe with a pawn and free your bishop.} Nc3[50] Nf6{Develop.} Bg5[40]{They pin your knight.} Be7{Unpin, and get ready to castle.}',
    'd4 d5 c4 e6 Nc3 Nf6 Nf3[40] Be7{Get ready to castle.}',
    'd4 d5 c4 e6 Nc3 Nf6 cxd5[20] exd5{Take back with the pawn.}',
    'd4 d5 c4 e6 Nf3[30] Nf6{Develop.}',
    'd4 d5 c4 e6 cxd5[15] exd5{Take back with the pawn.}',
    'd4 d5 Nf3[25] Nf6{Develop.} Bf4[30] e6{Open a path for your dark bishop.} e3[70] Bd6{Challenge their good bishop.}',
    'd4 d5 Nf3 Nf6 c4[30] e6{Same as the Queen\'s Gambit Declined.}',
    'd4 d5 Nf3 Nf6 e3[20] e6{Open a path for your bishop.}',
    'd4 d5 Bf4[20]{London System.} Nf6{Develop.} e3[60] e6{Open a path for your bishop.} Nf3[60] Bd6{Challenge their good bishop.}',
    'd4 d5 Bf4 Nf6 Nf3[30] e6{Open a path for your bishop.}',
    'd4 d5 e3[5] Nf6{Develop.}',
    'd4 d5 Nc3[8] Nf6{Develop.}',
    'd4 d5 Bg5[5]{They attack your queen.} h6{Ask the bishop to move.}',
    // Other first moves
    'Nf3[6]{Knight first.} d5{Take the centre anyway.} g3[30] Nf6{Develop.}',
    'Nf3 d5 c4[20] e6{Keep d5 safe.}',
    'c4[5]{English.} e5{Take the centre square you can reach.} Nc3[50] Nf6{Develop.}',
    'c4 e5 g3[30] Nf6{Develop.}',
  ],
};

export const SOURCES = [ITALIAN, BLACK];

const TOKEN = /([^\s[{;]+)(?:\[(\d+)\])?(?:\{([^}]*)\})?/g;

/** Builds the position map. Throws on an illegal move, so a typo fails loudly. */
export function build(src: Source): Repertoire {
  const nodes = new Map<string, TreeNode>();
  const mySide = src.side === 'white' ? 'w' : 'b';
  for (const line of src.lines) {
    const chess = new Chess(START_FEN);
    const path: string[] = [];
    for (const m of line.matchAll(TOKEN)) {
      const [, san, weight, note] = m;
      const key = positionKey(chess.fen());
      const node = nodes.get(key) ?? {};
      nodes.set(key, node);
      const mine = chess.turn() === mySide;
      let move;
      try {
        move = chess.move(san);
      } catch {
        throw new Error(`${src.name}: illegal move "${san}" in line: ${line}`);
      }
      path.push(move.san);
      if (mine) {
        if (node.mine && node.mine.san !== move.san)
          throw new Error(`${src.name}: two different answers (${node.mine.san}, ${move.san}) in one position`);
        node.mine ??= { san: move.san };
        if (note) node.mine.note ??= note;
      } else {
        node.replies ??= [];
        let r = node.replies.find((x) => x.san === move.san);
        if (!r) node.replies.push((r = { san: move.san, weight: weight ? Number(weight) : 0, path: path.join(' ') }));
        if (weight) r.weight = Number(weight);
        if (note) r.note ??= note;
      }
    }
  }
  // Replies listed without a weight get a small one so they still come up.
  // Replies without an inline note take one from reply-notes.ts.
  const extra = REPLY_NOTES[src.id] ?? {};
  for (const n of nodes.values())
    for (const r of n.replies ?? []) {
      if (!r.weight) r.weight = 5;
      r.note ??= extra[r.path ?? ''];
    }
  return { id: src.id, name: src.name, side: src.side, summary: src.summary, nodes };
}

let built: Repertoire[] | null = null;
export function repertoires(): Repertoire[] {
  return (built ??= SOURCES.map(build));
}

export interface LearnLine {
  moves: string[]; // SAN from the start position
  chance: number; // how likely this line is, from the reply weights
}

/**
 * Every line in the tree, most likely first. Learn mode walks through these
 * in order, so the main line comes before the rare replies.
 */
export function linesOf(rep: Repertoire): LearnLine[] {
  const out: LearnLine[] = [];
  const walk = (chess: Chess, moves: string[], chance: number, seen: Set<string>) => {
    const key = positionKey(chess.fen());
    const node = rep.nodes.get(key);
    if (seen.has(key) || moves.length > 40) return;
    seen = new Set(seen).add(key);
    if (node?.mine) {
      const c = new Chess(chess.fen());
      c.move(node.mine.san);
      return walk(c, [...moves, node.mine.san], chance, seen);
    }
    const replies = node?.replies ?? [];
    const yourTurn = chess.turn() === (rep.side === 'white' ? 'w' : 'b');
    if (yourTurn || !replies.length) {
      // A line ends on your move, so drop a trailing opponent move you have no answer to.
      const end = yourTurn ? moves.slice(0, -1) : moves;
      if (end.length && !out.some((l) => l.moves.join(' ') === end.join(' '))) out.push({ moves: end, chance });
      return;
    }
    const total = replies.reduce((a, r) => a + r.weight, 0);
    for (const r of replies) {
      const c = new Chess(chess.fen());
      c.move(r.san);
      walk(c, [...moves, r.san], (chance * r.weight) / total, seen);
    }
  };
  walk(new Chess(START_FEN), [], 1, new Set());
  return out.sort((a, b) => b.chance - a.chance);
}
