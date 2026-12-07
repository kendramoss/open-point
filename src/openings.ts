// Opening names by position, from lichess-org/chess-openings (CC0).
// Loaded once, the first time a name is needed.
import { positionKey } from './game.ts';

type Table = Record<string, [eco: string, name: string]>;
let table: Table | null = null;
let loading: Promise<Table> | null = null;

export function loadOpenings(): Promise<Table> {
  loading ??= fetch(`${import.meta.env.BASE_URL}openings.json`)
    .then((r) => r.json() as Promise<Table>)
    .then((t) => (table = t));
  return loading;
}

/** True once the names have loaded. */
export const openingsLoaded = () => table !== null;

export interface Named {
  eco: string;
  name: string;
  ply: number; // the move where this name was last matched
}

/** The deepest named position in a list of FENs (index = ply - 1). */
export function nameFor(fens: string[]): Named | null {
  if (!table) return null;
  for (let i = fens.length - 1; i >= 0; i--) {
    const hit = table[positionKey(fens[i])];
    if (hit) return { eco: hit[0], name: hit[1], ply: i + 1 };
  }
  return null;
}
