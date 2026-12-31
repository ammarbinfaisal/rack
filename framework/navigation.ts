import { useEffect, useState } from 'rack';
import type { Params } from './routes.js';

export type NavigateOptions = { scroll?: boolean };
export type Router = {
  push(href: string, options?: NavigateOptions): void;
  replace(href: string, options?: NavigateOptions): void;
  refresh(): void;
  back(): void;
  forward(): void;
  prefetch(href: string): void;
};

let router: Router | undefined;
let params: Params = {};
const subscribers = new Set<() => void>();

const navigationContext = Symbol.for('rack.navigation.context');
type NavigationContext = { pathname: string; search: string; params: Params };

function requestLocation() {
  const globals = globalThis as typeof globalThis & {
    [navigationContext]?: () => NavigationContext | undefined;
  };
  return globals[navigationContext]?.();
}

export function installRouter(instance: Router) {
  router = instance;
}

export function publishNavigation(nextParams: Params) {
  params = nextParams;
  for (const subscriber of subscribers) subscriber();
}

const nativeRouter: Router = {
  push: href => window.location.assign(href),
  replace: href => window.location.replace(href),
  refresh: () => window.location.reload(),
  back: () => window.history.back(),
  forward: () => window.history.forward(),
  prefetch: () => {},
};

export function useRouter() {
  return router ?? nativeRouter;
}

function useLocationValue<T>(snapshot: () => T) {
  const [value, setValue] = useState(snapshot);
  useEffect(() => {
    const update = () => setValue(snapshot());
    subscribers.add(update);
    update();
    return () => { subscribers.delete(update); };
  }, []);
  return value;
}

export function usePathname() {
  return useLocationValue(() => typeof window === 'undefined' ? requestLocation()?.pathname ?? '' : window.location.pathname);
}

export function useSearchParams() {
  const search = useLocationValue(() => typeof window === 'undefined' ? requestLocation()?.search ?? '' : window.location.search);
  return new URLSearchParams(search);
}

export function useParams<T extends Params = Params>() {
  return useLocationValue(() => typeof window === 'undefined' ? requestLocation()?.params ?? params : params) as T;
}

const signal = Symbol.for('rack.navigation.signal');

export class NavigationSignal extends Error {
  readonly [signal] = true;

  constructor(readonly status: 404 | 307 | 308, readonly location?: string) {
    super(status === 404 ? 'Not found' : `Redirect to ${location}`);
  }
}

export function isNavigationSignal(value: unknown): value is NavigationSignal {
  return typeof value === 'object' && value !== null && signal in value;
}

export function notFound(): never {
  throw new NavigationSignal(404);
}

export function redirect(href: string): never {
  throw new NavigationSignal(307, href);
}

export function permanentRedirect(href: string): never {
  throw new NavigationSignal(308, href);
}
