import { hydrateRoot } from 'rack/dom/client';
import { jsx } from 'rack/jsx-runtime';
import { installRouter, publishNavigation, type NavigateOptions, type Router } from './navigation.js';
import type { ClientReference } from './islands.js';
import type { Destination, NavigationChunk, Page } from './response.js';

type ClientModules = Record<string, () => Promise<Record<string, unknown>>>;
type InitialPage = Pick<Page, 'layouts' | 'params'>;

function readInitialPage(): InitialPage {
  const state = document.getElementById('rack-page-data');
  return state?.textContent ? JSON.parse(state.textContent) : { layouts: [], params: {} };
}

function findOutlet(root: ParentNode, id: string) {
  return [...root.querySelectorAll('[data-rack-outlet]')].find(element => element.getAttribute('data-rack-outlet') === id);
}

function getLink(target: EventTarget | null) {
  if (!(target instanceof Element)) return;
  const anchor = target.closest<HTMLAnchorElement>('a[data-rack-link]');
  if (anchor && !anchor.hasAttribute('download') && (!anchor.target || anchor.target === '_self')) return anchor;
}

function reviver(_: string, value: any) {
  if (value?.$rack === 'reset') return () => router.refresh();
  if (value?.$rack === 'error') return Object.assign(new Error(value.message), { name: value.name });
  if (value?.$rack === 'bigint') return BigInt(value.value);
  return value;
}

async function requestPage(url: URL, signal?: AbortSignal, onLoading?: (page: Page) => void): Promise<Destination> {
  const response = await fetch(url, { signal, headers: { Accept: 'application/x-rack-navigation' } });
  if (!response.body || !response.headers.get('Content-Type')?.startsWith('application/x-rack-navigation')) {
    throw new Error(`Unable to load ${url.pathname}`);
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += value;
      let newline = pending.indexOf('\n');
      while (newline !== -1) {
        const chunk: NavigationChunk = JSON.parse(pending.slice(0, newline));
        pending = pending.slice(newline + 1);
        if (chunk.type === 'done') return chunk.page;
        onLoading?.(chunk.page);
        newline = pending.indexOf('\n');
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  throw new Error(`Incomplete response for ${url.pathname}`);
}

let router: Router;

export function start(modules: ClientModules) {
  let current = readInitialPage();
  let pending: AbortController | undefined;
  const roots = new Map<Element, ReturnType<typeof hydrateRoot>>();
  const mounting = new WeakSet<Element>();
  const prefetched = new Map<string, { page: Destination; expires: number }>();
  const prefetching = new Set<string>();

  function hydrate(scope: ParentNode) {
    for (const element of scope.querySelectorAll('[data-rack-island]')) {
      if (roots.has(element) || mounting.has(element)) continue;
      const data = element.getAttribute('data-rack-island');
      if (!data) continue;
      mounting.add(element);
      void (async () => {
        const [reference, props] = JSON.parse(data, reviver) as [ClientReference, Record<string, unknown>];
        const load = modules[reference.file];
        if (!load) throw new Error(`Missing client module ${reference.file}`);
        const component = (await load())[reference.name];
        if (!element.isConnected) return;
        if (typeof component !== 'function') throw new Error(`Missing client export ${reference.name} in ${reference.file}`);
        roots.set(element, hydrateRoot(element, jsx(component, props)));
      })().catch(error => console.error(error)).finally(() => mounting.delete(element));
    }
  }

  function applyPage(page: Page) {
    const incoming = new DOMParser().parseFromString(page.html, 'text/html');
    let shared: string | undefined;
    const count = Math.min(page.layouts.length, current.layouts.length);
    for (let index = 0; index < count && page.layouts[index] === current.layouts[index]; index++) {
      shared = page.layouts[index];
    }
    const previousOutlet = shared ? findOutlet(document, shared) : undefined;
    const nextOutlet = shared ? findOutlet(incoming, shared) : undefined;
    const destination = nextOutlet && previousOutlet ? previousOutlet : document.body;
    const source = nextOutlet && previousOutlet ? nextOutlet : incoming.body;
    for (const [element, root] of roots) {
      if (destination.contains(element)) {
        root.unmount();
        roots.delete(element);
      }
    }
    destination.replaceChildren(...[...source.childNodes].map(node => document.importNode(node, true)));
    const title = incoming.querySelector('title');
    if (title) document.title = title.textContent ?? '';
    current = page;
    hydrate(destination);
  }

  async function navigate(href: string, action: 'push' | 'replace' | 'pop', options: NavigateOptions = {}) {
    const url = new URL(href, window.location.href);
    if (url.origin !== window.location.origin) {
      if (action === 'replace') window.location.replace(url.href);
      else window.location.assign(url.href);
      return;
    }
    pending?.abort();
    const request = new AbortController();
    pending = request;
    try {
      let target = url;
      const cached = prefetched.get(target.href);
      let page = cached && cached.expires > Date.now() ? cached.page : undefined;
      prefetched.delete(target.href);
      for (let redirects = 0; redirects < 10; redirects++) {
        page ??= await requestPage(target, request.signal, loading => {
          if (pending === request) applyPage(loading);
        });
        if (!('location' in page)) break;
        target = new URL(page.location, target);
        if (target.origin !== window.location.origin) {
          window.location.assign(target.href);
          return;
        }
        page = undefined;
      }
      if (!page || 'location' in page) throw new Error(`Too many redirects for ${url.pathname}`);
      if (pending !== request) return;
      if (action === 'push') window.history.pushState(null, '', target);
      else if (action === 'replace' || target.href !== url.href) window.history.replaceState(null, '', target);
      applyPage(page);
      publishNavigation(page.params);
      if (options.scroll !== false && action !== 'pop') {
        const anchor = target.hash && document.getElementById(decodeURIComponent(target.hash.slice(1)));
        if (anchor) anchor.scrollIntoView();
        else window.scrollTo(0, 0);
      }
    } catch (error) {
      if (request.signal.aborted) return;
      console.error(error);
      if (action === 'replace') window.location.replace(url.href);
      else window.location.assign(url.href);
    } finally {
      if (pending === request) pending = undefined;
    }
  }

  router = {
    push: (href, options) => { void navigate(href, 'push', options); },
    replace: (href, options) => { void navigate(href, 'replace', options); },
    refresh: () => {
      prefetched.delete(window.location.href);
      void navigate(window.location.href, 'replace', { scroll: false });
    },
    back: () => window.history.back(),
    forward: () => window.history.forward(),
    prefetch: href => {
      const url = new URL(href, window.location.href);
      url.hash = '';
      const currentUrl = new URL(window.location.href);
      currentUrl.hash = '';
      if (url.origin !== currentUrl.origin || url.href === currentUrl.href || prefetching.has(url.href) ||
          (prefetched.get(url.href)?.expires ?? 0) > Date.now()) return;
      prefetching.add(url.href);
      void requestPage(url).then(page => {
        if (page.status >= 400) return;
        if (prefetched.size >= 20) prefetched.delete(prefetched.keys().next().value!);
        prefetched.set(url.href, { page, expires: Date.now() + 30_000 });
      }).catch(() => {}).finally(() => prefetching.delete(url.href));
    },
  };
  installRouter(router);
  publishNavigation(current.params);
  hydrate(document);

  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = getLink(event.target);
    if (!anchor) return;
    const url = new URL(anchor.href, window.location.href);
    if (url.origin !== window.location.origin) return;
    if (url.pathname === window.location.pathname && url.search === window.location.search && url.hash) return;
    event.preventDefault();
    void navigate(url.href, anchor.hasAttribute('data-rack-replace') ? 'replace' : 'push', {
      scroll: !anchor.hasAttribute('data-rack-no-scroll'),
    });
  });
  const prefetchLink = (event: Event) => {
    const anchor = getLink(event.target);
    if (anchor && !anchor.hasAttribute('data-rack-no-prefetch')) router.prefetch(anchor.href);
  };
  document.addEventListener('pointerover', prefetchLink);
  document.addEventListener('focusin', prefetchLink);
  window.addEventListener('popstate', () => { void navigate(window.location.href, 'pop'); });
}
