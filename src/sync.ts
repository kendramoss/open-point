// Sync your progress between devices through Supabase (free tier).
//
// - Sign in with a link sent to your email (no password).
// - Your data stays in this browser first (store.ts). When you are signed in,
//   it is copied to the database and back; the newer copy of each entry wins.
// - No Supabase SDK: a few fetch calls keep the page light.
//
// Set up: see supabase/README.md. The URL and the publishable (anon) key go in
// .env.local as VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY. The anon key is
// meant to be public; row level security keeps each person's rows private.

import * as store from './store.ts';

const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const SESSION = 'open-point:session';
const PUSH_DELAY = 1500;

export const configured = Boolean(URL_ && KEY);

interface Session {
  access_token: string;
  refresh_token: string;
  expires_at: number; // seconds
  user: { id: string; email?: string };
}

export type Status =
  | { state: 'off' } // not set up
  | { state: 'signed-out' }
  | { state: 'link-sent'; email: string }
  | { state: 'syncing'; email?: string }
  | { state: 'synced'; email?: string; at: number }
  | { state: 'error'; email?: string; message: string };

let session: Session | null = readSession();
let status: Status = !configured ? { state: 'off' } : session ? { state: 'syncing', email: session.user.email } : { state: 'signed-out' };
const listeners = new Set<(s: Status) => void>();
const dirty = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;

export function onStatus(fn: (s: Status) => void) {
  listeners.add(fn);
  fn(status);
}

function setStatus(s: Status) {
  status = s;
  for (const fn of listeners) fn(s);
}

function readSession(): Session | null {
  try {
    return JSON.parse(localStorage.getItem(SESSION) ?? 'null');
  } catch {
    return null;
  }
}

function saveSession(s: Session | null) {
  session = s;
  if (s) localStorage.setItem(SESSION, JSON.stringify(s));
  else localStorage.removeItem(SESSION);
}

function headers(extra: Record<string, string> = {}) {
  return {
    apikey: KEY!,
    'Content-Type': 'application/json',
    ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
    ...extra,
  };
}

// ---------- sign in ----------

/** Where the email link sends you back to: this page, without any #hash. */
function returnUrl() {
  return location.href.split('#')[0];
}

export async function sendLink(email: string) {
  const r = await fetch(`${URL_}/auth/v1/otp?redirect_to=${encodeURIComponent(returnUrl())}`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ email, create_user: true }),
  });
  if (!r.ok) throw new Error(await errorText(r));
  setStatus({ state: 'link-sent', email });
}

/** After you click the email link, the page opens with the session in the #hash. */
async function takeSessionFromLink(): Promise<boolean> {
  const hash = new URLSearchParams(location.hash.slice(1));
  const access = hash.get('access_token');
  const refresh = hash.get('refresh_token');
  if (hash.get('error_description')) {
    history.replaceState(null, '', returnUrl());
    setStatus({ state: 'error', message: hash.get('error_description')!.replace(/\+/g, ' ') });
    return false;
  }
  if (!access || !refresh) return false;
  history.replaceState(null, '', returnUrl()); // don't leave the token in the address bar
  const expiresIn = Number(hash.get('expires_in') ?? 3600);
  saveSession({ access_token: access, refresh_token: refresh, expires_at: Date.now() / 1000 + expiresIn, user: { id: '' } });
  const user = await fetch(`${URL_}/auth/v1/user`, { headers: headers() }).then((r) => (r.ok ? r.json() : null));
  if (!user) {
    saveSession(null);
    return false;
  }
  saveSession({ ...session!, user: { id: user.id, email: user.email } });
  return true;
}

async function freshSession(): Promise<Session | null> {
  if (!session) return null;
  if (session.expires_at - 60 > Date.now() / 1000) return session;
  const r = await fetch(`${URL_}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: KEY!, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  });
  if (!r.ok) {
    saveSession(null);
    setStatus({ state: 'signed-out' });
    return null;
  }
  const s = await r.json();
  saveSession({ access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at, user: { id: s.user.id, email: s.user.email } });
  return session;
}

export async function signOut() {
  if (session) await fetch(`${URL_}/auth/v1/logout`, { method: 'POST', headers: headers() }).catch(() => {});
  saveSession(null);
  setStatus({ state: 'signed-out' });
}

// ---------- copying data ----------

/** Pulls everything, keeps the newer copy of each entry, and sends up what we have that is newer. */
export async function syncNow() {
  const s = await freshSession();
  if (!s) return;
  setStatus({ state: 'syncing', email: s.user.email });
  try {
    const r = await fetch(`${URL_}/rest/v1/progress?select=key,value`, { headers: headers() });
    if (!r.ok) throw new Error(await errorText(r));
    const rows: { key: string; value: store.Entry }[] = await r.json();
    const remote = Object.fromEntries(rows.map((x) => [x.key, x.value]));
    for (const k of store.merge(remote)) dirty.add(k);
    await push();
  } catch (e) {
    setStatus({ state: 'error', email: s.user.email, message: (e as Error).message });
  }
}

async function push() {
  const s = await freshSession();
  if (!s || !dirty.size) {
    if (s) setStatus({ state: 'synced', email: s.user.email, at: Date.now() });
    return;
  }
  const all = new Map(store.entries());
  const keys = [...dirty];
  dirty.clear();
  const body = keys.filter((k) => all.has(k)).map((k) => ({ user_id: s.user.id, key: k, value: all.get(k) }));
  const r = await fetch(`${URL_}/rest/v1/progress?on_conflict=user_id,key`, {
    method: 'POST',
    headers: headers({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
    body: JSON.stringify(body),
    keepalive: body.length < 200, // lets the last save finish when you close the tab
  });
  if (!r.ok) {
    for (const k of keys) dirty.add(k); // try again next time
    throw new Error(await errorText(r));
  }
  setStatus({ state: 'synced', email: s.user.email, at: Date.now() });
}

function schedulePush() {
  clearTimeout(timer);
  timer = setTimeout(() => push().catch((e) => setStatus({ state: 'error', email: session?.user.email, message: e.message })), PUSH_DELAY);
}

async function errorText(r: Response) {
  try {
    const j = await r.json();
    return j.msg ?? j.message ?? j.error_description ?? `Error ${r.status}`;
  } catch {
    return `Error ${r.status}`;
  }
}

/** Starts syncing: handles a returning email link, then pulls and pushes. */
export async function startSync() {
  if (!configured) return;
  store.onChange((keys, local) => {
    if (!local || !session) return;
    for (const k of keys) dirty.add(k);
    schedulePush();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && dirty.size) push().catch(() => {});
    if (document.visibilityState === 'visible' && session) syncNow();
  });
  await takeSessionFromLink();
  if (session) await syncNow();
  else if (status.state !== 'error') setStatus({ state: 'signed-out' });
}
