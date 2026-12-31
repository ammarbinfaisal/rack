import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { preparePage, type Destination, type Page, type ServerManifest } from './response.js';

const navigationType = 'application/x-rack-navigation';
const bodyEnd = /<\/body\s*>/i;

export type Assets = { script: string; styles?: string[]; refresh?: string };
type Frame = { complete: true; page: Destination } | { complete: false; page: Page };

function scriptData(value: unknown) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function documentScripts(page: Page, assets: Assets) {
  return `<script type="application/json" id="rack-page-data">${scriptData({ layouts: page.layouts, params: page.params })}</script>` +
    (assets.refresh ? `<script type="module" src="${assets.refresh}"></script>` : '') +
    `<script type="module" src="${assets.script}"></script>`;
}

function withStyles(html: string, assets: Assets) {
  const styles = (assets.styles ?? []).map(style => `<link rel="stylesheet" href="${style}">`).join('');
  if (styles && /<\/head\s*>/i.test(html)) return html.replace(/<\/head\s*>/i, `\n${styles}\n</head>`);
  return html;
}

function pageStart(page: Page, assets: Assets) {
  const html = `<!doctype html>${withStyles(page.html, assets)}`;
  const end = html.search(bodyEnd);
  return end < 0 ? { start: html, end: '' } : { start: html.slice(0, end), end: html.slice(end) };
}

function streamingReplacement(loading: Page, page: Page) {
  let shared: string | undefined;
  for (let index = 0; index < loading.layouts.length && loading.layouts[index] === page.layouts[index]; index++) {
    shared = loading.layouts[index];
  }
  const script = `(() => {
const state = ${scriptData({ shared: shared ?? null, html: shared ? null : page.html })};
const template = document.getElementById('rack-stream-result');
const incoming = state.shared ? template.content : new DOMParser().parseFromString(state.html, 'text/html');
const outlet = (root) => Array.from(root.querySelectorAll('[data-rack-outlet]')).find((item) => item.getAttribute('data-rack-outlet') === state.shared);
const destination = outlet(document) || document.body;
const source = outlet(incoming) || incoming.body || incoming;
const title = incoming.querySelector('title')?.textContent;
destination.replaceChildren(...source.childNodes);
if (title) document.title = title;
template.remove();
})();`;
  return `<template id="rack-stream-result">${shared ? page.html : ''}</template><script>${script}</script>`;
}

function writeNavigation(res: ServerResponse, type: 'loading' | 'done', page: Destination) {
  res.write(`${JSON.stringify({ type, page })}\n`);
}

export async function serveRoute(req: IncomingMessage, res: ServerResponse, app: ServerManifest, assets: Assets,
  onError: (error: unknown) => void) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const url = new URL(req.url ?? '/', 'http://localhost');
  const navigation = req.headers.accept?.includes(navigationType) ?? false;
  const prepared = await preparePage(app, url, onError);
  const done = prepared.done.then(page => ({ complete: true as const, page }));
  const first = await (prepared.loading ? Promise.race([
    done,
    prepared.loading.then<Frame>(page => page ? { complete: false, page } : done),
  ]) : done);

  res.setHeader('Vary', 'Accept');
  res.setHeader('Cache-Control', 'no-cache');
  if (navigation) {
    const status = first.complete && !('location' in first.page) ? first.page.status : 200;
    res.writeHead(status, { 'Content-Type': `${navigationType}; charset=utf-8` });
    if (!first.complete) writeNavigation(res, 'loading', first.page);
    writeNavigation(res, 'done', (await done).page);
    res.end();
    return;
  }

  if (first.complete) {
    if ('location' in first.page) {
      res.writeHead(first.page.status, { Location: first.page.location }).end();
      return;
    }
    const page = pageStart(first.page, assets);
    res.writeHead(first.page.status, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(page.start + documentScripts(first.page, assets) + page.end);
    return;
  }

  const shell = pageStart(first.page, assets);
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.write(shell.start);
  const final = (await done).page;
  if ('location' in final) {
    res.end(`<script>location.replace(${scriptData(final.location)})</script>${shell.end}`);
    return;
  }
  res.end(streamingReplacement(first.page, final) + documentScripts(final, assets) + shell.end);
}

const contentType: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.html': 'text/html; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.map': 'application/json; charset=utf-8',
};

export async function serveStatic(req: IncomingMessage, res: ServerResponse, directory: string) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const url = new URL(req.url ?? '/', 'http://localhost');
  const pathname = decodeURIComponent(url.pathname);
  const file = resolve(directory, `.${pathname}`);
  if (!file.startsWith(directory + sep)) return false;
  const info = await stat(file).catch(() => undefined);
  if (!info?.isFile()) return false;
  res.writeHead(200, {
    'Content-Type': contentType[extname(file)] ?? 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (req.method === 'HEAD') res.end();
  else createReadStream(file).on('error', error => res.destroy(error)).pipe(res);
  return true;
}
