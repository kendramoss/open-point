// Checks that every opening line in the catalog and the trainer trees is legal.
import { Chess } from 'chess.js';
import { OPENINGS } from '../src/catalog.ts';
import { SOURCES, build } from '../src/repertoire.ts';

let bad = 0;
for (const o of OPENINGS) {
  const c = new Chess();
  for (const san of o.moves.split(' ')) {
    try { c.move(san); } catch { console.error(`${o.name}: illegal move ${san}`); bad++; break; }
  }
}
console.log(`${OPENINGS.length} catalog openings checked`);
for (const src of SOURCES) {
  try {
    const r = build(src);
    const mine = [...r.nodes.values()].filter((n) => n.mine).length;
    const noNote = [...r.nodes.values()].filter((n) => n.mine && !n.mine.note).length;
    const replies = [...r.nodes.values()].flatMap((n) => n.replies ?? []);
    const silent = replies.filter((x) => !x.note);
    console.log(`${r.name}: ${r.nodes.size} positions, ${mine} with your move (${noNote} without a note), ${replies.length} opponent replies (${silent.length} without a note)`);
    for (const x of silent) console.error(`  reply without a note: ${x.path}`);
    bad += noNote + silent.length;
  } catch (e) { console.error(String(e)); bad++; }
}
process.exit(bad ? 1 : 0);
