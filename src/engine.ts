// Stockfish 19 (lite, single-threaded WASM) in a Web Worker.
// Loaded only the first time it is needed, so the page itself stays light.
// Files: public/stockfish/ (GPL-3.0, see COPYING.txt there).

export interface Line {
  /** Score in centipawns from the side to move's point of view. Mate is ±(10000 - moves). */
  score: number;
  mate?: number;
  /** Principal variation in UCI notation (e2e4, e7e8q). */
  pv: string[];
}

let worker: Worker | null = null;
let ready: Promise<void> | null = null;
let queue: Promise<unknown> = Promise.resolve();

function start(): Promise<void> {
  ready ??= new Promise((resolve, reject) => {
    worker = new Worker(`${import.meta.env.BASE_URL}stockfish/stockfish-19-lite-single.js`);
    worker.onerror = (e) => reject(new Error(`Stockfish failed to load: ${e.message}`));
    const onReady = (e: MessageEvent<string>) => {
      if (e.data === 'readyok') {
        worker!.removeEventListener('message', onReady);
        resolve();
      }
    };
    worker.addEventListener('message', onReady);
    worker.postMessage('uci');
    worker.postMessage('isready');
  });
  return ready;
}

/** Starts loading the engine in the background. */
export function warmUp() {
  start().catch(() => {});
}

/**
 * Analyses a position and returns the best `multipv` lines, best first.
 * Calls are queued so two analyses never mix their output.
 */
export function analyse(fen: string, { depth = 12, multipv = 1 } = {}): Promise<Line[]> {
  const job = queue.then(() => run(fen, depth, multipv));
  queue = job.catch(() => {});
  return job;
}

async function run(fen: string, depth: number, multipv: number): Promise<Line[]> {
  await start();
  const w = worker!;
  return new Promise((resolve) => {
    const lines: Line[] = [];
    const onMsg = (e: MessageEvent<string>) => {
      const msg = e.data;
      if (msg.startsWith('info') && msg.includes(' pv ')) {
        const idx = Number(/ multipv (\d+)/.exec(msg)?.[1] ?? 1) - 1;
        const cp = / score cp (-?\d+)/.exec(msg);
        const mate = / score mate (-?\d+)/.exec(msg);
        const pv = msg.split(' pv ')[1].trim().split(' ');
        if (cp) lines[idx] = { score: Number(cp[1]), pv };
        else if (mate) {
          const m = Number(mate[1]);
          lines[idx] = { score: m > 0 ? 10000 - m : -10000 - m, mate: m, pv };
        }
      } else if (msg.startsWith('bestmove')) {
        w.removeEventListener('message', onMsg);
        resolve(lines.filter(Boolean));
      }
    };
    w.addEventListener('message', onMsg);
    w.postMessage(`setoption name MultiPV value ${multipv}`);
    w.postMessage(`position fen ${fen}`);
    w.postMessage(`go depth ${depth}`);
  });
}

/** "+1.2", "−0.4", "M3" style text from the side to move's view. */
export function scoreText(line: Line): string {
  if (line.mate !== undefined) return `M${Math.abs(line.mate)}`;
  const v = line.score / 100;
  return `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`;
}
