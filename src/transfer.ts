// Sync between devices with a link: no server, no account.
//
// "Sync devices" packs your progress into a link. The progress goes after the
// #, which browsers never send to the website, so it only travels where you
// send it (a QR code on screen, or a message to yourself). Opening the link on
// another device merges it in: for every item, the newer copy wins.
//
// To keep the link short enough for a QR code, each practised position is
// 8 bytes: a 4-byte hash of the position, its box, and when it last changed.

import * as store from './store.ts';
import { repertoires } from './repertoire.ts';
import { WAIT } from './srs.ts';
import type { Tally } from './lessons.ts';
import type { Miss } from './misses.ts';

const EPOCH = Date.UTC(2026, 0, 1);
const MINUTE = 60_000;
const REMOVED = 255;
const PREFIX = '#sync=';

/** The live site. Links made on a test copy (localhost) point here, so other devices can open them. */
export const LIVE_URL = 'https://kendramoss.github.io/open-point/';

/** True when this page is a test copy running on this computer, not the live site. */
export function isLocalCopy(): boolean {
  return /^(localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/.test(location.hostname);
}

function siteUrl(): string {
  return isLocalCopy() ? LIVE_URL : `${location.origin}${location.pathname}`;
}

/** Short id for a position, the same on every device. FNV-1a, 32 bits. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

const toMin = (t: number) => Math.max(0, Math.floor((t - EPOCH) / MINUTE));
const fromMin = (m: number) => EPOCH + m * MINUTE;

interface Payload {
  v: 1;
  l: Record<string, [index: number, minute: number]>; // which Learn line you are on
  s: Record<string, string>; // practised positions, packed, base64url
  c?: Record<string, [runs: number, right: number, asked: number, lastRight: number, lastAsked: number, minute: number]>; // lesson scores, by rep|lesson|device
  m?: Record<string, [n: number, streak: number, path: string, right: string, minute: number] | [minute: number]>; // openings to practise, by rep|position; only a time = cleared
}

export interface Summary {
  positions: number;
  link: string;
}

/** Builds the sync link for everything saved on this device. */
export async function makeLink(): Promise<Summary> {
  const payload: Payload = { v: 1, l: {}, s: {} };
  const packed: Record<string, number[]> = {};
  let positions = 0;
  for (const [key, e] of store.entries()) {
    const [kind, rep, pos] = key.split('|');
    if (kind === 'learn' && typeof e.v === 'number') payload.l[rep] = [e.v, toMin(e.t)];
    if (kind === 'stat' && e.v) {
      const t = e.v as Tally;
      (payload.c ??= {})[key.slice(5)] = [t.runs, t.right, t.asked, t.lastRight, t.lastAsked, toMin(e.t)];
    }
    if (kind === 'miss') {
      const x = e.v as Miss | null;
      (payload.m ??= {})[key.slice(5)] = x ? [x.n, x.streak, x.path.join(' '), x.right, toMin(e.t)] : [toMin(e.t)];
    }
    if (kind === 'srs' && pos) {
      const box = (e.v as { box: number } | null)?.box ?? REMOVED;
      const m = toMin(e.t);
      const h = hash(pos);
      (packed[rep] ??= []).push(h >>> 24, (h >>> 16) & 255, (h >>> 8) & 255, h & 255, box, m >>> 16, (m >>> 8) & 255, m & 255);
      if (box !== REMOVED) positions++;
    }
  }
  for (const [rep, bytes] of Object.entries(packed)) payload.s[rep] = b64(new Uint8Array(bytes));
  const data = b64(await squeeze(new TextEncoder().encode(JSON.stringify(payload)), 'compress'));
  return { positions, link: `${siteUrl()}${PREFIX}${data}` };
}

/**
 * Merges a sync link in. With no argument, uses the address the page was
 * opened with (and removes the link from the address bar); with a string,
 * uses a link you pasted. Returns how many items changed, or null if there
 * was no link.
 */
export async function receive(pasted?: string): Promise<{ changed: number; theyLack: number } | { error: string } | null> {
  let data: string;
  if (pasted === undefined) {
    if (!location.hash.startsWith(PREFIX)) return null;
    data = location.hash.slice(PREFIX.length);
    history.replaceState(null, '', location.pathname + location.search);
  } else {
    const at = pasted.indexOf(PREFIX);
    if (at < 0) return { error: 'That is not a sync link. It should contain "#sync=".' };
    data = pasted.slice(at + PREFIX.length).trim();
  }
  try {
    const json = new TextDecoder().decode(await squeeze(unb64(data), 'decompress'));
    const p = JSON.parse(json) as Payload;
    if (p.v !== 1) return { error: 'This sync link is from a newer version of open-point. Reload and try again.' };

    const remote: Record<string, store.Entry> = {};
    for (const [rep, [index, m]] of Object.entries(p.l)) remote[`learn|${rep}`] = { v: index, t: fromMin(m) };
    for (const [id, [runs, right, asked, lastRight, lastAsked, m]] of Object.entries(p.c ?? {}))
      remote[`stat|${id}`] = { v: { runs, right, asked, lastRight, lastAsked } satisfies Tally, t: fromMin(m) };
    for (const [id, x] of Object.entries(p.m ?? {}))
      remote[`miss|${id}`] =
        x.length === 1
          ? { v: null, t: fromMin(x[0]) }
          : { v: { n: x[0], streak: x[1], path: x[2].split(' '), right: x[3] } satisfies Miss, t: fromMin(x[4]) };

    for (const r of repertoires()) {
      const bytes = p.s[r.id] ? unb64(p.s[r.id]) : null;
      if (!bytes) continue;
      // Positions are sent as hashes; find them in this device's copy of the tree.
      const byHash = new Map<number, string>();
      for (const [pos, node] of r.nodes) if (node.mine) byHash.set(hash(pos), pos);
      for (let i = 0; i + 8 <= bytes.length; i += 8) {
        const h = ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
        const box = bytes[i + 4];
        const t = fromMin((bytes[i + 5] << 16) | (bytes[i + 6] << 8) | bytes[i + 7]);
        const pos = byHash.get(h);
        if (!pos) continue; // a position this version of the tree no longer has
        remote[`srs|${r.id}|${pos}`] = { v: box === REMOVED ? null : { box, due: t + WAIT[box] }, t };
      }
    }
    const before = new Map(store.entries());
    store.merge(remote);
    const changed = store.entries().filter(([k, e]) => before.get(k) !== e).length;
    // What this device has that the link didn't: the other device needs a link back.
    // Compared by the minute, the precision a link carries.
    const sendable = (k: string) => /^(learn|srs|stat|miss)\|/.test(k);
    const theyLack = store
      .entries()
      .filter(([k, e]) => sendable(k) && (!remote[k] || toMin(e.t) > toMin(remote[k].t)))
      .filter(([k, e]) => !(/^(srs|miss)\|/.test(k) && e.v === null && !remote[k])).length; // a removal they never had
    return { changed, theyLack };
  } catch {
    return { error: 'This sync link is broken or cut short. Copy the whole link and try again.' };
  }
}

/** Draws the link as a QR code (SVG), or returns null if it is too long for one. */
export async function qrSvg(link: string): Promise<string | null> {
  const { renderSVG } = await import('uqr'); // loaded only when you open Sync devices
  try {
    return renderSVG(link, { ecc: 'L', border: 2 });
  } catch {
    return null;
  }
}

// ---------- helpers ----------

async function squeeze(bytes: Uint8Array, way: 'compress' | 'decompress'): Promise<Uint8Array> {
  const stream =
    way === 'compress' ? new CompressionStream('deflate-raw') : new DecompressionStream('deflate-raw');
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

function b64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
