import { dialog, shell, type BrowserWindow } from 'electron';
import { lookup } from 'node:dns/promises';
import { get } from 'node:https';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { display, msg, type Locale } from '../../i18n';
import { webAddress } from '../../agent/content';
import { check, Fault } from '../../agent/core/data';
import type { Reply, Request } from '../../agent/protocol';

const maxBytes = 2 * 1024 * 1024;
const prompting = new WeakSet<BrowserWindow>();

// Only a confirmed, single HTTPS GET. Pin the checked address for this socket,
// keeping TLS hostname verification. No redirects, browser cookies or Agent credentials.
async function download(url: URL, current: () => boolean) {
  const { address, family } = await lookup(url.hostname);
  check(ipaddr.process(address).range() === 'unicast' && current(), 'denied');
  return new Promise<string>((resolve, reject) => {
    const request = get(url, {
      agent: false, family, signal: AbortSignal.timeout(10_000),
      lookup: (_host, _options, done) => done(null, address, family),
      headers: { accept: 'image/png, image/jpeg, image/webp, image/gif' },
    }, async response => {
      try {
        const mime = response.headers['content-type']?.split(';')[0].trim().toLowerCase();
        check(response.statusCode === 200 && mime && /^image\/(png|jpeg|webp|gif)$/.test(mime), 'unsupported');
        check(Number(response.headers['content-length'] ?? 0) <= maxBytes, 'too_large');
        const body: Buffer[] = [];
        let bytes = 0;
        for await (const chunk of response) {
          check(current(), 'scope_changed');
          check((bytes += chunk.length) <= maxBytes, 'too_large');
          body.push(chunk);
        }
        check(current() && bytes > 0, 'incomplete');
        resolve('data:' + mime + ';base64,' + Buffer.concat(body).toString('base64'));
      } catch (error) {
        response.destroy();
        reject(error);
      }
    });
    request.on('error', () => reject(new Fault('incomplete')));
  });
}

export async function visitReplyURL(win: BrowserWindow, req: Extract<Request, { type: 'openLink' | 'loadImage' }>,
  locale: Locale, current: () => boolean): Promise<Reply> {
  const url = webAddress(req.url);
  check(url && current() && !prompting.has(win), 'denied');
  const image = req.type === 'loadImage';
  if (image) check(url.protocol === 'https:' && !url.port && !isIP(url.hostname) &&
    /^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/.test(url.hostname), 'denied');
  prompting.add(win);
  try {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question', defaultId: 0, cancelId: 0, noLink: true,
      buttons: [display(msg('common.cancel'), locale), display(msg(image ? 'agent.loadImage' : 'common.open'), locale)],
      message: display(msg(image ? 'agent.confirmImage' : 'agent.confirmLink', { host: url.host }), locale),
      detail: url.href,
    });
    if (response !== 1) return {};
    check(current(), 'scope_changed');
    if (image) return { image: await download(url, current) };
    await shell.openExternal(url.href);
    return {};
  } finally {
    prompting.delete(win);
  }
}
