// Sync through your own GitHub account: no server of ours, no paid database.
//
// Your progress is kept in one private (secret) gist in your GitHub account,
// in a file named open-point-progress.json. Each device connects once with a
// GitHub token that can only touch gists. After that every device syncs by
// itself: when the app opens, a few seconds after you practise, and when you
// come back to the tab. Syncing reads the gist, merges it in (the newer copy
// of each entry wins; lesson scores are kept per device, so they add up),
// and writes the result back if this device had anything new.
//
// The token and gist id stay on this device (localStorage), never in a sync link.

import * as store from './store.ts';

const SETTINGS = 'open-point:github';
const FILE = 'open-point-progress.json';
const API = 'https://api.github.com';
const PUSH_DELAY = 4000; // wait for a burst of moves to finish before writing
const PULL_EVERY = 2 * 60 * 1000; // while the tab is open

interface Settings {
  token: string;
  gistId: string;
  login: string;
  lastSync?: number;
}

export type Status =
  | { state: 'off' }
  | { state: 'syncing' }
  | { state: 'ok'; at: number }
  | { state: 'error'; message: string };

let status: Status = settings() ? { state: 'ok', at: settings()!.lastSync ?? 0 } : { state: 'off' };
const listeners = new Set<(s: Status) => void>();

function settings(): Settings | null {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS) ?? 'null');
  } catch {
    return null;
  }
}

function setStatus(s: Status) {
  status = s;
  for (const fn of listeners) fn(s);
}

export const getStatus = () => status;
export const account = () => settings()?.login ?? null;
export function onStatus(fn: (s: Status) => void) {
  listeners.add(fn);
}

class GitHubError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

async function gh<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      ...init,
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
  } catch {
    throw new GitHubError(0, 'No connection. It will sync when you are back online.');
  }
  if (res.status === 401) throw new GitHubError(401, 'GitHub did not accept the token. Connect again with a new one.');
  if (res.status === 403 || res.status === 404)
    throw new GitHubError(res.status, 'The token cannot use gists. Make one with the "gist" permission.');
  if (!res.ok) throw new GitHubError(res.status, `GitHub error ${res.status}. It will try again later.`);
  return res.json() as Promise<T>;
}

interface Gist {
  id: string;
  files: Record<string, { content?: string; truncated?: boolean; raw_url?: string } | null>;
}

const payload = () => JSON.stringify({ v: 1, data: Object.fromEntries(store.entries()) });

/** Connects this device: checks the token, then finds your open-point gist or makes one. */
export async function connect(token: string): Promise<void> {
  token = token.trim();
  setStatus({ state: 'syncing' });
  try {
    const me = await gh<{ login: string }>(token, '/user');
    let gistId: string | undefined;
    for (let page = 1; page <= 10 && !gistId; page++) {
      const list = await gh<Gist[]>(token, `/gists?per_page=100&page=${page}`);
      gistId = list.find((g) => g.files[FILE])?.id;
      if (list.length < 100) break;
    }
    if (!gistId) {
      const made = await gh<Gist>(token, '/gists', {
        method: 'POST',
        body: JSON.stringify({
          description: 'open-point progress (kept by the open-point app; do not edit)',
          public: false,
          files: { [FILE]: { content: payload() } },
        }),
      });
      gistId = made.id;
    }
    localStorage.setItem(SETTINGS, JSON.stringify({ token, gistId, login: me.login } satisfies Settings));
  } catch (e) {
    setStatus({ state: 'off' });
    throw e;
  }
  await sync();
}

const CONNECT = '#connect=';

/** A link that connects another device to the same gist. It holds your token: only for your own devices. */
export function connectLink(liveUrl: string): string | null {
  const s = settings();
  if (!s) return null;
  const data = btoa(JSON.stringify([s.token, s.gistId, s.login])).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${liveUrl}${CONNECT}${data}`;
}

/** Connects this device from a connect link (scanned, pasted, or opened). Returns false if it isn't one. */
export async function adopt(text: string): Promise<boolean> {
  const at = text.indexOf(CONNECT);
  if (at < 0) return false;
  let token: string, gistId: string, login: string;
  try {
    [token, gistId, login] = JSON.parse(atob(text.slice(at + CONNECT.length).trim().replace(/-/g, '+').replace(/_/g, '/')));
  } catch {
    throw new Error('This connect code is broken or cut short. Make a new one on your other device.');
  }
  localStorage.setItem(SETTINGS, JSON.stringify({ token, gistId, login } satisfies Settings));
  await sync();
  if (status.state === 'error') {
    const message = status.message;
    disconnect();
    throw new Error(message);
  }
  return true;
}

/** Forgets the token on this device. The gist and your progress stay. */
export function disconnect() {
  localStorage.removeItem(SETTINGS);
  setStatus({ state: 'off' });
}

let running: Promise<void> | null = null;
let again = false;

/** Reads the gist, merges it in, and writes back what this device has that the gist doesn't. */
export function sync(): Promise<void> {
  if (running) {
    again = true; // one more round when this one ends, so nothing is missed
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await syncOnce();
      } while (again);
    } finally {
      running = null;
    }
  })();
  return running;
}

async function syncOnce() {
  const s = settings();
  if (!s) return;
  setStatus({ state: 'syncing' });
  try {
    const gist = await gh<Gist>(s.token, `/gists/${s.gistId}`);
    const file = gist.files[FILE];
    let text = file?.content ?? '';
    if (file?.truncated && file.raw_url) text = await (await fetch(file.raw_url, { cache: 'no-store' })).text();
    let remote: Record<string, store.Entry> = {};
    try {
      remote = (JSON.parse(text || '{}') as { data?: Record<string, store.Entry> }).data ?? {};
    } catch {
      remote = {}; // a damaged file is replaced by this device's copy
    }
    const gistIsBehind = store.merge(remote).length > 0;
    if (gistIsBehind || !file)
      await gh(s.token, `/gists/${s.gistId}`, { method: 'PATCH', body: JSON.stringify({ files: { [FILE]: { content: payload() } } }) });
    const at = Date.now();
    localStorage.setItem(SETTINGS, JSON.stringify({ ...s, lastSync: at }));
    setStatus({ state: 'ok', at });
  } catch (e) {
    if (e instanceof GitHubError && e.code === 404) {
      // The gist was deleted: make a new one next time you connect.
      disconnect();
      setStatus({ state: 'error', message: 'Your open-point gist is gone. Connect again to make a new one.' });
      return;
    }
    setStatus({ state: 'error', message: (e as Error).message });
  }
}

let pushTimer: number | undefined;

/** Starts syncing by itself: now, after you practise, when you come back, and every few minutes. */
export function startAuto() {
  store.onChange((_keys, local) => {
    if (!local || !settings()) return; // changes that came from the gist need no write-back
    clearTimeout(pushTimer);
    pushTimer = window.setTimeout(() => sync(), PUSH_DELAY);
  });
  document.addEventListener('visibilitychange', () => {
    if (!settings()) return;
    if (document.visibilityState === 'visible') sync();
    else if (pushTimer !== undefined) {
      clearTimeout(pushTimer); // leaving the tab: write now, not in a few seconds
      pushTimer = undefined;
      sync();
    }
  });
  setInterval(() => {
    if (settings() && document.visibilityState === 'visible') sync();
  }, PULL_EVERY);
  if (settings()) sync();
}
