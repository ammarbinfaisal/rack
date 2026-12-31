import { jsx } from 'rack/jsx-runtime';

type LinkHref = string | URL | {
  pathname?: string;
  query?: Record<string, string | number | boolean | Array<string | number | boolean> | undefined>;
  hash?: string;
};

type LinkProps = {
  href: LinkHref;
  children?: unknown;
  replace?: boolean;
  scroll?: boolean;
  prefetch?: boolean;
  [key: string]: unknown;
};

function formatHref(href: LinkHref) {
  if (typeof href === 'string') return href;
  if (href instanceof URL) return href.toString();
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(href.query ?? {})) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) query.append(key, String(item));
  }
  const search = query.size ? `?${query}` : '';
  const hash = href.hash ? `#${href.hash.replace(/^#/, '')}` : '';
  return `${href.pathname ?? ''}${search}${hash}`;
}

export function Link({ href, replace, scroll, prefetch, ...props }: LinkProps) {
  return jsx('a', {
    ...props,
    href: formatHref(href),
    'data-rack-link': '',
    'data-rack-replace': replace ? '' : undefined,
    'data-rack-no-scroll': scroll === false ? '' : undefined,
    'data-rack-no-prefetch': prefetch === false ? '' : undefined,
  });
}

export default Link;
