# open-point

**Live:** https://kendramoss.github.io/open-point/

Learn chess openings, starting from the basics. Built for players around 400–1000 Elo who lose games in the first 15 moves.

## What works now

### Train tab (step 2)

Openings taught as a **tree of likely replies**, not one line, so a different move from your opponent doesn't leave you stuck.

- **Two trees:** Italian Game as White (covers 1…e5 and the common other first replies: 1…d5, 1…c5, 1…e6, 1…c6 and more), and 1…e5 / 1…d5 as Black (covers the Italian, Ruy Lopez, Scotch, Scholar's Mate tries, Queen's Gambit, London and more). Every move in the tree, yours and the opponent's, comes with a one-line note.
- **Learn mode:** goes through every line of the tree one at a time, most common first ("line 3 of 52"). A blue arrow shows your move with the reason for it. Each line ends on a card with your score and **Next line** or **Practise this line again**.
- **Frenzy mode:** no hints and no Next button. Openings run back to back until you press Exit. Replies are picked by how often players at your level play them, and about one time in four the computer plays a sensible move your tree doesn't cover. A wrong move tells you which opening you are in and shows the right move. A good move that is just not your plan is not counted as wrong. Openings you got wrong are saved and synced, come back more often, and leave the list when you get them right twice in a row. The list also points out an idea that several of them share. Right, wrong and openings played are counted for that session only.
- **The four questions** for off-script moves: what does their move attack? Is any of my pieces hanging? Can I take something for free? If not, develop or castle. Check your answers to see arrows on the board and up to three good moves (checked by Stockfish).
- Your reply is graded by Stockfish and by the basic opening rules (no side-pawn pushes, no early queen, don't move the same piece twice).
- Progress per position (spaced repetition) and a success rate per lesson, saved on each device.
- **Review**: load your latest Chess.com games by username (public API, no key) or paste a PGN. Stockfish runs in your browser, so reviews are free and unlimited: accuracy, blunders/mistakes/inaccuracies, where you left your repertoire, and the better move on the board for each mistake.
- **Sync devices**: connect each device once with a GitHub token (gist permission only). Progress is kept in one private gist in your own GitHub account, and every device syncs by itself: on opening, a few seconds after you practise, and when you come back to the tab. A connected device can show a **Connect another device** code, so the others don't need the token typed in. Newer entries win; lesson scores are kept per device, so they add up. Without GitHub, a one-time link or QR code still works.

The reply weights are estimates for players rated about 400–1000. They will be replaced with Lichess explorer numbers.

### Board (step 1)

- Full chess rules: castling, en passant, promotion (pick the piece), check, checkmate, stalemate, and all draw rules
- Dots on legal squares, last move and check highlighted, right-click to draw arrows and circles
- Move list: click a move to go back to it, ← → Home End to step through, play a new move from any point
- Opening name for the current position (about 3,900 named positions)
- Pieces taken by each side and who is ahead in material
- **Openings tab:** 26 openings grouped by level, each with a rough Elo range and a one-line idea:

  | Level | Elo (Chess.com rapid) | Examples |
  |---|---|---|
  | Starter | 0–600 | Italian Game, London System, Four Knights, 1…e5, 1…d5 |
  | Beginner | 600–1000 | Queen's Gambit, Ruy Lopez, Caro-Kann, Scandinavian |
  | Intermediate | 1000–1500 | Sicilian, French, Slav, English |
  | Advanced | 1500+ | Najdorf, King's Indian, Nimzo-Indian, Grünfeld |

- Copy or load a FEN or PGN

## Coming next

1. Stockfish score bar and move grades on the board
2. Opening coach during free games
3. Common traps and opening puzzles (Lichess puzzle database)
4. Chess.com game report: which openings you play and where your games go wrong
5. Timers, and hosting on GitHub Pages

## Run it

```sh
npm install
npm run dev
```

Other scripts:

- `npm run build`: type-check and build to `dist/`
- `npm run check:lines`: check that every line in `src/catalog.ts` and `src/repertoire.ts` is legal, with a note on each of your moves
- `npm run build:openings`: rebuild `public/openings.json` from the Lichess opening list

## Built with

- [chessground](https://github.com/lichess-org/chessground): the Lichess board (GPL-3.0)
- [chess.js](https://github.com/jhlywa/chess.js): move rules (BSD-2-Clause)
- [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings): opening names (CC0)
- [Stockfish 19](https://stockfishchess.org/) via [stockfish.js](https://github.com/nmrugg/stockfish.js), lite single-threaded build in `public/stockfish/` (GPL-3.0). Loaded only when the trainer needs it
- Vite and TypeScript, no framework

## License

GPL-3.0-or-later, because chessground is GPL. See [LICENSE](LICENSE).
