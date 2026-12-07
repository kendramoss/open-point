// Your saved data (practice progress, which Learn line you are on).
//
// Everything is kept in this browser first, so the app works offline.
// Each entry carries the time it was last changed; sync.ts copies entries
// to and from the online database, and the newer copy of an entry wins.

const STORE = 'open-point:data';

export interface Entry<T = unknown> {
  v: T; // the value
  t: number; // when it was last changed (ms since 1970)
}

type Data = Record<string, Entry>;

let data: Data = load();
type Listener = (changed: string[], local: boolean) => void;
const listeners = new Set<Listener>();

function load(): Data {
  try {
    const d: Data = JSON.parse(localStorage.getItem(STORE) ?? '{}');
    migrateOld(d);
    return d;
  } catch {
    return {};
  }
}

/** Moves data saved by older versions (separate keys) into the one store. */
function migrateOld(d: Data) {
  const now = Date.now();
  const srs = localStorage.getItem('open-point:srs');
  if (srs) {
    for (const [id, card] of Object.entries(JSON.parse(srs) as Record<string, unknown>)) d[`srs|${id}`] ??= { v: card, t: now };
    localStorage.removeItem('open-point:srs');
  }
  for (const k of Object.keys(localStorage)) {
    const m = /^open-point:learn:(.+)$/.exec(k);
    if (m) {
      d[`learn|${m[1]}`] ??= { v: Number(localStorage.getItem(k)), t: now };
      localStorage.removeItem(k);
    }
  }
  localStorage.setItem(STORE, JSON.stringify(d));
}

function save() {
  localStorage.setItem(STORE, JSON.stringify(data));
}

export function get<T>(key: string): T | undefined {
  return data[key]?.v as T | undefined;
}

export function set(key: string, value: unknown) {
  data[key] = { v: value, t: Date.now() };
  save();
  emit([key]);
}

export function remove(prefix: string) {
  const gone = Object.keys(data).filter((k) => k.startsWith(prefix));
  // A removed entry is kept as null, so the removal also syncs.
  for (const k of gone) data[k] = { v: null, t: Date.now() };
  save();
  emit(gone);
}

export function entries(): [string, Entry][] {
  return Object.entries(data);
}

/**
 * Takes entries from the online copy. An entry replaces ours only if it is newer.
 * Returns the keys where ours is newer or missing online, so they can be sent up.
 */
export function merge(remote: Record<string, Entry>): string[] {
  const changed: string[] = [];
  for (const [k, e] of Object.entries(remote)) {
    if (!data[k] || e.t > data[k].t) {
      data[k] = e;
      changed.push(k);
    }
  }
  save();
  if (changed.length) emit(changed, false);
  return Object.keys(data).filter((k) => !remote[k] || data[k].t > remote[k].t);
}

/** Called with the changed keys. `local` is false when the change came from the online copy. */
export function onChange(fn: Listener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(changed: string[], local = true) {
  for (const fn of listeners) fn(changed, local);
}
