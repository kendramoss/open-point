// The "Sync devices" window, and the card you see after opening a sync link.

import * as transfer from './transfer.ts';
import * as cloud from './cloud.ts';
import * as store from './store.ts';
import * as srs from './srs.ts';
import { repertoires } from './repertoire.ts';
import { linesOf } from './repertoire.ts';
import { lessonsOf, tally, repTally, rate } from './lessons.ts';

const isPhone = () => matchMedia('(pointer: coarse)').matches;

interface Progress {
  name: string;
  learned: number;
  total: number;
  line?: number; // Learn line you are on (1-based)
  lines: number;
  tried: number; // lessons played at least once
  rate?: number; // success rate, all lessons
}

/** How far you are in each opening, for the summaries. */
function progress(): Progress[] {
  return repertoires().map((r) => {
    const mine = [...r.nodes.entries()].filter(([, n]) => n.mine);
    const idx = store.get<number>(`learn|${r.id}`);
    return {
      name: r.name,
      learned: mine.filter(([k]) => srs.isLearned(r.id, k)).length,
      total: mine.length,
      line: idx === undefined || idx === null ? undefined : idx + 1,
      lines: linesOf(r).length,
      tried: lessonsOf(r).filter((l) => tally(r.id, l.id)).length,
      rate: ((t) => (t ? rate(t) : undefined))(repTally(r.id)),
    };
  });
}

function summary(x: Progress) {
  return `${x.learned} of ${x.total} learned · ${x.tried} lessons tried${x.rate !== undefined ? ` · ${x.rate}% right` : ''}`;
}

function ago(t: number) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
}

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

export class SyncUI {
  private dialog: HTMLDialogElement;

  constructor(
    private onChanged: () => void,
    private flash: (msg: string) => void,
  ) {
    this.dialog = document.querySelector<HTMLDialogElement>('#sync-dialog')!;
    // Close when you click the dimmed area outside the window. Escape closes it too (built in).
    this.dialog.addEventListener('click', (e) => {
      if (e.target === this.dialog) this.dialog.close();
    });
    this.dialog.addEventListener('close', () => this.stopScan()); // never leave the camera on
  }

  /** Opens the Sync devices window. */
  async open() {
    this.show(`<p class="muted">Getting your progress ready…</p>`);
    const { positions, link } = await transfer.makeLink();
    const p = progress();
    const nothing = positions === 0 && p.every((x) => x.line === undefined);
    const phone = isPhone();
    const canShare = phone && typeof navigator.share === 'function';
    const qr = nothing || phone ? null : await transfer.qrSvg(link);

    const send = nothing
      ? `<p>Nothing to send yet.</p>`
      : `
        <ul class="progress-list">${p
          .map((x) => `<li><b>${esc(x.name)}</b>: ${summary(x)}</li>`)
          .join('')}</ul>
        ${qr ? `<div class="qr">${qr}</div>` : ''}
        <ol class="steps">
          ${
            qr
              ? `<li>On your phone, open open-point in <b>Safari or Chrome</b>.</li>
                 <li>Press <b>Sync devices</b>, then <b>Scan QR code</b>, and point it at this code.</li>`
              : `<li>Press <b>${canShare ? 'Share link' : 'Copy link'}</b> and send it to yourself.</li>
                 <li>Open it in <b>Chrome or Safari</b>.</li>`
          }
        </ol>
        <div class="row tight">
          ${canShare ? '<button class="primary" data-s="share">Share link</button>' : ''}
          <button ${canShare ? '' : 'class="primary"'} data-s="copy">Copy link</button>
        </div>
        <div class="copy-box" hidden>
          <label for="sync-link">Copy this link${phone ? ' (press and hold)' : ' (Ctrl+C)'}:</label>
          <textarea id="sync-link" rows="3" readonly>${esc(link)}</textarea>
        </div>
        ${
          transfer.isLocalCopy()
            ? `<p class="tip">Test copy: this link opens the live site.</p>`
            : ''
        }`;

    const canScan = !!navigator.mediaDevices?.getUserMedia;
    const sendSection = `
      <section>
        <h3>Send from this device</h3>
        ${send}
      </section>`;
    const getSection = `
      <section>
        <h3>Get progress from another device</h3>
        ${canScan ? '<button class="primary" data-s="scan">Scan QR code</button>' : ''}
        <form class="paste" data-s="paste">
          <label for="sync-paste">Or paste a link:</label>
          <div class="row tight">
            <input id="sync-paste" type="url" placeholder="https://…#sync=…" autocomplete="off" />
            <button type="submit">Add</button>
          </div>
          <p class="paste-error" role="alert" hidden></p>
        </form>
      </section>`;
    // On a phone you usually receive (from the computer's QR code), so that part comes first.
    const linkWay = phone ? getSection + sendSection : sendSection + getSection;
    this.show(`
      ${this.githubSection()}
      <details class="other-way">
        <summary>Without GitHub: one-time link or QR code</summary>
        ${linkWay}
      </details>`);
    this.wireGithub();
    for (const scan of this.dialog.querySelectorAll<HTMLElement>('[data-s=scan]')) scan.onclick = () => this.scan();

    this.wireSend(link);
    this.dialog.querySelector<HTMLFormElement>('[data-s=paste]')!.onsubmit = (e) => {
      e.preventDefault();
      const value = this.dialog.querySelector<HTMLInputElement>('#sync-paste')!.value;
      this.receive(value);
    };
  }

  // ---------- GitHub ----------

  private githubSection(): string {
    const st = cloud.getStatus();
    if (st.state === 'off')
      return `
        <section>
          <h3>Sync all your devices</h3>
          <p>Your progress is kept in a private gist in your GitHub account. Connect each device once. After that it syncs by itself.</p>
          <ol class="steps">
            <li><a href="https://github.com/settings/tokens/new?scopes=gist&amp;description=open-point" target="_blank" rel="noopener">Make a GitHub token</a>. Only the <b>gist</b> box should be ticked. For Expiration, pick <b>No expiration</b>.</li>
            <li>Paste it here and press <b>Connect</b>.</li>
            <li>Other devices: on this one press <b>Connect another device</b>, then scan that code with <b>Scan QR code</b> on the other device.</li>
          </ol>
          <form class="paste" data-s="gh-connect">
            <label for="gh-token">GitHub token:</label>
            <div class="row tight">
              <input id="gh-token" type="password" placeholder="ghp_…" autocomplete="off" spellcheck="false" />
              <button type="submit" class="primary">Connect</button>
            </div>
            <p class="paste-error gh-error" role="alert" hidden></p>
          </form>
          ${typeof navigator.mediaDevices?.getUserMedia === "function" ? '<p class="muted small">Already connected on another device? Press <b>Scan QR code</b> below and scan its <b>Connect another device</b> code.</p><button data-s="scan">Scan QR code</button>' : ''}
        </section>`;
    const when =
      st.state === 'ok' ? (st.at ? `Last synced ${ago(st.at)}.` : '') : st.state === 'syncing' ? 'Syncing…' : '';
    return `
      <section>
        <h3>Synced with GitHub</h3>
        <p>Account <b>${esc(cloud.account() ?? '')}</b>. This device syncs by itself. ${when}</p>
        ${st.state === 'error' ? `<p class="paste-error">${esc(st.message)}</p>` : ''}
        <div class="row tight">
          <button class="primary" data-s="gh-sync">Sync now</button>
          <button data-s="gh-add">Connect another device</button>
          <button data-s="gh-off">Disconnect</button>
        </div>
      </section>`;
  }

  private wireGithub() {
    const form = this.dialog.querySelector<HTMLFormElement>('[data-s=gh-connect]');
    if (form)
      form.onsubmit = async (e) => {
        e.preventDefault();
        const input = this.dialog.querySelector<HTMLInputElement>('#gh-token')!;
        const err = this.dialog.querySelector<HTMLElement>('.gh-error')!;
        if (!input.value.trim()) return;
        err.hidden = true;
        form.querySelector<HTMLButtonElement>('button')!.disabled = true;
        try {
          await cloud.connect(input.value);
          this.onChanged();
          this.open();
        } catch (x) {
          err.textContent = (x as Error).message;
          err.hidden = false;
          form.querySelector<HTMLButtonElement>('button')!.disabled = false;
        }
      };
    const syncNow = this.dialog.querySelector<HTMLElement>('[data-s=gh-sync]');
    if (syncNow)
      syncNow.onclick = async () => {
        await cloud.sync();
        this.onChanged();
        this.open();
      };
    const off = this.dialog.querySelector<HTMLElement>('[data-s=gh-off]');
    if (off)
      off.onclick = () => {
        cloud.disconnect();
        this.open();
      };
    const add = this.dialog.querySelector<HTMLElement>('[data-s=gh-add]');
    if (add) add.onclick = () => this.showConnectCode();
  }

  /** A code that connects another device to the same gist. */
  private async showConnectCode() {
    const link = cloud.connectLink(transfer.LIVE_URL)!;
    const phone = isPhone();
    const canShare = phone && typeof navigator.share === 'function';
    const qr = phone ? null : await transfer.qrSvg(link);
    this.show(`
      <h3>Connect another device</h3>
      ${qr ? `<div class="qr">${qr}</div>` : ''}
      <ol class="steps">
        <li>On the other device, open open-point and press <b>Sync devices</b>.</li>
        <li>${qr ? 'Press <b>Scan QR code</b> and point it at this code.' : `${canShare ? 'Share' : 'Copy'} this link to yourself, then paste it in <b>Or paste a link</b> there.`}</li>
      </ol>
      <p class="tip">This code holds your GitHub token. Only use it on your own devices.</p>
      <div class="row tight">
        ${canShare ? '<button data-s="share">Share link</button>' : ''}
        <button data-s="copy">Copy link</button>
        <button data-s="back">Back</button>
      </div>
      <div class="copy-box" hidden>
        <label for="sync-link">Copy this link${phone ? ' (press and hold)' : ' (Ctrl+C)'}:</label>
        <textarea id="sync-link" rows="3" readonly>${esc(link)}</textarea>
      </div>`);
    this.wireSend(link);
    this.dialog.querySelector<HTMLElement>('[data-s=back]')!.onclick = () => this.open();
  }

  private scanner: { stop(): void; destroy(): void } | null = null;

  /** Scans a sync QR code with the camera, inside this page, so the progress lands in this browser. */
  private async scan() {
    this.show(`
      <h3>Scan the QR code</h3>
      <div class="scan-view"><video playsinline muted></video></div>
      <p class="scan-msg muted small" role="status">Starting camera…</p>
      <button data-s="back">Cancel</button>`);
    const msg = this.dialog.querySelector<HTMLElement>('.scan-msg')!;
    this.dialog.querySelector<HTMLElement>('[data-s=back]')!.onclick = () => {
      this.stopScan();
      this.open();
    };
    const video = this.dialog.querySelector<HTMLVideoElement>('video')!;
    try {
      const { default: QrScanner } = await import('qr-scanner'); // loaded only when you scan
      const scanner = new QrScanner(
        video,
        (result) => {
          if (!result.data.includes('#sync=') && !result.data.includes('#connect=')) {
            msg.textContent = 'That QR code is not an open-point sync code. Point at the one in Sync devices.';
            return;
          }
          this.stopScan();
          this.receive(result.data);
        },
        {
          preferredCamera: 'environment',
          returnDetailedScanResult: true,
          highlightScanRegion: true,
          // A code with a lot of progress is dense. The default reads a 400 px copy of
          // the frame, which is too small for it, so read the middle at up to 1000 px.
          calculateScanRegion: (v: HTMLVideoElement) => {
            const side = Math.round(Math.min(v.videoWidth, v.videoHeight) * 0.85);
            const scaled = Math.min(side, 1000);
            return {
              x: Math.round((v.videoWidth - side) / 2),
              y: Math.round((v.videoHeight - side) / 2),
              width: side,
              height: side,
              downScaledWidth: scaled,
              downScaledHeight: scaled,
            };
          },
        },
      );
      this.scanner = scanner;
      await scanner.start();
      msg.textContent = 'Looking for the code…';
    } catch (e) {
      this.stopScan();
      const text = `${(e as Error)?.name ?? ''} ${(e as Error)?.message ?? e}`;
      msg.classList.remove('muted');
      msg.textContent = /denied|NotAllowed|permission/i.test(text)
        ? 'The camera is blocked for this site. Allow it in your browser settings, or press Cancel and paste the link instead.'
        : 'Could not start the camera. Press Cancel and paste the link instead.';
    }
  }

  private stopScan() {
    this.scanner?.stop();
    this.scanner?.destroy();
    this.scanner = null;
  }

  private showCopyBox() {
    const box = this.dialog.querySelector<HTMLElement>('.copy-box')!;
    box.hidden = false;
    const ta = box.querySelector('textarea')!;
    ta.focus();
    ta.select();
  }

  /** Merges a link (from the address bar, or pasted) and shows what changed. */
  async receive(pasted?: string) {
    // A connect code (from Connect another device): join the same GitHub gist.
    const text = pasted ?? location.hash;
    if (text.includes('#connect=')) {
      if (pasted === undefined) history.replaceState(null, '', location.pathname + location.search);
      try {
        await cloud.adopt(text);
        this.onChanged();
        return this.show(
          `<h3>This device is connected</h3><p>It syncs with your GitHub by itself now.</p><ul class="progress-list">${progress()
            .map((x) => `<li><b>${esc(x.name)}</b>: ${summary(x)}</li>`)
            .join('')}</ul>`,
          true,
        );
      } catch (e) {
        return this.show(`<h3>Could not connect</h3><p>${esc((e as Error).message)}</p>`, true);
      }
    }
    const before = progress();
    const r = await transfer.receive(pasted);
    if (!r) return;
    if ('error' in r) {
      if (pasted !== undefined) {
        // Shown inside the window: a toast would sit behind the dimmed background.
        const el = this.dialog.querySelector<HTMLElement>('.paste-error')!;
        el.textContent = r.error;
        el.hidden = false;
        el.scrollIntoView({ block: 'nearest' });
        return;
      }
      return this.show(`<h3>That sync link didn't work</h3><p>${esc(r.error)}</p>`, true);
    }
    this.onChanged();
    const after = progress();
    const lines = after
      .map((a, i) => {
        const b = before[i];
        const was = [
          a.learned !== b.learned ? `${b.learned} learned` : '',
          a.tried !== b.tried ? `${b.tried} tried` : '',
          a.rate !== b.rate && b.rate !== undefined ? `${b.rate}%` : '',
        ].filter(Boolean);
        return `<li><b>${esc(a.name)}</b>: ${summary(a)}${was.length ? ` <span class="muted">(was ${was.join(', ')})</span>` : ''}</li>`;
      })
      .join('');
    const title = r.changed ? 'Progress added' : 'Already up to date';
    if (!r.theyLack) {
      return this.show(
        `<h3>${title}</h3><ul class="progress-list">${lines}</ul><p><b>Both devices now match.</b></p>`,
        true,
      );
    }
    // Two-way: this device has progress the other one doesn't. Send it back so both match.
    const { link } = await transfer.makeLink();
    const qr = await transfer.qrSvg(link);
    const phone = isPhone();
    const canShare = phone && typeof navigator.share === 'function';
    this.show(
      `<h3>${title}</h3><ul class="progress-list">${lines}</ul>
      <section class="send-back">
        <h3>Now send this device's progress back</h3>
        <p>This device has progress the other one doesn't. Send it back so both match.</p>
        ${qr ? `<div class="qr">${qr}</div>` : ''}
        <ol class="steps">
          <li>On the other device, press <b>Sync devices</b>, then <b>Scan QR code</b>${qr ? ', and point it at this code' : ''}.</li>
          <li>${qr ? 'No camera there? ' : ''}${canShare ? 'Share' : 'Copy'} the link and open it there.</li>
        </ol>
        <div class="row tight">
          ${canShare ? '<button data-s="share">Share link</button>' : ''}
          <button data-s="copy">Copy link</button>
        </div>
        <div class="copy-box" hidden>
          <label for="sync-link">Copy this link${phone ? ' (press and hold)' : ' (Ctrl+C)'}:</label>
          <textarea id="sync-link" rows="3" readonly>${esc(link)}</textarea>
        </div>
      </section>`,
      true,
    );
    this.wireSend(link);
  }

  /** Copy and Share buttons for a link. */
  private wireSend(link: string) {
    const copy = this.dialog.querySelector<HTMLElement>('[data-s=copy]');
    if (copy)
      copy.onclick = () =>
        navigator.clipboard
          .writeText(link)
          .then(() => this.flash('Sync link copied'))
          .catch(() => this.showCopyBox()); // some phone browsers block copying: show the link to copy by hand
    const share = this.dialog.querySelector<HTMLElement>('[data-s=share]');
    if (share)
      share.onclick = () =>
        navigator.share({ title: 'open-point progress', url: link }).catch((e: Error) => {
          if (e.name !== 'AbortError') this.showCopyBox();
        });
  }

  private show(body: string, done = false) {
    this.dialog.innerHTML = `
      <div class="sheet-head">
        <h2>Sync devices</h2>
        <button class="close" aria-label="Close" data-s="close">✕</button>
      </div>
      <div class="sheet-body">${body}${done ? '<button class="primary" data-s="ok">OK</button>' : ''}</div>`;
    for (const b of this.dialog.querySelectorAll<HTMLElement>('[data-s=close], [data-s=ok]')) b.onclick = () => this.dialog.close();
    if (!this.dialog.open) this.dialog.showModal();
  }
}
