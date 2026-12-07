// The Review tab: pick a Chess.com game (or paste a PGN), then Stockfish
// grades every move. Click a move to see it on the board with the better move.

import type { Game } from './game.ts';
import type { Square } from 'chess.js';
import {
  library,
  addToLibrary,
  checkNewGames,
  clearChessCom,
  lastChecked,
  chessComGame,
  chessComGameId,
  parseGame,
  review,
  cached,
  repertoireNote,
  GRADE_MARK,
  gradeTry,
  GRADE_NAME,
  type GameInfo,
  type Grade,
  type Review,
  type MoveReview,
} from './review.ts';
import { warmUp } from './engine.ts';

interface Host {
  game: Game;
  render: () => void;
  setOrientation: (side: 'white' | 'black') => void;
  setShapes: (shapes: { orig: Square; dest?: Square; brush: string }[]) => void;
  leaveDrill: () => void;
}

const USER_KEY = 'open-point:chesscom';
const RECHECK = 5 * 60 * 1000; // look for new Chess.com games at most this often

function agoText(t: number) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
}

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const moveNo = (m: MoveReview) => `${Math.ceil(m.ply / 2)}${m.color === 'w' ? '.' : '…'}`;

export class ReviewUI {
  private current: GameInfo | null = null;
  private side: 'white' | 'black' = 'white';
  private result: Review | null = null;
  private progress = { done: 0, total: 0 };
  private runId = 0; // bumps when you leave a review, so the old analysis stops
  private gameSans: string[] = []; // the game's moves, kept so your own tries never lose it
  private tryKey = ''; // the try being graded, so an old answer can't overwrite a newer one
  private tryText = '';
  private shownGrades = new Set<Grade>(['blunder', 'mistake']); // which of your errors are listed

  constructor(
    private root: HTMLElement,
    private host: Host,
  ) {}

  private get user() {
    return localStorage.getItem(USER_KEY) ?? 'kmhere';
  }

  /** Shows the tab: the review you were on, or the game list. */
  show() {
    if (this.current) this.renderReview();
    else this.renderList();
    this.checkForNew(); // only asks Chess.com if it hasn't in the last few minutes
  }

  // ---------- game list ----------

  private checking = false;
  private checkNote = '';
  private editingUser = false;

  private outcome(g: GameInfo, me: 'white' | 'black') {
    const won = (g.result === '1-0' && me === 'white') || (g.result === '0-1' && me === 'black');
    return g.result === '1/2-1/2' ? 'Draw' : g.result === '*' ? '' : won ? 'Win' : 'Loss';
  }

  /** Looks for new Chess.com games in the background, at most every few minutes. */
  private async checkForNew(force = false) {
    if (this.checking || (!force && Date.now() - lastChecked() < RECHECK)) return;
    this.checking = true;
    this.checkNote = 'Checking Chess.com for new games…';
    if (!this.current) this.renderList();
    try {
      const n = await checkNewGames(this.user);
      this.checkNote = n ? `${n} new ${n === 1 ? 'game' : 'games'} from Chess.com.` : 'No new games on Chess.com.';
    } catch (x) {
      // Short here: the full advice shows if you paste a link.
      this.checkNote = (x as Error).message.startsWith('Could not reach')
        ? "Couldn't reach Chess.com (some Wi-Fi blocks chess sites). You can paste a game below."
        : (x as Error).message;
    }
    this.checking = false;
    if (!this.current) this.renderList();
  }

  private renderList() {
    const games = library();
    const rows = games
      .map((g) => {
        const me = this.sideOf(g);
        const opp = me === 'white' ? g.black : g.white;
        const oppElo = me === 'white' ? g.blackElo : g.whiteElo;
        const outcome = this.outcome(g, me);
        const done = cached(g.id);
        return `
          <button class="game-row" data-game="${g.id}">
            <span class="game-main">
              <b>vs ${esc(opp)}</b>${oppElo ? ` <span class="muted">(${esc(oppElo)})</span>` : ''}
              <span class="muted small">${[me === 'white' ? 'as White' : 'as Black', g.timeClass ?? (g.source === 'pasted' ? 'pasted' : ''), g.date].filter(Boolean).map((x) => esc(x!)).join(' · ')}</span>
            </span>
            <span class="outcome outcome-${outcome.toLowerCase()}">${outcome}</span>
            <span class="game-acc${done ? '' : ' muted'}">${done ? `${done.accuracy[me === 'white' ? 'w' : 'b']}%` : 'Review'}</span>
          </button>`;
      })
      .join('');
    const ago = lastChecked() ? `Checked ${agoText(lastChecked())}.` : '';
    this.root.innerHTML = `
      <div class="cc-line">
        ${
          this.editingUser
            ? `<form class="row tight" data-r="user">
                 <input id="cc-user" value="${esc(this.user)}" autocomplete="off" spellcheck="false" aria-label="Chess.com username" />
                 <button type="submit" class="primary">Save</button>
               </form>`
            : `<span>Chess.com: <b>${esc(this.user)}</b> <button class="link" data-r="edit">Change</button></span>
               <button data-r="check" ${this.checking ? 'disabled' : ''}>${this.checking ? 'Checking…' : 'Check for new games'}</button>`
        }
      </div>
      <p class="muted small cc-note">${esc(this.checkNote || ago)}</p>
      ${games.length ? `<div class="game-list">${rows}</div>` : '<p class="muted">No games yet. They appear here once Chess.com is reached, or when you paste one.</p>'}
      <details class="other-way" ${games.length ? '' : 'open'}>
        <summary>Paste a game link or PGN</summary>
        <textarea id="review-pgn" rows="5" placeholder="A Chess.com game link, or the PGN (on Chess.com: open the game, press Share, then PGN, then Copy)."></textarea>
        <p class="paste-error pgn-error" hidden></p>
        <button class="primary" data-r="pgn">Review</button>
      </details>`;

    const edit = this.root.querySelector<HTMLElement>('[data-r=edit]');
    if (edit)
      edit.onclick = () => {
        this.editingUser = true;
        this.renderList();
        this.root.querySelector<HTMLInputElement>('#cc-user')!.focus();
      };
    const form = this.root.querySelector<HTMLFormElement>('[data-r=user]');
    if (form)
      form.onsubmit = (e) => {
        e.preventDefault();
        const name = this.root.querySelector<HTMLInputElement>('#cc-user')!.value.trim();
        this.editingUser = false;
        if (name && name.toLowerCase() !== this.user.toLowerCase()) {
          localStorage.setItem(USER_KEY, name);
          clearChessCom(); // another player's games: start fresh
          this.checkForNew(true);
        }
        this.renderList();
      };
    const check = this.root.querySelector<HTMLElement>('[data-r=check]');
    if (check) check.onclick = () => this.checkForNew(true);
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-game]'))
      b.onclick = () => this.open(library().find((g) => g.id === b.dataset.game)!);
    this.root.querySelector<HTMLElement>('[data-r=pgn]')!.onclick = async (e) => {
      const btn = e.currentTarget as HTMLButtonElement;
      const text = this.root.querySelector<HTMLTextAreaElement>('#review-pgn')!.value;
      const err = this.root.querySelector<HTMLElement>('.pgn-error')!;
      err.hidden = true;
      try {
        let g: GameInfo;
        if (chessComGameId(text) && !text.includes('[Event')) {
          // A link: fetch the game from your Chess.com history.
          btn.disabled = true;
          btn.textContent = 'Finding the game…';
          g = await chessComGame(text, this.user);
        } else g = parseGame(text);
        addToLibrary([g]); // kept in Your games, so you can come back to it
        this.open(g);
      } catch (x) {
        err.textContent = (x as Error).message;
        err.hidden = false;
        btn.disabled = false;
        btn.textContent = 'Review';
      }
    };
  }

  /** Your side in a game: the one with your Chess.com name, else White. */
  private sideOf(g: GameInfo): 'white' | 'black' {
    return g.black.toLowerCase() === this.user.toLowerCase() ? 'black' : 'white';
  }

  // ---------- one game ----------

  private async open(g: GameInfo) {
    this.host.leaveDrill();
    warmUp();
    this.current = g;
    this.side = this.sideOf(g);
    this.result = cached(g.id);
    this.host.game.loadText(g.pgn);
    this.gameSans = this.host.game.line.map((p) => p.san);
    this.host.game.goTo(0);
    this.host.setOrientation(this.side);
    this.shownGrades = new Set(['blunder', 'mistake']);
    this.host.render();
    this.renderReview();
    if (this.result) return this.goToFirstError();
    const id = ++this.runId;
    this.progress = { done: 0, total: 0 };
    const r = await review(
      g,
      (done, total) => {
        if (id !== this.runId) return;
        this.progress = { done, total };
        const bar = this.root.querySelector<HTMLElement>('.review-progress');
        if (bar) {
          bar.querySelector('span')!.style.width = `${(done / total) * 100}%`;
          bar.nextElementSibling!.textContent = `Stockfish is checking position ${done} of ${total}…`;
        }
      },
      () => id !== this.runId,
    );
    if (id !== this.runId || !r) return;
    this.result = r;
    this.renderReview();
    this.goToFirstError();
  }

  /** Your errors in the game, in order (blunders, mistakes and inaccuracies). */
  private errors(): MoveReview[] {
    const me = this.side === 'white' ? 'w' : 'b';
    return this.result?.moves.filter((m) => m.color === me && ['blunder', 'mistake', 'inaccuracy'].includes(m.grade)) ?? [];
  }

  /** Opens the review on your first real mistake (or inaccuracy), shown just before you played it. */
  private goToFirstError() {
    const errs = this.errors();
    const first = errs.find((m) => m.grade !== 'inaccuracy') ?? errs[0];
    this.host.game.goTo(first ? first.ply - 1 : 0);
    this.host.render();
  }

  /** Jumps to the previous or next of your errors from where the board is. */
  private jump(dir: 1 | -1) {
    const at = this.host.game.cursor;
    const errs = this.errors();
    const target = dir > 0 ? errs.find((m) => m.ply - 1 > at) : [...errs].reverse().find((m) => m.ply - 1 < at);
    if (!target) return;
    this.host.game.goTo(target.ply - 1);
    this.host.render();
    this.boardIntoView();
  }

  /** On a phone the board is above the panel: bring it into view after jumping. */
  private boardIntoView() {
    if (matchMedia('(max-width: 600px)').matches) document.querySelector('.board-col')!.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  private back() {
    this.runId++; // stops an analysis that is still running
    this.current = null;
    this.result = null;
    this.host.setShapes([]);
    this.renderList();
  }

  private renderReview() {
    const g = this.current!;
    const me = this.side === 'white' ? 'w' : 'b';
    const opp = this.side === 'white' ? g.black : g.white;
    const r = this.result;
    const mine = r?.moves.filter((m) => m.color === me) ?? [];
    const count = (grade: string) => mine.filter((m) => m.grade === grade).length;
    const key = mine.filter((m) => this.shownGrades.has(m.grade));
    const outcome = this.outcome(g, this.side);
    const chip = (grade: Grade, one: string, many: string) => {
      const n = count(grade);
      return `<button class="g g-${n ? grade : 'zero'}" data-grade="${grade}" aria-pressed="${this.shownGrades.has(grade)}" ${n ? '' : 'disabled'}>${plural(n, one, many)}</button>`;
    };
    const note = repertoireNote(g, this.side);

    const summary = r
      ? `
        <div class="acc-row">
          <div class="acc"><span class="acc-num">${r.accuracy[me]}%</span><span class="muted small">Your accuracy</span></div>
          <div class="acc"><span class="acc-num muted">${r.accuracy[me === 'w' ? 'b' : 'w']}%</span><span class="muted small">${esc(opp)}</span></div>
        </div>
        <div class="grade-counts">
          ${chip('blunder', 'blunder', 'blunders')}
          ${chip('mistake', 'mistake', 'mistakes')}
          ${chip('inaccuracy', 'inaccuracy', 'inaccuracies')}
        </div>
        ${note ? `<p class="tip">${esc(note)}</p>` : ''}
        ${
          key.length
            ? `<h4>Your ${[...this.shownGrades].map((x) => GRADE_NAME[x].toLowerCase().replace(/y$/, 'ie') + 's').join(', ')}</h4><div class="key-list">${key
                .map(
                  (m) => `<button class="key-row" data-ply="${m.ply}">
                    <span><b>${moveNo(m)}${esc(m.san)}${GRADE_MARK[m.grade]}</b> <span class="g g-${m.grade}">${GRADE_NAME[m.grade]}</span></span>
                    ${m.best ? `<span class="muted small">Better: ${esc(m.best.san)}</span>` : ''}
                  </button>`,
                )
                .join('')}</div>`
            : this.errors().length
              ? '<p class="muted">Tap a count above to list those moves.</p>'
              : '<p>No mistakes or inaccuracies. Nice game.</p>'
        }
        <h4>All moves</h4>
        <div class="review-moves">${this.moveList(r)}</div>`
      : `
        <div class="review-progress"><span style="width:${this.progress.total ? (this.progress.done / this.progress.total) * 100 : 0}%"></span></div>
        <p class="muted small">Starting Stockfish…</p>
        ${note ? `<p class="tip">${esc(note)}</p>` : ''}`;

    this.root.innerHTML = `
      <button class="link" data-r="back">← All games</button>
      <h3 class="review-title"><span class="outcome outcome-${outcome.toLowerCase()}">${outcome || 'Unfinished'}</span> vs ${esc(opp)}</h3>
      <p class="muted small review-sub">You played ${this.side === 'white' ? 'White' : 'Black'}${g.date ? ` · ${esc(g.date)}` : ''}</p>
      ${
        r
          ? `<div class="review-now">
               <div class="current-move" aria-live="polite"></div>
               <div class="mistake-nav row tight">
                 <button data-r="prev">◀ Previous mistake</button>
                 <button data-r="next">Next mistake ▶</button>
               </div>
             </div>`
          : ''
      }
      ${summary}`;
    this.root.querySelector<HTMLElement>('[data-r=back]')!.onclick = () => this.back();
    const prev = this.root.querySelector<HTMLElement>('[data-r=prev]');
    if (prev) prev.onclick = () => this.jump(-1);
    const next = this.root.querySelector<HTMLElement>('[data-r=next]');
    if (next) next.onclick = () => this.jump(1);
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-grade]'))
      b.onclick = () => {
        const grade = b.dataset.grade as Grade;
        if (!this.shownGrades.delete(grade)) this.shownGrades.add(grade);
        this.renderReview();
      };
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-ply]'))
      b.onclick = () => {
        // Show the position before the move, so you can see what you should have played.
        const ply = Number(b.dataset.ply);
        this.host.game.goTo(b.classList.contains('key-row') ? ply - 1 : ply);
        this.host.render();
        this.boardIntoView();
      };
    this.sync();
  }

  private moveList(r: Review) {
    let html = '';
    for (const m of r.moves) {
      if (m.color === 'w') html += `<span class="move-no">${Math.ceil(m.ply / 2)}.</span>`;
      else if (m.ply === 1) html += `<span class="move-no">1.</span><span></span>`;
      html += `<button class="move rv rv-${m.grade}" data-ply="${m.ply}">${esc(m.san)}${GRADE_MARK[m.grade] ? `<sup>${GRADE_MARK[m.grade]}</sup>` : ''}</button>`;
    }
    return html;
  }

  /** You played your own moves on the board: grade the latest one and offer the way back. */
  private showTry(box: HTMLElement) {
    const line = this.host.game.line;
    let branch = 0;
    while (branch < line.length && line[branch].san === this.gameSans[branch]) branch++;
    const cursor = this.host.game.cursor;
    const last = cursor > branch ? line[cursor - 1] : undefined;
    const back = `<button class="link" data-r="return">Back to the game (move ${Math.floor(branch / 2) + 1})</button>`;
    const head = '<b>Trying your own moves.</b> The game is kept.';
    if (!last) {
      box.innerHTML = `${head} ${back}`;
    } else {
      const key = `${line.slice(0, cursor).map((p) => p.san).join(' ')}`;
      if (key !== this.tryKey) {
        this.tryKey = key;
        this.tryText = 'Checking your move…';
        const fenBefore = cursor >= 2 ? line[cursor - 2].fen : this.host.game.startFen;
        gradeTry(fenBefore, last).then(({ grade, best }) => {
          if (this.tryKey !== key) return;
          this.tryText = `<b>${esc(last.san)}</b> <span class="g g-${grade}">${GRADE_NAME[grade]}</span>${grade !== 'best' && best ? ` Best was <b>${esc(best)}</b>.` : ''}`;
          const b = this.root.querySelector<HTMLElement>('.current-move');
          if (b) this.showTry(b);
        });
      }
      box.innerHTML = `${head} ${this.tryText} ${back}`;
    }
    this.host.setShapes([]);
    box.querySelector<HTMLElement>('[data-r=return]')!.onclick = () => {
      this.host.game.loadText(this.current!.pgn); // the game exactly as it was, start position included
      this.host.game.goTo(branch);
      this.host.render();
    };
  }

  /**
   * Called after every board render: marks the move on the board, says how it
   * was graded, and draws the better move.
   */
  sync() {
    const r = this.result;
    const box = this.root.querySelector<HTMLElement>('.current-move');
    if (!this.current || !r || !box) return;
    const line = this.host.game.line;
    const cursor = this.host.game.cursor;
    // Only while the board still shows this game (you can play other moves on it).
    const same = line.length === r.moves.length && r.moves.every((m, i) => line[i].san === m.san);
    for (const b of this.root.querySelectorAll<HTMLElement>('.review-moves [data-ply]')) {
      const on = same && Number(b.dataset.ply) === cursor;
      b.classList.toggle('current', on);
      // Keep it visible in the panel. Not on phones: there it would scroll the board away.
      if (on && matchMedia('(min-width: 601px)').matches) b.scrollIntoView({ block: 'nearest' });
    }
    const errs = this.errors();
    const prevBtn = this.root.querySelector<HTMLButtonElement>('[data-r=prev]');
    const nextBtn = this.root.querySelector<HTMLButtonElement>('[data-r=next]');
    if (prevBtn) prevBtn.disabled = !same || !errs.some((m) => m.ply - 1 < cursor);
    if (nextBtn) nextBtn.disabled = !same || !errs.some((m) => m.ply - 1 > cursor);
    if (nextBtn && !errs.length) nextBtn.parentElement!.hidden = true;
    if (!same) return this.showTry(box);
    const played = r.moves[cursor - 1]; // the move that led here
    const next = r.moves[cursor]; // the move played from here
    if (next && next.grade !== 'best' && next.grade !== 'good' && next.best) {
      // Before a mistake: show what was played and what was better.
      box.innerHTML = `<b>${moveNo(next)}</b> ${next.color === (this.side === 'white' ? 'w' : 'b') ? 'You' : 'They'} played <b>${esc(next.san)}</b> <span class="g g-${next.grade}">${GRADE_NAME[next.grade]}</span> Better was <b>${esc(next.best.san)}</b> (green arrow).`;
      this.host.setShapes([
        { orig: next.from as Square, dest: next.to as Square, brush: 'red' },
        { orig: next.best.from as Square, dest: next.best.to as Square, brush: 'green' },
      ]);
    } else if (played) {
      box.innerHTML = `<b>${moveNo(played)}${esc(played.san)}</b> <span class="g g-${played.grade}">${GRADE_NAME[played.grade]}</span>${
        played.grade !== 'best' && played.best ? ` Best was <b>${esc(played.best.san)}</b> (green arrow).` : ''
      }`;
      this.host.setShapes(played.grade !== 'best' && played.best ? [{ orig: played.best.from as Square, dest: played.best.to as Square, brush: 'green' }] : []);
    } else {
      box.innerHTML = '<span class="muted">Step through with → or click a move.</span>';
      this.host.setShapes([]);
    }
  }
}
