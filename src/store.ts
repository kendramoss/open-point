// Your saved data (practice progress, which Learn line you are on).
//
// Everything is kept in this browser. Each entry carries the time it was last
// changed, so a sync link from another device (transfer.ts) can be merged in:
// the newer copy of each entry wins.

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

/** Takes entries another tab saved that are newer than ours. Returns their keys. */
function pullFromDisk(raw: string | null): string[] {
  let disk: Data;
  try {
    disk = JSON.parse(raw ?? '{}');
  } catch {
    return [];
  }
  const newer: string[] = [];
  for (const [k, e] of Object.entries(disk)) {
    if (!data[k] || e.t > data[k].t) {
      data[k] = e;
      newer.push(k);
    }
  }
  return newer;
}

function save() {
  // Another tab may have saved since we loaded: keep its newer entries, don't overwrite them.
  pullFromDisk(localStorage.getItem(STORE));
  localStorage.setItem(STORE, JSON.stringify(data));
}

// Another tab on this device saved: pick up its changes straight away.
addEventListener('storage', (e) => {
  if (e.key !== STORE) return;
  const newer = pullFromDisk(e.newValue);
  if (newer.length) emit(newer, false);
});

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
 * Takes entries from another device. An entry replaces ours only if it is newer.
 * Returns the keys where ours is newer or missing there.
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

/** Called with the changed keys. `local` is false when the change came from another device. */
export function onChange(fn: Listener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(changed: string[], local = true) {
  for (const fn of listeners) fn(changed, local);
}
