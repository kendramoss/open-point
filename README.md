# open-point

Learn chess openings, starting from the basics. Built for players around 400–1000 Elo who lose games in the first 15 moves.

## What works now (step 1)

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

1. Opening coach: a plain-English note when a move breaks a basic rule (queen out early, same piece twice, not castling, piece left hanging)
2. Repertoire trainer with spaced repetition
3. Stockfish in the browser: score bar, move grades, play from an opening, review after the game
4. Common traps and opening puzzles (Lichess puzzle database)
5. Chess.com game report: which openings you play and where your games go wrong
6. Timers, and hosting on GitHub Pages

## Run it

```sh
npm install
npm run dev
```

Other scripts:

- `npm run build`: type-check and build to `dist/`
- `npm run check:catalog`: check that every opening line in `src/catalog.ts` is legal
- `npm run build:openings`: rebuild `public/openings.json` from the Lichess opening list

## Built with

- [chessground](https://github.com/lichess-org/chessground): the Lichess board (GPL-3.0)
- [chess.js](https://github.com/jhlywa/chess.js): move rules (BSD-2-Clause)
- [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings): opening names (CC0)
- Vite and TypeScript, no framework

## License

GPL-3.0-or-later, because chessground is GPL. See [LICENSE](LICENSE).
