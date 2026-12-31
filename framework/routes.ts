import { readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

const sourceExtension = /\.[cm]?[jt]sx?$/;
const routeFile = /^(page|layout|loading|error|not-found)\.[jt]sx?$/;
const ignoredDirectories = new Set(['node_modules', 'public', 'dist', 'coverage']);

type RouteRole = 'page' | 'layout' | 'loading' | 'error' | 'not-found';
type RouteFiles = Partial<Record<RouteRole, string>>;

export type Params = Record<string, string | string[]>;
export type Segment = { path: string[]; files: RouteFiles };
export type Route = { pattern: string[]; segments: Segment[] };
export type Match = { route: Route; params: Params };

export async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const lists = await Promise.all(entries.map(async entry => {
    const file = join(directory, entry.name);
    if (entry.isDirectory() && !entry.name.startsWith('.') && !ignoredDirectories.has(entry.name)) {
      return sourceFiles(file);
    }
    if (entry.isFile() && (sourceExtension.test(entry.name) || entry.name.endsWith('.css')) && !entry.name.endsWith('.d.ts')) {
      return [file];
    }
    return [];
  }));
  return lists.flat().sort();
}

export function projectPath(root: string, file: string) {
  return relative(root, file).split(sep).join('/');
}

export function discoverRoutes(root: string, files: string[]) {
  const segments = new Map<string, Segment>();
  for (const file of files) {
    const [directory, ...parts] = projectPath(root, file).split('/');
    const role = parts.pop()?.match(routeFile)?.[1] as RouteRole | undefined;
    if (directory !== 'app' || !role || parts.some(part => part.startsWith('_'))) continue;
    const key = parts.join('/');
    let segment = segments.get(key);
    if (!segment) {
      segment = { path: parts, files: {} };
      segments.set(key, segment);
    }
    if (segment.files[role]) throw new Error(`Multiple ${role} files in app/${key}`);
    segment.files[role] = file;
  }

  const routes = [...segments.values()].filter(segment => segment.files.page).map(segment => ({
    pattern: segment.path.filter(part => !/^\(.+\)$/.test(part)),
    segments: Array.from({ length: segment.path.length + 1 }, (_, depth) =>
      segments.get(segment.path.slice(0, depth).join('/'))).filter((item): item is Segment => !!item),
  }));
  const specificity = (part: string | undefined) => {
    if (!part) return 5;
    if (part.startsWith('[[...')) return 1;
    if (part.startsWith('[...')) return 2;
    if (part.startsWith('[')) return 3;
    return 4;
  };
  routes.sort((left, right) => {
    const length = Math.max(left.pattern.length, right.pattern.length);
    for (let i = 0; i < length; i++) {
      const difference = specificity(right.pattern[i]) - specificity(left.pattern[i]);
      if (difference) return difference;
    }
    return 0;
  });
  return { routes, root: segments.get('') ?? { path: [], files: {} } };
}

export function matchRoute(routes: Route[], pathname: string): Match | undefined {
  const parts = pathname.split('/').filter(Boolean).map(part => decodeURIComponent(part));
  for (const route of routes) {
    const params: Params = Object.create(null);
    let index = 0;
    let matches = true;
    for (const segment of route.pattern) {
      const catchAll = segment.match(/^(\[)?\[\.\.\.([^\]]+)\]\]?$/);
      const dynamic = segment.match(/^\[([^\]]+)\]$/);
      if (catchAll) {
        if (index === parts.length && !catchAll[1]) matches = false;
        if (index < parts.length) params[catchAll[2]] = parts.slice(index);
        index = parts.length;
      } else if (parts[index] === undefined) {
        matches = false;
      } else if (dynamic) {
        params[dynamic[1]] = parts[index++];
      } else if (segment !== parts[index++]) {
        matches = false;
      }
      if (!matches) break;
    }
    if (matches && index === parts.length) return { route, params };
  }
}

export function getLayoutId(segment: Segment, params: Params) {
  const values = segment.path.map(part => {
    const name = part.match(/^\[?(?:\[)(?:\.\.\.)?([^\]]+)\]\]?$/)?.[1];
    return name ? [part, params[name]] : part;
  });
  return JSON.stringify(values);
}
