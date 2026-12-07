// The opening trainer.
//
// Learn:       goes through the lines of your tree one by one, most common first.
//              The computer follows the line and shows your move with its reason.
// Surprise me: no hints. The computer picks replies by how often people play them,
//              leans toward positions you got wrong or have not seen, and about one
//              time in four plays a move your tree does not cover. Then you use the
//              four questions (see routine.ts).

import { Chess, type Move } from 'chess.js';
import { Game, positionKey } from './game.ts';
import { linesOf, type LearnLine, type Repertoire, type Reply } from './repertoire.ts';
import * as srs from './srs.ts';
import * as store from './store.ts';
import { lessonsOf, record, tally, rate, SURPRISE } from './lessons.ts';
import { loadOpenings } from './openings.ts';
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
/** A feed message. `why` (the reason for a move) stays folded until you press Why?. */
interface Msg {
  html: string;
  tone: Tone;
  why?: string;
  open?: boolean;
}

const OFF_SCRIPT_CHANCE = 0.25;
const REPLY_DELAY = 550;
const FEED_VISIBLE = 3; // newest messages shown; older ones fold away

const learnKey = (rep: string) => `learn|${rep}`;

// Hints in Learn mode: the arrow and the move's name before you play. Kept on this device.
const HINTS_KEY = 'open-point:hints';
const hintsOn = () => localStorage.getItem(HINTS_KEY) !== 'off';

export class Trainer {
  busy = false;
  finished = false;
  private stopped = false;
  private offScript = false; // the opponent has left your tree
  private routineShown = false;
  private candidates: Promise<{ best?: { score: number }; moves: Candidate[] }> | null = null;

  // Learn mode: which line we are on
  private lines: LearnLine[] = [];
  private lineIndex = 0;

  // Score for the end card: your moves right first time
  private asked = new Set<string>();
  private missed = new Set<string>();

  private messages: Msg[] = [];
  private showAll = false;
  private prompt: number | null = null; // index of the "Play X" message in Learn mode

  private headEl: HTMLElement;
  private hintsBtn: HTMLElement;
  private feedEl: HTMLElement;
  private routineEl: HTMLElement;
  private endEl: HTMLElement;

  constructor(
    readonly rep: Repertoire,
    readonly mode: Mode,
    private host: Host,
    root: HTMLElement,
    private onEnd: () => void,
  ) {
    root.innerHTML = `
      <div class="train-head">
        <div class="train-title"></div>
        <div class="row tight">
          <button data-train="hints" hidden></button>
          <button data-train="restart">Restart</button>
          <button data-train="stop">Stop</button>
        </div>
      </div>
      <div class="endcard" hidden></div>
      <div class="routine" hidden></div>
      <div class="feed" aria-live="polite"></div>`;
    this.headEl = root.querySelector('.train-title')!;
    this.feedEl = root.querySelector('.feed')!;
    this.routineEl = root.querySelector('.routine')!;
    this.endEl = root.querySelector('.endcard')!;
    root.querySelector<HTMLElement>('[data-train=restart]')!.onclick = () => this.start();
    root.querySelector<HTMLElement>('[data-train=stop]')!.onclick = () => this.stop();
    this.hintsBtn = root.querySelector<HTMLElement>('[data-train=hints]')!;
    this.hintsBtn.hidden = mode !== 'learn';
    this.hintsBtn.onclick = () => {
      localStorage.setItem(HINTS_KEY, hintsOn() ? 'off' : 'on');
      this.renderHintsBtn();
      // Waiting for your move: show or hide this move's hint now.
      const node = this.node();
      if (this.prompt !== null && node?.mine && this.canMove()) this.showPrompt(node.mine.san, node.mine.note);
    };
    this.renderHintsBtn();
    loadOpenings().then(() => this.renderHead());
    if (mode === 'learn') {
      this.lines = linesOf(rep);
      this.lineIndex = (store.get<number>(learnKey(rep.id)) ?? 0) % this.lines.length;
    }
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
    this.stopped = false;
    this.finished = false;
    this.busy = false;
    this.offScript = false;
    this.routineShown = false;
    this.asked.clear();
    this.missed.clear();
    this.messages = [];
    this.showAll = false;
    this.prompt = null;
    this.routineEl.hidden = true;
    this.endEl.hidden = true;
    this.host.game.reset();
    this.host.setOrientation(this.rep.side);
    this.renderHead();
    if (this.mode === 'surprise') this.say('No hints. Play your opening.', 'info');
    this.next();
  }

  stop() {
    this.stopped = true;
    this.finished = true;
    this.host.setShapes([]);
    this.onEnd();
  }

  private renderHead() {
    if (this.mode === 'learn') {
      const lesson = lessonsOf(this.rep)[this.lineIndex];
      this.headEl.innerHTML = `<strong>${lesson.name}</strong> <span class="muted nowrap">· ${this.lineIndex + 1} of ${this.lines.length}</span> <span class="lvl lvl-${lesson.level.id}" title="${lesson.level.label}, about ${lesson.level.elo} Elo">${lesson.level.elo}</span>`;
    } else this.headEl.innerHTML = `<strong>${this.rep.name}</strong> <span class="muted nowrap">· Surprise me</span>`;
  }

  private renderHintsBtn() {
    const on = hintsOn();
    this.hintsBtn.textContent = on ? 'Hints on' : 'Hints off';
    this.hintsBtn.setAttribute('aria-pressed', String(on));
    this.hintsBtn.title = on ? 'Hide the arrow and the move before you play' : 'Show the arrow and the move before you play';
  }

  /** Learn mode: asks for your move, with or without the hint. The reason always shows once you play it. */
  private showPrompt(san: string, note?: string) {
    let html = 'Your move. What does your plan play here?';
    if (hintsOn()) {
      const m = this.host.game.chess().move(san);
      this.host.setShapes([{ orig: m.from, dest: m.to, brush: 'blue' }]);
      html = `Play <b>${san}</b>.`;
    } else this.host.setShapes([]);
    const why = hintsOn() ? note : undefined; // with hints off, the reason would give the move away
    if (this.prompt !== null) this.update(this.prompt, html, 'info', why);
    else this.prompt = this.say(html, 'info', why);
  }

  /** Learn mode: start at a given lesson. */
  startAt(index: number) {
    this.setLine(index);
    this.start();
  }

  private next() {
    if (this.stopped) return;
    const chess = this.host.game.chess();
    if (chess.isGameOver()) return this.finish(chess.isCheckmate() ? 'Checkmate. The line is over.' : 'The game is over.');
    if (chess.turn() === this.side) this.yourTurn();
    else this.theirTurn();
  }

  // ---------- your move ----------

  private yourTurn() {
    const node = this.node();
    if (this.mode === 'learn' && this.host.game.line.length >= this.lines[this.lineIndex].moves.length) {
      return this.finish();
    }
    if (node?.mine) {
      this.offScript = false; // back in the tree (a transposition counts too)
      this.routineEl.hidden = true;
      if (this.mode === 'learn') this.showPrompt(node.mine.san, node.mine.note);
      this.host.render();
      return;
    }
    if (this.offScript && !this.routineShown) {
      this.showRoutine();
      this.host.render();
      return;
    }
    this.finish();
  }

  /** Called by the board when you make a move. */
  userMove(from: string, to: string, promotion?: string) {
    if (!this.canMove()) return this.host.render();
    const before = this.host.game.fen();
    const key = this.key();
    const node = this.node();
    let played: Move;
    try {
      played = new Chess(before).move({ from, to, promotion });
    } catch {
      return this.host.render();
    }

    if (node?.mine) {
      this.asked.add(key);
      if (played.san === node.mine.san) {
        srs.pass(this.rep.id, key);
        this.host.setShapes([]);
        this.host.game.play(played.san);
        const text = `✓ <b>${played.san}</b>.`;
        // In Learn mode the "Play X" line turns into the tick instead of adding a new one.
        if (this.prompt !== null) this.update(this.prompt, text, 'good', node.mine.note);
        else this.say(text, 'good', node.mine.note);
        this.prompt = null;
        this.afterYourMove();
      } else {
        this.missed.add(key);
        srs.fail(this.rep.id, key);
        const right = new Chess(before).move(node.mine.san);
        this.host.setShapes([{ orig: right.from, dest: right.to, brush: 'blue' }]);
        this.say(
          `<b>${played.san}</b> is not your plan. Play <b>${node.mine.san}</b>.`,
          'bad',
          node.mine.note,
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
    if (this.offScript && !this.node()?.replies) return this.finish();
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
    const tip = better.length ? `Better was <b>${better[0].san}</b>: ${better[0].why.toLowerCase()}` : undefined;
    const label =
      rule && g.label === 'Playable, but' ? `Playable, but: ${rule.toLowerCase()}` : `${g.label}.${rule ? ` ${rule}` : ''}`;
    this.say(`<b>${played.san}</b>: ${label}`, g.tone, g.tone === 'good' ? undefined : tip);
  }

  // ---------- their move ----------

  private theirTurn() {
    const replies = this.node()?.replies;
    let fixed: string | undefined;
    if (this.mode === 'learn') {
      fixed = this.lines[this.lineIndex].moves[this.host.game.line.length];
      if (!fixed) return this.finish();
    } else if (!replies?.length) return this.finish();

    this.busy = true;
    this.host.render();
    const choose = async (): Promise<{ san: string; surprise: boolean }> => {
      if (fixed) return { san: fixed, surprise: false };
      if (Math.random() < OFF_SCRIPT_CHANCE) {
        const s = await this.surpriseMove(replies!);
        if (s) return { san: s, surprise: true };
      }
      return { san: this.pick(replies!).san, surprise: false };
    };
    const started = Date.now();
    choose().then(({ san, surprise }) => {
      if (this.stopped) return;
      setTimeout(
        () => {
          if (this.stopped) return; // you left the drill while they were "thinking"
          const reply = replies?.find((r) => r.san === san);
          this.host.game.play(san);
          this.busy = false;
          if (surprise) {
            this.offScript = true;
            this.routineShown = false;
            this.say(
              `They played <b>${san}</b>, not in your plan. Use the four questions.`,
              'them',
            );
          } else {
            this.say(`They played <b>${san}</b>.`, 'them', reply?.note);
          }
          this.next();
        },
        Math.max(0, REPLY_DELAY - (Date.now() - started)),
      );
    });
  }

  /** Weighted random reply. Replies leading to positions due for review count three times. */
  private pick(replies: Reply[]): Reply {
    const weights = replies.map((r) => {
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
      <div class="good-moves" hidden></div>
      <ol class="questions">
        <li><b>What does their move attack?</b><span class="answer" hidden>${q1.text}</span></li>
        <li><b>Is any of my pieces hanging?</b><span class="answer" hidden>${q2.text}</span></li>
        <li><b>Can I take something for free?</b><span class="answer" hidden>${q3.text}</span></li>
        <li><b>If not: develop a piece toward the centre, or castle.</b></li>
      </ol>
      <button class="primary" data-reveal>Show answers</button>`;
    this.scrollIntoView(this.routineEl);

    this.routineEl.querySelector<HTMLElement>('[data-reveal]')!.onclick = (e) => {
      (e.currentTarget as HTMLElement).hidden = true;
      for (const a of this.routineEl.querySelectorAll<HTMLElement>('.answer')) a.hidden = false;
      const shapes = [...q1.shapes, ...q2.shapes, ...q3.shapes];
      this.host.setShapes(shapes);
      // The good moves go at the top, so they are the first thing you see.
      const box = this.routineEl.querySelector<HTMLElement>('.good-moves')!;
      box.hidden = false;
      box.innerHTML = '<span class="muted">Finding good moves…</span>';
      this.scrollIntoView(this.routineEl);
      this.candidates!.then(({ moves }) => {
        box.innerHTML = moves.length
          ? `<b>Good moves here</b><ul>${moves.map((m) => `<li><b>${m.san}</b>: ${m.why}</li>`).join('')}</ul>`
          : 'Could not load Stockfish. Use the rules: develop a knight or bishop, or castle.';
        this.host.setShapes([...shapes, ...moves.map((m) => ({ orig: m.from, dest: m.to, brush: 'blue' as const }))]);
      });
    };
  }

  private prevFen() {
    const line = this.host.game.line;
    return line.length >= 2 ? line[line.length - 2].fen : this.host.game.startFen;
  }

  // ---------- end of a drill ----------

  private finish(note?: string) {
    this.finished = true;
    this.busy = false;
    this.prompt = null;
    this.host.setShapes([]);
    this.routineEl.hidden = true;
    const total = this.asked.size;
    const right = total - this.missed.size;
    const learn = this.mode === 'learn';
    const lastLine = learn && this.lineIndex === this.lines.length - 1;
    const title = note ?? (this.offScript ? 'Off-script practice done' : learn ? 'Lesson done' : 'Drill done');
    const score = total ? `You got ${right} of ${total} ${total === 1 ? 'move' : 'moves'} right first time.` : '';
    const lessonId = learn ? lessonsOf(this.rep)[this.lineIndex].id : SURPRISE;
    record(this.rep.id, lessonId, right, total);
    const t = tally(this.rep.id, lessonId);
    const overall = t && t.runs > 1 ? ` Overall: ${rate(t)}% over ${t.runs} tries.` : '';
    this.endEl.hidden = false;
    this.endEl.innerHTML = `
      <h4>${title}</h4>
      <p>${score}${overall}${learn && lastLine ? ' That was the last lesson. Next starts again from 1.' : ''}</p>
      <div class="row tight">
        <button class="primary" data-end="next">${learn ? 'Next lesson' : 'Next drill'}</button>
        <button data-end="again">${learn ? 'Try again' : 'Back to openings'}</button>
      </div>`;
    this.endEl.querySelector<HTMLElement>('[data-end=next]')!.onclick = () => {
      if (learn) this.setLine(this.lineIndex + 1);
      this.start();
    };
    this.endEl.querySelector<HTMLElement>('[data-end=again]')!.onclick = () => (learn ? this.start() : this.stop());
    this.scrollIntoView(this.endEl);
    this.host.render();
  }

  private setLine(i: number) {
    this.lineIndex = i % this.lines.length;
    store.set(learnKey(this.rep.id), this.lineIndex);
  }

  // ---------- feed ----------

  private say(html: string, tone: Tone, why?: string): number {
    this.messages.push({ html, tone, why: why?.trim() || undefined });
    this.renderFeed();
    return this.messages.length - 1;
  }

  private update(i: number, html: string, tone: Tone, why?: string) {
    this.messages[i] = { html, tone, why: why?.trim() || undefined, open: this.messages[i]?.open };
    this.renderFeed();
  }

  /** Newest message first, at the top, so you never scroll to find it. Older ones fold away below. */
  private renderFeed() {
    const hidden = this.showAll ? 0 : Math.max(0, this.messages.length - FEED_VISIBLE);
    const toggle = hidden
      ? `<button class="link" data-feed="more">Show ${hidden} earlier</button>`
      : this.showAll && this.messages.length > FEED_VISIBLE
        ? `<button class="link" data-feed="less">Show fewer</button>`
        : '';
    this.feedEl.innerHTML =
      this.messages
        .map((m, n) => ({ m, n }))
        .slice(hidden)
        .reverse()
        .map(
          ({ m, n }, i) => `
          <div class="msg msg-${m.tone}${i === 0 ? ' latest' : ''}">
            <div class="msg-main">
              <span>${m.html}</span>
              ${m.why ? `<button class="why-btn" data-why="${n}" aria-expanded="${!!m.open}">Why?</button>` : ''}
            </div>
            ${m.why && m.open ? `<p class="why-text">${m.why}</p>` : ''}
          </div>`,
        )
        .join('') + toggle;
    for (const b of this.feedEl.querySelectorAll<HTMLElement>('[data-why]'))
      b.onclick = () => {
        const m = this.messages[Number(b.dataset.why)];
        m.open = !m.open;
        this.renderFeed();
      };
    const t = this.feedEl.querySelector<HTMLElement>('[data-feed]');
    if (t)
      t.onclick = () => {
        this.showAll = t.dataset.feed === 'more';
        this.renderFeed();
      };
  }

  private scrollIntoView(el: HTMLElement) {
    requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }
}
