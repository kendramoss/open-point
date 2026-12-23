import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { Key } from '@lichess-org/chessground/types';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import './style.css';

import { Chess, SQUARES, type Square } from 'chess.js';
import { Game } from './game.ts';
import { loadOpenings, nameFor } from './openings.ts';
import { OPENINGS, TIERS, tierFor } from './catalog.ts';
import { repertoires } from './repertoire.ts';
import { Trainer, type Mode } from './trainer.ts';
import * as srs from './srs.ts';
import { warmUp } from './engine.ts';
import * as store from './store.ts';
import * as misses from './misses.ts';
import { SyncUI } from './sync-ui.ts';
import * as cloud from './cloud.ts';
import { ReviewUI } from './review-ui.ts';
import { lessonsOf, tally, repTally, rate, SURPRISE, type Tally } from './lessons.ts';

const MY_RATING = 450; // TODO: read from Chess.com (step 6)

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

const game = new Game();
let orientation: 'white' | 'black' = 'white';
let pendingPromotion: { from: Square; to: Square } | null = null;
let trainer: Trainer | null = null;
const training = () => !!trainer && !trainer.finished;

/** Sends a move to the trainer when a drill is running, otherwise plays it. */
function playMove(from: Square, to: Square, promotion?: string) {
  if (training()) return trainer!.userMove(from, to, promotion);
  game.play({ from, to, promotion });
  render();
}

const cg: Api = Chessground($('#board'), {
  coordinates: true,
  animation: { enabled: true, duration: 180 },
  highlight: { lastMove: true, check: true },
  movable: {
    free: false,
    showDests: true,
    events: { after: onBoardMove },
  },
  premovable: { enabled: false },
  drawable: { enabled: true }, // right-click to draw arrows and circles
});

function onBoardMove(orig: Key, dest: Key) {
  const from = orig as Square;
  const to = dest as Square;
  const chess = game.chess();
  const piece = chess.get(from);
  if (piece?.type === 'p' && (to[1] === '8' || to[1] === '1')) {
    pendingPromotion = { from, to };
    showPromotion(piece.color === 'w' ? 'white' : 'black', to);
    return;
  }
  playMove(from, to);
}

// ---------- promotion ----------

function showPromotion(color: 'white' | 'black', to: Square) {
  const box = $('#promotion');
  box.innerHTML = '';
  const file = to.charCodeAt(0) - 97;
  const col = orientation === 'white' ? file : 7 - file;
  box.style.left = `${col * 12.5}%`;
  const fromTop = (orientation === 'white') === (color === 'white');
  box.style.top = fromTop ? '0' : '50%';
  for (const role of ['queen', 'knight', 'rook', 'bishop']) {
    const b = document.createElement('button');
    b.className = 'promo-piece';
    b.setAttribute('aria-label', `Promote to ${role}`);
    b.innerHTML = `<piece class="${role} ${color}"></piece>`;
    b.onclick = () => finishPromotion(role === 'knight' ? 'n' : role[0]);
    box.append(b);
  }
  box.hidden = false;
}

function finishPromotion(promotion: string | null) {
  $('#promotion').hidden = true;
  const p = pendingPromotion;
  pendingPromotion = null;
  if (p && promotion) playMove(p.from, p.to, promotion);
  else render();
}

// ---------- rendering ----------

function dests(chess: Chess): Map<Key, Key[]> {
  const map = new Map<Key, Key[]>();
  for (const s of SQUARES) {
    const ms = chess.moves({ square: s, verbose: true });
    if (ms.length) map.set(s, ms.map((m) => m.to));
  }
  return map;
}

function render() {
  const chess = game.chess();
  const turn = chess.turn() === 'w' ? 'white' : 'black';
  const last = game.lastMove();
  const over = chess.isGameOver();
  cg.set({
    fen: chess.fen(),
    orientation,
    turnColor: turn,
    check: chess.inCheck() ? turn : false,
    lastMove: last ? [last.from, last.to] : undefined,
    movable: {
      // During a drill, and on its end card, only the trainer decides when you can move.
      color: over || (trainer && !trainer.canMove()) ? undefined : turn,
      dests: over ? new Map() : dests(chess),
    },
  });
  document.body.classList.toggle('drilling', !!trainer);
  renderStatus(chess, turn);
  renderMoves();
  renderOpening();
  renderMaterial(chess);
  reviewUI?.sync(); // a game under review marks the move on the board
}

function renderStatus(chess: Chess, turn: string) {
  let text = `${turn === 'white' ? 'White' : 'Black'} to move`;
  if (chess.isCheckmate()) text = `Checkmate. ${turn === 'white' ? 'Black' : 'White'} wins`;
  else if (chess.isStalemate()) text = 'Draw: stalemate (no legal moves, not in check)';
  else if (chess.isInsufficientMaterial()) text = 'Draw: not enough pieces left to checkmate';
  else if (chess.isThreefoldRepetition()) text = 'Draw: the same position three times';
  else if (chess.isDrawByFiftyMoves()) text = 'Draw: 50 moves with no capture or pawn move';
  else if (chess.inCheck()) text += ' (in check)';
  $('#status').textContent = text;
}

function renderMoves() {
  const list = $('#moves');
  list.innerHTML = '';
  const blackFirst = game.startFen.split(' ')[1] === 'b';
  const startNo = Number(game.startFen.split(' ')[5]) || 1;
  game.line.forEach((p, i) => {
    const idx = i + (blackFirst ? 1 : 0);
    if (idx % 2 === 0 || i === 0) {
      const no = document.createElement('span');
      no.className = 'move-no';
      no.textContent = `${startNo + Math.floor(idx / 2)}.${idx % 2 ? '..' : ''}`;
      list.append(no);
      if (idx % 2) list.append(document.createElement('span'));
    }
    const b = document.createElement('button');
    b.className = 'move' + (i + 1 === game.cursor ? ' current' : '');
    b.textContent = p.san;
    b.onclick = () => {
      game.goTo(i + 1);
      render();
    };
    list.append(b);
  });
  list.querySelector('.current')?.scrollIntoView({ block: 'nearest' });
  if (!game.line.length) list.innerHTML = '<p class="empty">Make a move on the board, or pick an opening.</p>';
}

function renderOpening() {
  const el = $('#opening');
  const fens = game.line.slice(0, game.cursor).map((p) => p.fen);
  const named = nameFor(fens);
  if (!named) {
    el.innerHTML = ''; // no name to show
    return;
  }
  el.innerHTML = `<span class="eco">${named.eco}</span> ${escapeHtml(named.name)}`;
}

const VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const GLYPH: Record<string, string> = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛' };

function countPieces(chess: Chess) {
  const count = { w: zero(), b: zero() };
  for (const row of chess.board()) for (const sq of row) if (sq && sq.type !== 'k') count[sq.color][sq.type]++;
  return count;
}

function renderMaterial(chess: Chess) {
  const count = countPieces(chess);
  const start = countPieces(new Chess(game.startFen)); // so loaded positions count from where they began
  let score = 0;
  for (const t of Object.keys(VALUES)) score += (count.w[t] - count.b[t]) * VALUES[t];
  // pieces each side has taken = what the other side is missing
  const taken = (by: 'w' | 'b') => {
    const other = by === 'w' ? 'b' : 'w';
    return ['q', 'r', 'b', 'n', 'p']
      .map((t) => GLYPH[t].repeat(Math.max(0, start[other][t] - count[other][t])))
      .join('');
  };
  const anyTaken = taken('w') || taken('b');
  const line = (by: 'w' | 'b') => {
    if (!anyTaken) return ''; // nothing to show until the first capture
    const lead = by === 'w' ? score : -score;
    return `${taken(by)}${lead > 0 ? ` <b>+${lead}</b>` : ''}`;
  };
  const top = orientation === 'white' ? 'b' : 'w';
  const bottom = top === 'w' ? 'b' : 'w';
  $('#material-top').innerHTML = line(top);
  $('#material-bottom').innerHTML = line(bottom);
}

function zero(): Record<string, number> {
  return { p: 0, n: 0, b: 0, r: 0, q: 0 };
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

// ---------- openings panel ----------

function renderCatalog() {
  const mine = tierFor(MY_RATING);
  const root = $('#catalog');
  root.innerHTML = '';
  for (const tier of TIERS) {
    const section = document.createElement('section');
    section.className = 'tier' + (tier.id === mine.id ? ' mine' : '');
    section.innerHTML = `
      <header>
        <h3>${tier.label} <span class="elo">${tier.elo} Elo</span>${tier.id === mine.id ? '<span class="badge">Your level</span>' : ''}</h3>
      </header>`;
    for (const o of OPENINGS.filter((x) => x.tier === tier.id)) {
      const card = document.createElement('button');
      card.className = 'opening-card';
      card.innerHTML = `
        <span class="card-top"><span class="eco">${o.eco}</span> <strong>${escapeHtml(o.name)}</strong>
        <span class="side side-${o.side}">${o.side === 'white' ? 'as White' : 'as Black'}</span></span>
        <span class="idea">${escapeHtml(o.idea)}</span>`;
      card.onclick = () => {
        leaveDrill();
        game.loadMoves(o.moves.split(' '));
        game.goTo(0); // start at the beginning, step through with → or the buttons
        orientation = o.side;
        showTab('moves');
        render();
      };
      section.append(card);
    }
    root.append(section);
  }
}

type Tab = 'moves' | 'openings' | 'train' | 'progress' | 'review';

function showTab(id: Tab) {
  for (const t of document.querySelectorAll<HTMLElement>('[data-tab]')) {
    const on = t.dataset.tab === id;
    t.setAttribute('aria-selected', String(on));
    $(`#tab-${t.dataset.tab}`).hidden = !on;
  }
  if (id === 'progress') renderProgress();
  if (id === 'review') reviewUI?.show();
}

// ---------- progress: success rate per opening and per lesson ----------

const showAllLessons = new Set<string>();
let levelFilter = 'all'; // a tier id, or 'all'
const levelChip = (t: { id: string; label: string; elo: string }) =>
  `<span class="lvl lvl-${t.id}" title="${t.label}, about ${t.elo} Elo">${t.elo}</span>`;
const pct = (t: Tally | null) => (t ? `${rate(t)}%` : '–');
const rateClass = (t: Tally | null) => (!t ? 'none' : rate(t) >= 80 ? 'good' : rate(t) >= 50 ? 'ok' : 'bad');

function renderProgress() {
  const root = $('#progress');
  const filters = `
    <div class="lvl-filter" role="radiogroup" aria-label="Level">
      <button role="radio" data-level="all" aria-checked="${levelFilter === 'all'}">All</button>
      ${TIERS.map((t) => `<button role="radio" data-level="${t.id}" aria-checked="${levelFilter === t.id}" class="lvl-btn lvl-${t.id}">${t.elo}</button>`).join('')}
    </div>
    <p class="muted small">Elo level of each lesson. You are about ${MY_RATING}.</p>`;
  root.innerHTML = filters + repertoires()
    .map((r) => {
      const all = repTally(r.id);
      const lessons = lessonsOf(r).map((l) => ({ l, t: tally(r.id, l.id) }));
      const tried = lessons.filter((x) => x.t);
      const atLevel = (x: { l: { level: { id: string } } }) => levelFilter === 'all' || x.l.level.id === levelFilter;
      const shown = (showAllLessons.has(r.id) || levelFilter !== 'all' ? lessons : tried).filter(atLevel);
      const surprise = tally(r.id, SURPRISE);
      const row = (name: string, t: Tally | null, start: string, level = '') => `
        <button class="lesson-row" data-start="${start}">
          <span class="lesson-name">${escapeHtml(name)}</span>
          <span class="lesson-lvl">${level}</span>
          <span class="lesson-runs muted">${t ? `${t.runs}×` : ''}</span>
          <span class="rate rate-${rateClass(t)}">${pct(t)}</span>
        </button>`;
      return `
        <section class="prog-rep">
          <header class="prog-head">
            <strong>${escapeHtml(r.name)}</strong>
            <span class="rate rate-${rateClass(all)}">${pct(all)}</span>
          </header>
          <p class="muted small">${tried.length} of ${lessons.length} lessons tried${all ? ` · ${all.right} of ${all.asked} moves right first time` : ''}</p>
          <div class="lesson-list">
            ${shown.map(({ l, t }) => row(`${l.index + 1}. ${l.name}`, t, `${r.id}:${l.index}`, levelChip(l.level))).join('')}
            ${surprise && levelFilter === 'all' ? row('Surprise me (old mode)', surprise, `${r.id}:surprise`) : ''}
            ${levelFilter !== 'all' && !shown.length ? '<p class="muted small">No lessons at this level.</p>' : ''}
          </div>
          ${
            levelFilter === 'all'
              ? `<button class="link" data-all="${r.id}">${showAllLessons.has(r.id) ? 'Show tried only' : `Show all ${lessons.length} lessons`}</button>`
              : ''
          }
        </section>`;
    })
    .join('');
  for (const b of root.querySelectorAll<HTMLElement>('[data-level]'))
    b.onclick = () => {
      levelFilter = b.dataset.level!;
      renderProgress();
    };
  for (const b of root.querySelectorAll<HTMLElement>('[data-all]'))
    b.onclick = () => {
      const id = b.dataset.all!;
      if (!showAllLessons.delete(id)) showAllLessons.add(id);
      renderProgress();
    };
  for (const b of root.querySelectorAll<HTMLElement>('[data-start]'))
    b.onclick = () => {
      const [rep, what] = b.dataset.start!.split(':');
      trainMode = what === 'surprise' ? 'frenzy' : 'learn';
      showTab('train');
      startDrill(rep, what === 'surprise' ? undefined : Number(what));
    };
}

// ---------- controls ----------

function flash(msg: string) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout((flash as any).t);
  (flash as any).t = setTimeout(() => (el.hidden = true), 1800);
}

const actions: Record<string, () => void> = {
  new: () => game.reset(),
  flip: () => (orientation = orientation === 'white' ? 'black' : 'white'),
  first: () => game.goTo(0),
  prev: () => game.goTo(game.cursor - 1),
  next: () => game.goTo(game.cursor + 1),
  last: () => game.goTo(game.line.length),
  takeback: () => game.takeBack(),
  'copy-fen': () => navigator.clipboard.writeText(game.fen()).then(() => flash('FEN copied')),
  'copy-pgn': () => navigator.clipboard.writeText(game.pgn()).then(() => flash('PGN copied')),
  load: () => {
    const text = $<HTMLTextAreaElement>('#load-text').value;
    if (game.loadText(text)) {
      $<HTMLDetailsElement>('#load').open = false;
      flash('Loaded');
    } else flash('Could not read that FEN or PGN');
  },
};

// These would break a running drill, so they wait until you press Stop.
const ENDS_DRILL = new Set(['new', 'first', 'prev', 'next', 'last', 'takeback', 'load']);

function runAction(name: string) {
  if (ENDS_DRILL.has(name)) leaveDrill(); // doing something else ends the drill, no Stop needed
  actions[name]?.();
  render();
}

document.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
  if (!btn) return;
  finishPromotion(null);
  runAction(btn.dataset.action!);
});

for (const t of document.querySelectorAll<HTMLElement>('[data-tab]')) {
  t.onclick = () => showTab(t.dataset.tab as Tab);
}

document.addEventListener('keydown', (e) => {
  if ((e.target as Element).closest?.('textarea, input')) return;
  const key: Record<string, string> = { ArrowLeft: 'prev', ArrowRight: 'next', Home: 'first', End: 'last', f: 'flip' };
  if (e.key === 'Escape') return finishPromotion(null);
  const a = key[e.key];
  if (!a) return;
  e.preventDefault();
  runAction(a);
});

// ---------- trainer ----------

let trainMode: Mode = 'learn';
// The last frenzy's result, shown above the cards after you exit. Not saved (the openings to practise are).
let lastFrenzy = '';

function renderTrainPicker() {
  const root = $('#train-root');
  const cards = repertoires()
    .map((r) => {
      const mine = [...r.nodes.entries()].filter(([, n]) => n.mine);
      const learned = mine.filter(([k]) => srs.isLearned(r.id, k)).length;
      const pct = Math.round((learned / mine.length) * 100);
      const t = repTally(r.id);
      return `
        <button class="opening-card rep-card" data-rep="${r.id}">
          <span class="card-top"><strong>${escapeHtml(r.name)}</strong>
          <span class="side side-${r.side}">${r.side === 'white' ? 'as White' : 'as Black'}</span></span>
          <span class="progress"><span style="width:${pct}%"></span></span>
          <span class="idea">${learned} of ${mine.length} learned${t ? ` · ${rate(t)}% right` : ''}</span>
        </button>`;
    })
    .join('');
  const summary = lastFrenzy || (trainMode === 'frenzy' ? misses.savedReport() : '');
  root.innerHTML = `
    <div class="segmented" role="radiogroup" aria-label="Mode">
      <button role="radio" data-mode="learn" aria-checked="${trainMode === 'learn'}">Learn</button>
      <button role="radio" data-mode="frenzy" aria-checked="${trainMode === 'frenzy'}">Frenzy</button>
    </div>
    ${summary ? `<div class="frenzy-summary">${summary}</div>` : ''}
    ${cards}`;
  for (const b of root.querySelectorAll<HTMLElement>('[data-mode]'))
    b.onclick = () => {
      trainMode = b.dataset.mode as Mode;
      renderTrainPicker();
    };
  for (const b of root.querySelectorAll<HTMLElement>('[data-rep]'))
    b.onclick = () => startDrill(b.dataset.rep!);
}

const host = {
  game,
  render,
  setOrientation: (side: 'white' | 'black') => (orientation = side),
  setShapes: (shapes: { orig: Square; dest?: Square; brush: string }[]) =>
    cg.setAutoShapes(shapes.map((s) => ({ orig: s.orig, dest: s.dest, brush: s.brush }))),
};

// ---------- review ----------

// eslint-disable-next-line prefer-const
var reviewUI: ReviewUI | undefined; // var: render() can run before this line

/** Ends the drill (or its end card) if one is open. */
function leaveDrill() {
  trainer?.stop();
}

function startDrill(id: string, lesson?: number) {
  leaveDrill(); // starting another lesson replaces the current one
  const rep = repertoires().find((r) => r.id === id)!;
  warmUp();
  lastFrenzy = '';
  trainer = new Trainer(rep, trainMode, host, $('#train-root'), () => {
    if (trainer?.mode === 'frenzy')
      lastFrenzy = `<div><b>Last frenzy:</b> <span class="nowrap">${trainer.frenzyScore()}</span></div><div class="fs-list">${trainer.missedReport() || 'No openings wrong.'}</div>`;
    trainer = null;
    renderTrainPicker();
    render();
  });
  if (lesson !== undefined) trainer.startAt(lesson);
  else trainer.start();
  // On a phone, bring the board and the coach messages under it into view.
  if (matchMedia('(max-width: 600px)').matches) $('.board-col').scrollIntoView({ block: 'start', behavior: 'smooth' });
}

reviewUI = new ReviewUI($('#review'), { ...host, leaveDrill });

// ---------- sync between devices ----------

const syncUI = new SyncUI(
  () => {
    if (!trainer) renderTrainPicker();
  },
  flash,
);
$('#sync').innerHTML = '<button class="sync-btn">Sync devices</button>';
$('#sync button').onclick = () => syncUI.open();
// The header button says how GitHub sync is doing.
const showSyncStatus = (s: cloud.Status) => {
  const b = $('#sync button');
  b.textContent = s.state === 'syncing' ? 'Syncing…' : s.state === 'ok' ? 'Synced' : s.state === 'error' ? 'Sync problem' : 'Sync devices';
  b.dataset.state = s.state;
};
cloud.onStatus(showSyncStatus);
showSyncStatus(cloud.getStatus());

// Progress that arrives from another device refreshes the opening cards.
store.onChange((_keys, local) => {
  if (!local && !trainer) renderTrainPicker();
  if (!$('#tab-progress').hidden) renderProgress();
});

renderCatalog();
renderTrainPicker();
render();
syncUI.receive(); // if the page was opened from a sync link
cloud.startAuto();
loadOpenings().then(() => {
  render();
  if (!trainer) renderTrainPicker(); // the practice list needs the opening names
  if (!$('#tab-progress').hidden) renderProgress();
});
