// The Review tab: pick a Chess.com game (or paste a PGN), then Stockfish
// grades every move. Click a move to see it on the board with the better move.

import type { Game } from './game.ts';
import type { Square } from 'chess.js';
import {
  chessComGames,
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

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const moveNo = (m: MoveReview) => `${Math.ceil(m.ply / 2)}${m.color === 'w' ? '.' : '…'}`;

export class ReviewUI {
  private games: GameInfo[] = [];
  private listError = '';
  private loading = false;
  private current: GameInfo | null = null;
  private side: 'white' | 'black' = 'white';
  private result: Review | null = null;
  private progress = { done: 0, total: 0 };
  private runId = 0; // bumps when you leave a review, so the old analysis stops
  private gameSans: string[] = []; // the game's moves, kept so your own tries never lose it
  private tryKey = ''; // the try being graded, so an old answer can't overwrite a newer one
  private tryText = '';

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
  }

  // ---------- game list ----------

  private renderList() {
    const rows = this.games
      .map((g) => {
        const me = this.sideOf(g);
        const opp = me === 'white' ? g.black : g.white;
        const oppElo = me === 'white' ? g.blackElo : g.whiteElo;
        const won = (g.result === '1-0' && me === 'white') || (g.result === '0-1' && me === 'black');
        const outcome = g.result === '1/2-1/2' ? 'Draw' : won ? 'Win' : g.result === '*' ? '' : 'Loss';
        const done = cached(g.id);
        return `
          <button class="game-row" data-game="${g.id}">
            <span class="game-main">
              <b>vs ${esc(opp)}</b>${oppElo ? ` <span class="muted">(${esc(oppElo)})</span>` : ''}
              <span class="muted small">${[me === 'white' ? 'as White' : 'as Black', g.timeClass, g.date].filter(Boolean).map((x) => esc(x!)).join(' · ')}</span>
            </span>
            <span class="outcome outcome-${outcome.toLowerCase()}">${outcome}</span>
            <span class="game-acc">${done ? `${done.accuracy[me === 'white' ? 'w' : 'b']}%` : 'Review'}</span>
          </button>`;
      })
      .join('');
    this.root.innerHTML = `
      <form class="paste" data-r="user">
        <label for="cc-user">Chess.com username</label>
        <div class="row tight">
          <input id="cc-user" value="${esc(this.user)}" autocomplete="off" spellcheck="false" />
          <button type="submit" class="primary">${this.loading ? 'Loading…' : 'Load games'}</button>
        </div>
      </form>
      ${this.listError ? `<p class="paste-error">${esc(this.listError)}</p>` : ''}
      <div class="game-list">${rows}</div>
      <details class="other-way" ${this.games.length ? '' : 'open'}>
        <summary>Paste a game link or PGN</summary>
        <textarea id="review-pgn" rows="5" placeholder="A Chess.com game link, or the PGN (on Chess.com: open the game, press Share, then PGN, then Copy)."></textarea>
        <p class="paste-error pgn-error" hidden></p>
        <button class="primary" data-r="pgn">Review</button>
      </details>`;

    this.root.querySelector<HTMLFormElement>('[data-r=user]')!.onsubmit = async (e) => {
      e.preventDefault();
      const name = this.root.querySelector<HTMLInputElement>('#cc-user')!.value.trim();
      if (!name || this.loading) return;
      localStorage.setItem(USER_KEY, name);
      this.loading = true;
      this.listError = '';
      this.renderList();
      try {
        this.games = await chessComGames(name);
        if (!this.games.length) this.listError = 'No games in the last two months.';
      } catch (x) {
        this.listError = (x as Error).message;
      }
      this.loading = false;
      this.renderList();
    };
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-game]'))
      b.onclick = () => this.open(this.games.find((g) => g.id === b.dataset.game)!);
    this.root.querySelector<HTMLElement>('[data-r=pgn]')!.onclick = async (e) => {
      const btn = e.currentTarget as HTMLButtonElement;
      const text = this.root.querySelector<HTMLTextAreaElement>('#review-pgn')!.value;
      const err = this.root.querySelector<HTMLElement>('.pgn-error')!;
      err.hidden = true;
      try {
        if (chessComGameId(text) && !text.includes('[Event')) {
          // A link: fetch the game from your Chess.com history.
          btn.disabled = true;
          btn.textContent = 'Finding the game…';
          const name = this.root.querySelector<HTMLInputElement>('#cc-user')!.value.trim() || this.user;
          this.open(await chessComGame(text, name));
        } else this.open(parseGame(text));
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
    this.host.render();
    this.renderReview();
    if (this.result) return;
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
    this.sync();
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
    const key = mine.filter((m) => m.grade === 'blunder' || m.grade === 'mistake');
    const note = repertoireNote(g, this.side);

    const summary = r
      ? `
        <div class="acc-row">
          <div class="acc"><span class="acc-num">${r.accuracy[me]}%</span><span class="muted small">Your accuracy</span></div>
          <div class="acc"><span class="acc-num muted">${r.accuracy[me === 'w' ? 'b' : 'w']}%</span><span class="muted small">${esc(opp)}</span></div>
        </div>
        <div class="grade-counts">
          <span class="g g-blunder">${plural(count('blunder'), 'blunder', 'blunders')}</span>
          <span class="g g-mistake">${plural(count('mistake'), 'mistake', 'mistakes')}</span>
          <span class="g g-inaccuracy">${plural(count('inaccuracy'), 'inaccuracy', 'inaccuracies')}</span>
        </div>
        ${note ? `<p class="tip">${esc(note)}</p>` : ''}
        ${
          key.length
            ? `<h4>Your biggest mistakes</h4><div class="key-list">${key
                .map(
                  (m) => `<button class="key-row" data-ply="${m.ply}">
                    <span><b>${moveNo(m)}${esc(m.san)}${GRADE_MARK[m.grade]}</b> <span class="g g-${m.grade}">${GRADE_NAME[m.grade]}</span></span>
                    ${m.best ? `<span class="muted small">Better: ${esc(m.best.san)}</span>` : ''}
                  </button>`,
                )
                .join('')}</div>`
            : '<p>No mistakes or blunders. Nice game.</p>'
        }
        <h4>All moves</h4>
        <div class="review-moves">${this.moveList(r)}</div>`
      : `
        <div class="review-progress"><span style="width:${this.progress.total ? (this.progress.done / this.progress.total) * 100 : 0}%"></span></div>
        <p class="muted small">Starting Stockfish…</p>
        ${note ? `<p class="tip">${esc(note)}</p>` : ''}`;

    this.root.innerHTML = `
      <button class="link" data-r="back">← All games</button>
      <h3 class="review-title">You (${this.side === 'white' ? 'White' : 'Black'}) vs ${esc(opp)} <span class="muted">${esc(g.result)}</span></h3>
      ${r ? '<div class="current-move" aria-live="polite"></div>' : ''}
      ${summary}`;
    this.root.querySelector<HTMLElement>('[data-r=back]')!.onclick = () => this.back();
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-ply]'))
      b.onclick = () => {
        // Show the position before the move, so you can see what you should have played.
        const ply = Number(b.dataset.ply);
        this.host.game.goTo(b.classList.contains('key-row') ? ply - 1 : ply);
        this.host.render();
        // On a phone the board is above this list: bring it into view.
        if (matchMedia('(max-width: 600px)').matches) document.querySelector('.board-col')!.scrollIntoView({ block: 'start', behavior: 'smooth' });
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
    for (const b of this.root.querySelectorAll<HTMLElement>('.review-moves [data-ply]'))
      b.classList.toggle('current', same && Number(b.dataset.ply) === cursor);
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
