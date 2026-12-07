// The "Sync devices" window, and the card you see after opening a sync link.

import * as transfer from './transfer.ts';
import * as store from './store.ts';
import * as srs from './srs.ts';
import { repertoires } from './repertoire.ts';
import { linesOf } from './repertoire.ts';

const isPhone = () => matchMedia('(pointer: coarse)').matches;

interface Progress {
  name: string;
  learned: number;
  total: number;
  line?: number; // Learn line you are on (1-based)
  lines: number;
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
    };
  });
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
      ? `<p>Nothing to send from this device yet. Practise a line first, or get progress from another device below.</p>`
      : `
        <ul class="progress-list">${p
          .map((x) => `<li><b>${esc(x.name)}</b>: ${x.learned} of ${x.total} learned${x.line ? ` · on line ${x.line}` : ''}</li>`)
          .join('')}</ul>
        ${qr ? `<div class="qr">${qr}</div>` : ''}
        <ol class="steps">
          ${
            qr
              ? `<li>On your phone, open open-point in <b>Safari or Chrome</b>.</li>
                 <li>Press <b>Sync devices</b>, then <b>Scan QR code</b>, and point it at this code.</li>`
              : `<li>Press <b>${canShare ? 'Share link' : 'Copy link'}</b> and send it to yourself.</li>
                 <li>Open it in <b>Chrome or Safari</b> on the other device, not inside another app.</li>`
          }
          <li>Done. Where both devices practised the same position, the newer result is kept.</li>
        </ol>
        <div class="row tight">
          ${canShare ? '<button class="primary" data-s="share">Share link</button>' : ''}
          <button ${canShare ? '' : 'class="primary"'} data-s="copy">Copy link</button>
        </div>
        <div class="copy-box" hidden>
          <label for="sync-link">Copy this link${phone ? ' (press and hold)' : ' (Ctrl+C)'}:</label>
          <textarea id="sync-link" rows="3" readonly>${esc(link)}</textarea>
        </div>
        <p class="muted small">The link holds your progress. Send it only to yourself.</p>
        ${
          transfer.isLocalCopy()
            ? `<p class="tip">This is the test copy on this computer. The link opens the live site (${esc(transfer.LIVE_URL)}), which keeps its own progress. Use the live site on this computer too, so both devices share one copy.</p>`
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
        <p>On the other device, open open-point and press <b>Sync devices</b>. ${
          canScan ? 'Then scan the code it shows:' : 'Then send the link here.'
        }</p>
        ${canScan ? '<button class="primary" data-s="scan">Scan QR code</button>' : ''}
        <form class="paste" data-s="paste">
          <label for="sync-paste">Or paste a sync link here:</label>
          <div class="row tight">
            <input id="sync-paste" type="url" placeholder="https://…#sync=…" autocomplete="off" />
            <button type="submit">Add</button>
          </div>
          <p class="paste-error" role="alert" hidden></p>
        </form>
      </section>`;
    // On a phone you usually receive (from the computer's QR code), so that part comes first.
    this.show(phone ? getSection + sendSection : sendSection + getSection);
    const scan = this.dialog.querySelector<HTMLElement>('[data-s=scan]');
    if (scan) scan.onclick = () => this.scan();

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
    this.dialog.querySelector<HTMLFormElement>('[data-s=paste]')!.onsubmit = (e) => {
      e.preventDefault();
      const value = this.dialog.querySelector<HTMLInputElement>('#sync-paste')!.value;
      this.receive(value);
    };
  }

  private scanner: { stop(): void; destroy(): void } | null = null;

  /** Scans a sync QR code with the camera, inside this page, so the progress lands in this browser. */
  private async scan() {
    this.show(`
      <h3>Scan the QR code</h3>
      <p>Point your camera at the code on your other device's screen.</p>
      <div class="scan-view"><video playsinline muted></video></div>
      <p class="scan-msg muted small" role="status">Starting the camera… If your browser asks, allow the camera.</p>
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
          if (!result.data.includes('#sync=')) {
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
        const learned =
          a.learned !== b.learned ? `now ${a.learned} of ${a.total} learned (was ${b.learned})` : `${a.learned} of ${a.total} learned`;
        const line = a.line && a.line !== b.line ? ` · now on line ${a.line} of ${a.lines}` : '';
        return `<li><b>${esc(a.name)}</b>: ${learned}${line}</li>`;
      })
      .join('');
    const tip = isPhone()
      ? `<p class="tip">If this page opened inside another app (WhatsApp, Instagram, a QR scanner), the progress was saved there, not in your usual browser. Open the link in Chrome or Safari instead.</p>`
      : '';
    this.show(
      r.changed
        ? `<h3>Progress added to this device</h3><ul class="progress-list">${lines}</ul>${tip}`
        : `<h3>Already up to date</h3><p>This device already had everything in that link.</p><ul class="progress-list">${lines}</ul>${tip}`,
      true,
    );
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
