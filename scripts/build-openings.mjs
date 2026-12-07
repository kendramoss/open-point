// Builds public/openings.json from lichess-org/chess-openings (CC0).
// Key = first 4 FEN fields (pieces, turn, castling, en passant) -> [eco, name].
import { Chess } from 'chess.js';
import { writeFileSync } from 'node:fs';

const base = 'https://raw.githubusercontent.com/lichess-org/chess-openings/master/';
const out = {};
for (const f of ['a', 'b', 'c', 'd', 'e']) {
  const text = await (await fetch(`${base}${f}.tsv`)).text();
  for (const line of text.trim().split('\n').slice(1)) {
    const [eco, name, pgn] = line.split('\t');
    const chess = new Chess();
    chess.loadPgn(pgn);
    const key = chess.fen().split(' ').slice(0, 4).join(' ');
    out[key] ??= [eco, name];
  }
}
writeFileSync(new URL('../public/openings.json', import.meta.url), JSON.stringify(out));
console.log(Object.keys(out).length, 'positions');
