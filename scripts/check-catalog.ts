// Checks that every opening line in the catalog is legal.
import { Chess } from 'chess.js';
import { OPENINGS } from '../src/catalog.ts';

let bad = 0;
for (const o of OPENINGS) {
  const c = new Chess();
  for (const san of o.moves.split(' ')) {
    try { c.move(san); } catch { console.error(`${o.name}: illegal move ${san}`); bad++; break; }
  }
}
console.log(`${OPENINGS.length} openings checked, ${bad} bad`);
process.exit(bad ? 1 : 0);
