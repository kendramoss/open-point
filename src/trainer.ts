// The opening trainer.
//
// Learn:      the computer follows your tree and shows you each move with its reason.
// Surprise me: no hints. The computer picks replies by how often people play them,
//             leans toward positions you got wrong or have not seen, and about one
//             time in four plays a move your tree does not cover. Then you use the
//             four questions (see routine.ts).

import { Chess, type Move } from 'chess.js';
import { Game, positionKey } from './game.ts';
import type { Repertoire, Reply } from './repertoire.ts';
import * as srs from './srs.ts';
import { analyse } from './engine.ts';
import {
  freeCaptures,
  goodMoves,
  grade,
  hanging,
  ruleBroken,
  uciToMove,
  whatItAttacks,
  type Arrow,
  type Candidate,
} from './routine.ts';

export type Mode = 'learn' | 'surprise';

export interface Host {
  game: Game;
  render(): void;
  setOrientation(side: 'white' | 'black'): void;
  setShapes(shapes: Arrow[]): void;
}

type Tone = 'them' | 'good' | 'bad' | 'info' | 'ok';

const OFF_SCRIPT_CHANCE = 0.25;
const REPLY_DELAY = 550;

export class Trainer {
  busy = false;
  finished = false;
  private offScript = false; // the opponent has left your tree
  private routineShown = false;
  private candidates: Promise<{ best?: { score: number }; moves: Candidate[] }> | null = null;
  private feed: HTMLElement;
  private routineEl: HTMLElement;
  private stopped = false;

  constructor(
    readonly rep: Repertoire,
    readonly mode: Mode,
    private host: Host,
    root: HTMLElement,
    private onEnd: () => void,
  ) {
    root.innerHTML = `
      <div class="train-head">
        <div><strong>${rep.name}</strong> <span class="muted">· ${mode === 'learn' ? 'Learn' : 'Surprise me'}</span></div>
        <div class="row tight">
          <button data-train="restart">Restart</button>
          <button data-train="stop">Stop</button>
        </div>
      </div>
      <div class="feed" aria-live="polite"></div>
      <div class="routine" hidden></div>`;
    this.feed = root.querySelector('.feed')!;
    this.routineEl = root.querySelector('.routine')!;
    root.querySelector<HTMLElement>('[data-train=restart]')!.onclick = () => this.start();
    root.querySelector<HTMLElement>('[data-train=stop]')!.onclick = () => this.stop();
  }

  private get side() {
    return this.rep.side === 'white' ? 'w' : 'b';
  }

  private key() {
    return positionKey(this.host.game.fen());
  }

  private node() {
    return this.rep.nodes.get(this.key());
  }

  /** Whether the board should accept your move right now. */
  canMove(): boolean {
    return !this.busy && !this.finished && this.host.game.chess().turn() === this.side;
  }

  start() {
    this.host.game.reset();
    this.host.setOrientation(this.rep.side);
    this.feed.innerHTML = '';
    this.routineEl.hidden = true;
    this.offScript = false;
    this.routineShown = false;
    this.finished = false;
    this.say(
      this.mode === 'learn'
        ? 'Play the move shown by the blue arrow. Read why it is played.'
        : 'Play your opening. No hints this time, and expect surprises.',
      'info',
    );
    this.next();
  }

  stop() {
    this.stopped = true;
    this.finished = true;
    this.host.setShapes([]);
    this.onEnd();
  }

  private next() {
    if (this.stopped) return;
    this.host.setShapes([]);
    const chess = this.host.game.chess();
    if (chess.isGameOver()) return this.finish(chess.isCheckmate() ? 'Checkmate. The line is over.' : 'The game is over.');
    if (chess.turn() === this.side) this.yourTurn();
    else this.theirTurn();
  }

  // ---------- your move ----------

  private yourTurn() {
    const node = this.node();
    if (node?.mine) {
      this.offScript = false; // back in the tree (a transposition counts too)
      this.routineEl.hidden = true;
      if (this.mode === 'learn') {
        const m = this.host.game.chess().move(node.mine.san);
        this.host.setShapes([{ orig: m.from, dest: m.to, brush: 'blue' }]);
        this.say(`Play <b>${node.mine.san}</b>. ${node.mine.note ?? ''}`, 'info');
      }
      this.host.render();
      return;
    }
    if (this.offScript && !this.routineShown) {
      this.showRoutine();
      this.host.render();
      return;
    }
    this.finish('You reached the end of this line. Well done.');
  }

  /** Called by the board when you make a move. */
  userMove(from: string, to: string, promotion?: string) {
    if (!this.canMove()) return this.host.render();
    const before = this.host.game.fen();
    const key = this.key();
    const node = this.node();
    const test = new Chess(before);
    let played: Move;
    try {
      played = test.move({ from, to, promotion });
    } catch {
      return this.host.render();
    }

    if (node?.mine) {
      if (played.san === node.mine.san) {
        srs.pass(this.rep.id, key);
        this.host.game.play(played.san);
        if (this.mode !== 'learn') this.say(`✓ <b>${played.san}</b>. ${node.mine.note ?? ''}`, 'good');
        else this.say(`✓ <b>${played.san}</b>`, 'good');
        this.afterYourMove();
      } else {
        srs.fail(this.rep.id, key);
        const right = new Chess(before).move(node.mine.san);
        this.host.setShapes([{ orig: right.from, dest: right.to, brush: 'blue' }]);
        this.say(
          `<b>${played.san}</b> is not your plan. Here you play <b>${node.mine.san}</b>. ${node.mine.note ?? ''} Try it.`,
          'bad',
        );
        this.host.render(); // puts the piece back
      }
      return;
    }

    // Off script: any move is allowed, and Stockfish grades it.
    const line = this.host.game.line;
    const myLastTo = line.length >= 2 ? line[line.length - 2].to : undefined;
    const rule = ruleBroken(new Chess(before), played, myLastTo);
    this.host.game.play(played.san);
    this.host.setShapes([]);
    this.routineEl.hidden = true;
    this.busy = true;
    this.host.render();
    this.gradeOffScript(played, rule).finally(() => {
      this.busy = false;
      this.afterYourMove();
    });
  }

  private afterYourMove() {
    this.host.render();
    const node = this.node();
    if (this.offScript && !node?.replies) {
      return this.finish('That was the off-script part. Restart to try another line.');
    }
    setTimeout(() => this.next(), REPLY_DELAY);
  }

  private async gradeOffScript(played: Move, rule: string | null) {
    const cands = await this.candidates;
    const bestScore = cands?.best?.score;
    const after = await analyse(this.host.game.fen(), { depth: 12 });
    if (bestScore === undefined || !after[0]) return;
    const loss = bestScore - -after[0].score;
    let g = grade(loss);
    // A move can be fine for Stockfish and still break a basic rule. Say so.
    if (rule && g.tone === 'good') g = { label: 'Playable, but', tone: 'ok' };
    const better = cands!.moves.filter((c) => c.san !== played.san);
    const tip = better.length ? ` Better was <b>${better[0].san}</b>: ${better[0].why.toLowerCase()}` : '';
    const label = rule && g.label === 'Playable, but' ? `Playable, but: ${rule.toLowerCase()}` : `${g.label}.${rule ? ` ${rule}` : ''}`;
    this.say(`<b>${played.san}</b>: ${label}${g.tone === 'good' ? '' : tip}`, g.tone);
  }

  // ---------- their move ----------

  private theirTurn() {
    const replies = this.node()?.replies;
    if (!replies?.length && !this.offScript) return this.finish('You reached the end of this line. Well done.');
    this.busy = true;
    this.host.render();
    const choose = async (): Promise<{ san: string; reply?: Reply; surprise: boolean }> => {
      if (this.mode === 'surprise' && replies?.length && Math.random() < OFF_SCRIPT_CHANCE) {
        const s = await this.surpriseMove(replies);
        if (s) return { san: s, surprise: true };
      }
      const reply = this.pick(replies ?? []);
      return { san: reply.san, reply, surprise: false };
    };
    const started = Date.now();
    choose().then(({ san, reply, surprise }) => {
      if (this.stopped) return;
      setTimeout(() => {
        this.host.game.play(san);
        this.busy = false;
        if (surprise) {
          this.offScript = true;
          this.routineShown = false;
          this.say(`They played <b>${san}</b>. This is <b>not</b> in your plan. Don't panic: use the four questions.`, 'them');
        } else {
          this.say(`They played <b>${san}</b>. ${reply?.note ?? ''}`, 'them');
        }
        this.next();
      }, Math.max(0, REPLY_DELAY - (Date.now() - started)));
    });
  }

  /** Weighted random reply. In Surprise mode, replies leading to due positions count three times. */
  private pick(replies: Reply[]): Reply {
    const weights = replies.map((r) => {
      if (this.mode !== 'surprise') return r.weight;
      const c = this.host.game.chess();
      c.move(r.san);
      return r.weight * (srs.isDue(this.rep.id, positionKey(c.fen())) ? 3 : 1);
    });
    let roll = Math.random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < replies.length; i++) if ((roll -= weights[i]) <= 0) return replies[i];
    return replies[replies.length - 1];
  }

  /** A sensible move that is not in your tree: one of Stockfish's top moves. */
  private async surpriseMove(replies: Reply[]): Promise<string | null> {
    const fen = this.host.game.fen();
    const lines = await analyse(fen, { depth: 10, multipv: 12 }).catch(() => []);
    if (!lines.length) return null;
    const chess = new Chess(fen);
    const known = new Set(replies.map((r) => r.san));
    const pool = lines
      .filter((l) => l.score >= lines[0].score - 200)
      .map((l) => {
        const m = chess.move(uciToMove(l.pv[0]));
        chess.undo();
        return m.san;
      })
      .filter((san) => !known.has(san));
    return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
  }

  // ---------- the four questions ----------

  private showRoutine() {
    this.routineShown = true;
    const chess = this.host.game.chess();
    const last = new Chess(this.prevFen()).move(this.host.game.lastMove()!.san);
    const q1 = whatItAttacks(chess, last);
    const q2 = hanging(chess);
    const q3 = freeCaptures(chess);
    this.candidates = goodMoves(chess.fen()).catch(() => ({ moves: [] }));

    this.routineEl.hidden = false;
    this.routineEl.innerHTML = `
      <h4>The four questions</h4>
      <ol class="questions">
        <li><b>What does their move attack?</b><span class="answer" hidden>${q1.text}</span></li>
        <li><b>Is any of my pieces hanging?</b><span class="answer" hidden>${q2.text}</span></li>
        <li><b>Can I take something for free?</b><span class="answer" hidden>${q3.text}</span></li>
        <li><b>If not: develop a piece toward the centre, or castle.</b><span class="answer q4" hidden>Thinking…</span></li>
      </ol>
      <p class="muted small">Think about each one, then check your answers. You can play any move.</p>
      <button class="primary" data-reveal>Show answers</button>`;

    this.routineEl.querySelector<HTMLElement>('[data-reveal]')!.onclick = (e) => {
      (e.currentTarget as HTMLElement).hidden = true;
      for (const a of this.routineEl.querySelectorAll<HTMLElement>('.answer')) a.hidden = false;
      const shapes = [...q1.shapes, ...q2.shapes, ...q3.shapes];
      this.host.setShapes(shapes);
      this.candidates!.then(({ moves }) => {
        const el = this.routineEl.querySelector<HTMLElement>('.q4')!;
        el.innerHTML = moves.length
          ? `Good moves here: ${moves.map((m) => `<b>${m.san}</b> (${m.why.replace(/\.$/, '').toLowerCase()})`).join('; ')}.`
          : 'Could not load Stockfish. Use the rules: develop a knight or bishop, or castle.';
        this.host.setShapes([...shapes, ...moves.map((m) => ({ orig: m.from, dest: m.to, brush: 'blue' as const }))]);
      });
    };
  }

  private prevFen() {
    const line = this.host.game.line;
    return line.length >= 2 ? line[line.length - 2].fen : this.host.game.startFen;
  }

  // ---------- feed ----------

  private say(html: string, tone: Tone) {
    const p = document.createElement('p');
    p.className = `msg msg-${tone}`;
    p.innerHTML = html;
    this.feed.append(p);
    this.feed.scrollTop = this.feed.scrollHeight;
  }

  private finish(text: string) {
    this.finished = true;
    this.busy = false;
    this.say(text, 'info');
    this.host.render();
  }
}
