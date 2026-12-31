import { AsyncLocalStorage } from 'node:async_hooks';
import type { renderToString } from 'rack/dom/server';
import { jsx } from 'rack/jsx-runtime';
import { clientComponent, type ClientReference } from './islands.js';
import { isNavigationSignal } from './navigation.js';
import { getLayoutId, matchRoute, type Params, type Route, type Segment } from './routes.js';

type Module = { default: (props: any) => unknown };
type Loader = () => Promise<Module>;
export type ServerManifest = {
  manifest: { routes: Route[]; root: Segment };
  modules: Record<string, Loader>;
  renderToString: typeof renderToString;
};

export type Page = { html: string; layouts: string[]; params: Params; status: number };
export type Redirect = { location: string; status: 307 | 308 };
export type Destination = Page | Redirect;
export type NavigationChunk = { type: 'loading'; page: Page } | { type: 'done'; page: Destination };
export type PreparedPage = { loading?: Promise<Page | undefined>; done: Promise<Destination> };

type SearchParams = Record<string, string | string[]>;
type PageProps = { params: Params; searchParams: SearchParams };
type Layout = { id: string; component: Module['default'] };

const requestContext = new AsyncLocalStorage<{ pathname: string; search: string; params: Params }>();
Object.defineProperty(globalThis, Symbol.for('rack.navigation.context'), {
  configurable: true,
  value: () => requestContext.getStore(),
});

const reset = () => {};
const displayContents = { display: 'contents' };

function escapeAttribute(value: string) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function encodeProps(props: object) {
  return JSON.stringify(props, (_, value) => {
    if (value === reset) return { $rack: 'reset' };
    if (value instanceof Error) return { $rack: 'error', message: value.message, name: value.name };
    if (typeof value === 'bigint') return { $rack: 'bigint', value: String(value) };
    if (typeof value === 'function' || typeof value === 'symbol') {
      throw new Error('Client component props must be serializable.');
    }
    return value;
  });
}

async function renderBoundary(component: Function, props: object, render: () => Promise<string>) {
  const reference = (component as Function & { [clientComponent]: ClientReference })[clientComponent];
  const data = escapeAttribute(JSON.stringify([reference, JSON.parse(encodeProps(props))]));
  return `<rack-island style="display:contents" data-rack-island="${data}">${await render()}</rack-island>`;
}

function getSearchParams(search: URLSearchParams) {
  const params: SearchParams = Object.create(null);
  for (const [key, value] of search) {
    const previous = params[key];
    params[key] = previous === undefined ? value : Array.isArray(previous) ? [...previous, value] : [previous, value];
  }
  return params;
}

function documentHtml(content: string) {
  if (/<html(?:\s|>)/i.test(content)) return content;
  return `<html lang="en"><head><meta charset="utf-8"></head><body>${content}</body></html>`;
}

async function renderDocument(render: typeof renderToString, view: unknown, layouts: Layout[], props: PageProps, status: number): Promise<Page> {
  const layoutIds = layouts.map(layout => layout.id);
  if (!layouts.length) {
    layoutIds.push('root');
    view = jsx('div', { 'data-rack-outlet': 'root', style: displayContents, children: view });
  }
  for (const layout of layouts.slice().reverse()) {
    const children = jsx('div', { 'data-rack-outlet': layout.id, style: displayContents, children: view });
    view = jsx(layout.component, { ...props, children });
  }
  const html = documentHtml(await render(view, { renderClientBoundary: renderBoundary }));
  return { html, layouts: layoutIds, params: props.params, status };
}

function suspense(children: unknown) {
  return jsx('div', { 'data-rack-suspense': '', style: displayContents, children });
}

async function loadComponent(modules: ServerManifest['modules'], file: string) {
  const component = (await modules[file]()).default;
  if (typeof component !== 'function') throw new Error(`${file} must export a default component.`);
  return component;
}

export async function preparePage(app: ServerManifest, url: URL, onError: (error: unknown) => void): Promise<PreparedPage> {
  const matched = matchRoute(app.manifest.routes, url.pathname);
  const params = matched?.params ?? {};
  const props = { params, searchParams: getSearchParams(url.searchParams) };
  return requestContext.run({ pathname: url.pathname, search: url.search, params }, async () => {
    const segments = matched?.route.segments ?? [app.manifest.root];
    const { modules } = app;
    const allLayouts = await Promise.all(segments.map(async segment => {
      const file = segment.files.layout;
      return file ? { id: getLayoutId(segment, params), component: await loadComponent(modules, file) } : undefined;
    }));
    const layoutsThrough = (index: number) => allLayouts.slice(0, index + 1).filter((layout): layout is Layout => !!layout);
    const layouts = layoutsThrough(segments.length - 1);
    const findBoundary = (role: 'loading' | 'error' | 'not-found') => segments.findLastIndex(segment => !!segment.files[role]);
    const renderNotFound = async () => {
      const index = findBoundary('not-found');
      const file = segments[index]?.files['not-found'];
      const view = file ? jsx(await loadComponent(modules, file), props) : jsx('h1', { children: 'Page not found' });
      return renderDocument(app.renderToString, view, file ? layoutsThrough(index) : layouts, props, 404);
    };

    const loadingIndex = findBoundary('loading');
    const loadingFile = segments[loadingIndex]?.files.loading;
    const loading = loadingFile && matched ? (async () => {
      try {
        const component = await loadComponent(modules, loadingFile);
        return await renderDocument(app.renderToString, suspense(jsx(component, props)), layoutsThrough(loadingIndex), props, 200);
      } catch (error) {
        onError(error);
        return undefined;
      }
    })() : undefined;

    const done = (async () => {
      try {
        const file = segments.at(-1)?.files.page;
        if (!matched || !file) return await renderNotFound();
        const component = await loadComponent(modules, file);
        return await renderDocument(app.renderToString, jsx(component, props), layouts, props, 200);
      } catch (error) {
        if (isNavigationSignal(error)) {
          if (error.status === 404) return renderNotFound();
          if (error.location) return { status: error.status, location: error.location } as Redirect;
        }
        onError(error);
        const index = findBoundary('error');
        const file = segments[index]?.files.error;
        const view = file ? jsx(await loadComponent(modules, file), { error, reset }) : jsx('h1', { children: 'Internal server error' });
        return renderDocument(app.renderToString, view, file ? layoutsThrough(index) : layouts, props, 500);
      }
    })();
    return { loading, done };
  });
}
