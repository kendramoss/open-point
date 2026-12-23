// The opening trainer.
//
// Learn:       goes through the lines of your tree one by one, most common first.
//              The computer follows the line and shows your move with its reason.
// Frenzy:      no hints, no Next button. Openings run back to back until you exit.
//              The computer picks replies by how often people play them, and about one
//              time in four plays a move your tree does not cover (Stockfish grades your
//              answer). Each opening ends with a green tick or a red cross on the board.
//              A wrong move ends that opening: it shows the right move, names the opening
//              and adds it to a list of openings you got wrong (saved, see misses.ts).
//              A good move that is just not your plan is not counted as wrong.
//              The right/wrong counts are for this session only.

import { Chess, type Move } from 'chess.js';
import { Game, positionKey } from './game.ts';
import { linesOf, type LearnLine, type Repertoire, type Reply } from './repertoire.ts';
import * as srs from './srs.ts';
import * as store from './store.ts';
import * as misses from './misses.ts';
import { lessonsOf, record, tally, rate } from './lessons.ts';
import { loadOpenings, nameFor } from './openings.ts';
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

export type Mode = 'learn' | 'frenzy';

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
const MISSED_BOOST = 4; // replies leading to an opening you got wrong come up this much more
const GOOD_LOSS = 90; // a move this close to the best (centipawns) is still a good move
const FEED_VISIBLE = 3; // newest messages shown; older ones fold away
const FRENZY_WRONG_PAUSE = 2600; // time to read the right move and the opening name
const FRENZY_RIGHT_PAUSE = 1200; // gap after an opening you got right
const VERDICT_SHOW = 1000; // how long the tick or cross stays on the board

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

  // Frenzy: counts for this session only (the misses themselves are saved in misses.ts)
  private frenzy = { right: 0, wrong: 0, done: 0 };
  private missedOpenings = new Map<string, number>(); // opening name -> times got wrong
  private missedNow = new Map<string, { path: string[]; right: string }>(); // by position, for the pattern line
  private toldPlan = new Set<string>(); // positions in this opening where you were shown the plan's move
  private openingFailed = false; // a wrong move in the opening being played
  private ending = false; // tick/cross showing, next opening coming
  private run = 0; // bumps on every start/stop, so timers from an old drill do nothing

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
          <button data-train="restart"${mode === 'frenzy' ? ' hidden' : ''}>Restart</button>
          <button data-train="stop">${mode === 'frenzy' ? 'Exit' : 'Stop'}</button>
        </div>
      </div>
      <div class="frenzy-missed" hidden></div>
      <div class="endcard" hidden></div>
      <div class="routine" hidden></div>
      <div class="feed" aria-live="polite"></div>`;
    this.headEl = root.querySelector('.train-title')!;
    this.feedEl = root.querySelector('.feed')!;
    this.routineEl = root.querySelector('.routine')!;
    this.endEl = root.querySelector('.endcard')!;
    root.querySelector<HTMLElement>('[data-train=restart]')!.onclick = () => this.start();
    root.querySelector<HTMLElement>('[data-train=stop]')!.onclick = () => {
      // Exit from Frenzy clears the board; Stop in Learn leaves the position to look at.
      if (mode === 'frenzy') {
        this.host.game.reset();
        this.host.setOrientation('white');
      }
      this.stop();
    };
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
    this.run++;
    this.stopped = false;
    this.finished = false;
    this.openingFailed = false;
    this.ending = false;
    this.busy = false;
    this.offScript = false;
    this.routineShown = false;
    this.asked.clear();
    this.missed.clear();
    this.toldPlan.clear();
    // Frenzy keeps the feed between openings, so the last result stays readable.
    if (!(this.mode === 'frenzy' && this.frenzy.done)) this.messages = [];
    this.showAll = false;
    this.prompt = null;
    this.routineEl.hidden = true;
    this.endEl.hidden = true;
    this.host.game.reset();
    this.host.setOrientation(this.rep.side);
    this.renderHead();
    if (this.mode === 'frenzy') this.say(this.frenzy.done ? 'Next opening.' : 'Frenzy! No hints. Keep going until you exit.', 'info');
    this.next();
  }

  stop() {
    this.run++;
    this.stopped = true;
    this.finished = true;
    this.host.setShapes([]);
    this.onEnd();
  }

  private renderHead() {
    if (this.mode === 'learn') {
      const lesson = lessonsOf(this.rep)[this.lineIndex];
      this.headEl.innerHTML = `<strong>${lesson.name}</strong> <span class="muted nowrap">· ${this.lineIndex + 1} of ${this.lines.length}</span> <span class="lvl lvl-${lesson.level.id}" title="${lesson.level.label}, about ${lesson.level.elo} Elo">${lesson.level.elo}</span>`;
    } else {
      this.headEl.innerHTML = `<strong>${this.rep.name}</strong> <span class="muted nowrap">· Frenzy</span>
        <span class="frenzy-count nowrap">${this.frenzyScore()}</span>`;
      this.renderMissed();
    }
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
    if (this.offScript && !this.routineShown && this.mode === 'frenzy') {
      // No four-questions card in Frenzy: just play a move, Stockfish grades it.
      this.routineShown = true;
      this.candidates = goodMoves(this.host.game.fen()).catch(() => ({ moves: [] }));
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
        if (this.mode !== 'frenzy') srs.pass(this.rep.id, key);
        this.host.setShapes([]);
        this.host.game.play(played.san);
        const text = `✓ <b>${played.san}</b>.${this.creditRight(key)}`;
        // In Learn mode the "Play X" line turns into the tick instead of adding a new one.
        if (this.prompt !== null) this.update(this.prompt, text, 'good', node.mine.note);
        else this.say(text, 'good', node.mine.note);
        this.prompt = null;
        this.afterYourMove();
      } else if (this.mode === 'frenzy') {
        void this.gradeNotPlan(played, node.mine.san, node.mine.note);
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
    if (this.ending) return;
    this.host.render();
    if (this.offScript && !this.node()?.replies) return this.finish();
    const run = this.run;
    setTimeout(() => run === this.run && this.next(), REPLY_DELAY);
  }

  private async gradeOffScript(played: Move, rule: string | null) {
    const cands = await this.candidates;
    const bestScore = cands?.best?.score;
    const after = await analyse(this.host.game.fen(), { depth: 12 });
    if (bestScore === undefined || !after[0]) {
      if (this.mode === 'frenzy') this.say(`<b>${played.san}</b>: could not grade this one (Stockfish did not load).`, 'info');
      return;
    }
    const loss = bestScore - -after[0].score;
    let g = grade(loss);
    // A move can be fine for Stockfish and still break a basic rule. Say so.
    if (rule && g.tone === 'good') g = { label: 'Playable, but', tone: 'ok' };
    const better = cands!.moves.filter((c) => c.san !== played.san);
    const tip = better.length ? `Better was <b>${better[0].san}</b>: ${better[0].why.toLowerCase()}` : undefined;
    const label =
      rule && g.label === 'Playable, but' ? `Playable, but: ${rule.toLowerCase()}` : `${g.label}.${rule ? ` ${rule}` : ''}`;
    if (this.mode === 'frenzy') {
      const ok = g.tone === 'good' || g.tone === 'ok';
      const line = this.host.game.line.slice(0, -1); // up to the position you had to answer
      const key = positionKey(line[line.length - 1].fen);
      if (!ok) this.markMissed(key, line, better[0]?.san);
      const where = ok ? this.creditRight(key) : ` ${this.gameName(line)}`;
      this.say(`<b>${played.san}</b>: ${label}${where}`, g.tone, ok ? undefined : tip);
      return;
    }
    this.say(`<b>${played.san}</b>: ${label}`, g.tone, g.tone === 'good' ? undefined : tip);
  }

  // ---------- frenzy ----------

  /** The opening's name from the moves so far, or the repertoire's name before any is known. */
  private openingName(line = this.host.game.line): string {
    return nameFor(line.map((p) => p.fen))?.name ?? this.rep.name;
  }

  /** "This is the Italian Game: Two Knights Defense." */
  private gameName(line = this.host.game.line): string {
    return `This is the <b>${this.openingName(line)}</b>.`;
  }

  /** Frenzy: this opening goes on the list of ones you got wrong. */
  private markMissed(key: string, line: Game['line'], right?: string) {
    this.openingFailed = true;
    const name = this.openingName(line);
    this.missedOpenings.set(name, (this.missedOpenings.get(name) ?? 0) + 1);
    if (!right) return;
    const path = line.map((p) => p.san);
    this.missedNow.set(key, { path, right });
    misses.add(this.rep.id, key, path, right);
  }

  /** Frenzy: you got a position right without being shown the move. Says so if that clears it from your list. */
  private creditRight(key: string): string {
    if (this.mode !== 'frenzy' || this.toldPlan.has(key)) return '';
    return misses.gotRight(this.rep.id, key) ? ' Fixed: this one is off your list.' : '';
  }

  /**
   * Frenzy: you left your plan. Stockfish decides if it was a good move anyway.
   * Good: not counted, you see the plan's move and play it. Otherwise it is wrong.
   */
  private async gradeNotPlan(played: Move, planSan: string, note?: string) {
    const run = this.run;
    const before = this.host.game.fen();
    const line = this.host.game.line;
    const rule = ruleBroken(new Chess(before), played, line.length >= 2 ? line[line.length - 2].to : undefined);
    this.busy = true;
    const verdict = rule ? { good: false, text: rule } : await this.compare(before, played.san, planSan);
    if (run !== this.run) return;
    this.busy = false;
    if (!verdict.good) return this.frenzyWrong(played.san, planSan, note, verdict.text);
    this.toldPlan.add(this.key());
    const plan = new Chess(before).move(planSan);
    this.host.setShapes([{ orig: plan.from, dest: plan.to, brush: 'blue' }]);
    this.say(`<b>${played.san}</b> is a good move, but not your plan. Play <b>${planSan}</b>.`, 'ok', note);
    this.host.render(); // puts the piece back
  }

  /** Is this move about as good as the best one, or at least as good as the plan's? */
  private async compare(fen: string, san: string, planSan: string): Promise<{ good: boolean; text: string }> {
    const after = (s: string) => {
      const c = new Chess(fen);
      c.move(s);
      return c;
    };
    if (after(san).isCheckmate()) return { good: true, text: '' };
    try {
      const [best, mine, plan] = await Promise.all([
        analyse(fen, { depth: 12 }),
        analyse(after(san).fen(), { depth: 12 }),
        analyse(after(planSan).fen(), { depth: 12 }),
      ]);
      if (!best[0] || !mine[0] || !plan[0]) return { good: false, text: '' };
      const score = -mine[0].score;
      const planScore = -plan[0].score;
      const loss = Math.max(best[0].score, planScore) - score;
      return { good: loss <= GOOD_LOSS || score >= planScore, text: `${grade(loss).label}.` };
    } catch {
      return { good: false, text: '' }; // no Stockfish: only the plan's move counts
    }
  }

  /** Frenzy: a wrong move. Show the right move, name the opening, then go to the next opening. */
  private frenzyWrong(playedSan: string, rightSan: string, note?: string, reason = '') {
    this.markMissed(this.key(), this.host.game.line, rightSan);
    const right = this.host.game.chess().move(rightSan);
    this.host.setShapes([{ orig: right.from, dest: right.to, brush: 'blue' }]);
    this.say(`✗ <b>${playedSan}</b>. ${reason ? `${reason} ` : ''}${this.gameName()} Your plan plays <b>${rightSan}</b>.`, 'bad', note);
    this.host.render(); // puts the piece back
    this.frenzyNext();
  }

  /** The list of openings you got wrong this session, under the counts. */
  private renderMissed() {
    const el = this.headEl.closest('.train-head')!.parentElement!.querySelector<HTMLElement>('.frenzy-missed')!;
    el.hidden = this.mode !== 'frenzy' || !this.missedOpenings.size;
    el.innerHTML = this.missedReport();
  }

  /** HTML list of the openings you got wrong, or '' if none. Used here and after you exit. */
  missedReport(): string {
    if (!this.missedOpenings.size) return '';
    return misses.listHtml('Openings you got wrong', this.missedOpenings, [...this.missedNow.values()]);
  }

  /** "5 right · 2 wrong · 7 openings" */
  frenzyScore(): string {
    const f = this.frenzy;
    return `<span class="fc-good">${f.right} right</span> · <span class="fc-bad">${f.wrong} wrong</span> · ${f.done} ${f.done === 1 ? 'opening' : 'openings'}`;
  }

  /** A big tick or cross over the board for a moment. */
  private verdict(ok: boolean) {
    const wrap = document.querySelector<HTMLElement>('.board-wrap');
    if (!wrap) return;
    wrap.querySelector('.verdict')?.remove();
    const el = document.createElement('div');
    el.className = `verdict verdict-${ok ? 'good' : 'bad'}`;
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', ok ? 'Right' : 'Wrong');
    // Flat marks drawn in SVG, so they look the same on every device (not the system's emoji).
    el.innerHTML = ok
      ? '<svg viewBox="0 0 100 100"><rect width="100" height="100" rx="18" fill="#2fa84f"/><path d="M24 52 L42 70 L77 32" fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/></svg>'
      : '<svg viewBox="0 0 100 100"><path d="M18 18 L82 82 M82 18 L18 82" stroke="#e5383b" stroke-width="20" stroke-linecap="round"/></svg>';
    wrap.append(el);
    setTimeout(() => el.classList.add('fade'), VERDICT_SHOW);
    setTimeout(() => el.remove(), VERDICT_SHOW + 400);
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
        const s = this.missedSurprise(replies!) ?? (await this.surpriseMove(replies!));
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
              this.mode === 'frenzy'
                ? `They played <b>${san}</b>, not in your plan. Find a good move.`
                : `They played <b>${san}</b>, not in your plan. Use the four questions.`,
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

  private played() {
    return this.host.game.line.map((p) => p.san);
  }

  /** Half the time: a move outside your plan that you answered badly before. */
  private missedSurprise(replies: Reply[]): string | null {
    const known = new Set(replies.map((r) => r.san));
    const legal = new Set(this.host.game.chess().moves());
    const again = [...misses.leadsFrom(this.rep.id, this.played())].filter((s) => !known.has(s) && legal.has(s));
    return again.length && Math.random() < 0.5 ? again[Math.floor(Math.random() * again.length)] : null;
  }

  /**
   * Weighted random reply. Replies leading to positions due for review count three times,
   * and replies leading to an opening you got wrong count more still.
   */
  private pick(replies: Reply[]): Reply {
    const missed = misses.leadsFrom(this.rep.id, this.played());
    const weights = replies.map((r) => {
      const c = this.host.game.chess();
      c.move(r.san);
      return r.weight * (srs.isDue(this.rep.id, positionKey(c.fen())) ? 3 : 1) * (missed.has(r.san) ? MISSED_BOOST : 1);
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
    if (this.mode === 'frenzy') return this.frenzyNext();
    this.finished = true;
    this.busy = false;
    this.prompt = null;
    this.host.setShapes([]);
    this.routineEl.hidden = true;
    const total = this.asked.size;
    const right = total - this.missed.size;
    const lastLine = this.lineIndex === this.lines.length - 1;
    const title = note ?? (this.offScript ? 'Off-script practice done' : 'Lesson done');
    const score = total ? `You got ${right} of ${total} ${total === 1 ? 'move' : 'moves'} right first time.` : '';
    const lessonId = lessonsOf(this.rep)[this.lineIndex].id;
    record(this.rep.id, lessonId, right, total);
    const t = tally(this.rep.id, lessonId);
    const overall = t && t.runs > 1 ? ` Overall: ${rate(t)}% over ${t.runs} tries.` : '';
    this.endEl.hidden = false;
    this.endEl.innerHTML = `
      <h4>${title}</h4>
      <p>${score}${overall}${lastLine ? ' That was the last lesson. Next starts again from 1.' : ''}</p>
      <div class="row tight">
        <button class="primary" data-end="next">Next lesson</button>
        <button data-end="again">Try again</button>
      </div>`;
    this.endEl.querySelector<HTMLElement>('[data-end=next]')!.onclick = () => {
      this.setLine(this.lineIndex + 1);
      this.start();
    };
    this.endEl.querySelector<HTMLElement>('[data-end=again]')!.onclick = () => this.start();
    this.scrollIntoView(this.endEl);
    this.host.render();
  }

  /** Frenzy: the opening is over. Tick or cross, count it, then start the next one by itself. */
  private frenzyNext() {
    if (this.ending) return;
    this.ending = true;
    this.busy = true; // board locked during the gap
    this.prompt = null;
    const ok = !this.openingFailed;
    this.frenzy[ok ? 'right' : 'wrong']++;
    this.frenzy.done++;
    if (ok) this.say(`✓ All right: <b>${this.openingName()}</b>.`, 'good');
    this.renderHead();
    this.verdict(ok);
    this.host.render();
    const run = this.run;
    setTimeout(
      () => {
        if (run !== this.run) return;
        this.host.setShapes([]);
        this.start();
      },
      ok ? FRENZY_RIGHT_PAUSE : FRENZY_WRONG_PAUSE,
    );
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
