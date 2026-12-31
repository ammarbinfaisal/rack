import { readFile } from 'node:fs/promises';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import type { Plugin } from 'vite';
import { discoverRoutes, projectPath, sourceFiles } from './routes.js';

export const serverModule = 'virtual:rack/server';
export const browserModule = 'virtual:rack/client';
export const browserDevPath = '/@id/__x00__virtual:rack/client';
export const frameworkRoot = fileURLToPath(new URL('../', import.meta.url));
const browserEntry = fileURLToPath(new URL('./browser.ts', import.meta.url));
const islandsEntry = fileURLToPath(new URL('./islands.ts', import.meta.url));

const quote = (value: string) => JSON.stringify(value);

function clientSource(file: string, code: string) {
  if (!code.includes('use client')) return;
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  for (const statement of source.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) return;
    if (statement.expression.text === 'use client') return { source, directive: statement };
  }
}

function transformClientSource(file: string, code: string, root: string, ssr?: boolean) {
  const parsed = clientSource(file, code);
  if (!parsed) return;
  const { source, directive } = parsed;
  const offset = directive.getStart(source);
  code = code.slice(0, offset) + code.slice(offset, directive.end).replace(/[^\r\n]/g, ' ') + code.slice(directive.end);
  if (!ssr) return code;
  const marks: Array<{ local: string; exported: string }> = [];
  const replacements: Array<{ from: number; to: number; text: string }> = [];
  const defaultName = '__rack_default_client_export';
  const markVariable = (name: ts.BindingName): void => {
    if (ts.isIdentifier(name)) marks.push({ local: name.text, exported: name.text });
    else for (const element of name.elements) {
      if (ts.isBindingElement(element)) markVariable(element.name);
    }
  };

  for (const statement of source.statements) {
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      if (ts.isIdentifier(statement.expression)) {
        marks.push({ local: statement.expression.text, exported: 'default' });
      } else {
        replacements.push({
          from: statement.getStart(source),
          to: statement.end,
          text: `const ${defaultName} = ${statement.expression.getText(source)}; export default ${defaultName};`,
        });
        marks.push({ local: defaultName, exported: 'default' });
      }
      continue;
    }
    if (ts.isExportDeclaration(statement) && !statement.moduleSpecifier && !statement.isTypeOnly &&
        statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const element of statement.exportClause.elements) {
        if (!element.isTypeOnly) marks.push({ local: (element.propertyName ?? element.name).text, exported: element.name.text });
      }
      continue;
    }
    const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
    const exported = modifiers?.find(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) continue;
    const defaultExport = modifiers?.find(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword);
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) markVariable(declaration.name);
    } else if (ts.isFunctionDeclaration(statement) && statement.body) {
      if (statement.name) {
        marks.push({ local: statement.name.text, exported: defaultExport ? 'default' : statement.name.text });
      } else if (defaultExport) {
        replacements.push({
          from: exported.getStart(source),
          to: statement.end,
          text: `const ${defaultName} = ${code.slice(defaultExport.end, statement.end)}; export default ${defaultName};`,
        });
        marks.push({ local: defaultName, exported: 'default' });
      }
    }
  }

  for (const replacement of replacements.reverse()) {
    code = code.slice(0, replacement.from) + replacement.text + code.slice(replacement.to);
  }
  const id = projectPath(root, file);
  const calls = marks.map(({ local, exported }) =>
    `__rack_mark_client(${local}, ${JSON.stringify({ file: id, name: exported })});`);
  return `${code}\nimport {markClientComponent as __rack_mark_client} from ${quote(islandsEntry)};\n${calls.join('\n')}`;
}

export function routerPlugin(root: string): Plugin {
  return {
    name: 'rack:app-router',
    enforce: 'pre',
    resolveId(id) {
      if (id === serverModule || id === browserModule) return `\0${id}`;
    },
    async load(id) {
      if (id !== `\0${serverModule}` && id !== `\0${browserModule}`) return;
      const files = await sourceFiles(root);
      if (id === `\0${serverModule}`) {
        const manifest = discoverRoutes(root, files);
        const routes = new Set([...manifest.routes.flatMap(route => route.segments), manifest.root]
          .flatMap(segment => Object.values(segment.files)));
        const imports = [...routes].map(file => `${quote(file)}: () => import(${quote(file)})`);
        return `export { renderToString } from 'rack/dom/server';\nexport const manifest = ${JSON.stringify(manifest)};\nexport const modules = {${imports.join(',')}};`;
      }

      const styles = files.filter(file => file.endsWith('.css') && projectPath(root, file).startsWith('app/'));
      const sources = files.filter(file => !file.endsWith('.css'));
      const boundaries = await Promise.all(sources.map(async file =>
        clientSource(file, await readFile(file, 'utf8')) ? file : undefined));
      const imports = boundaries.filter((file): file is string => !!file).map(file =>
        `${quote(projectPath(root, file))}: () => import(${quote(file)})`);
      return `${styles.map(file => `import ${quote(file)};`).join('\n')}
import { start } from ${quote(browserEntry)};
start({${imports.join(',')}});`;
    },
    transform(code, id, options) {
      if (id.startsWith('\0') || id.includes('?')) return;
      const path = relative(root, id);
      if (path.startsWith('..') || path.split(/[\\/]/).includes('node_modules')) return;
      const transformed = transformClientSource(id, code, root, options?.ssr);
      if (transformed) return { code: transformed, map: null };
    },
    configureServer(server) {
      const update = (file: string) => {
        if (relative(root, file).startsWith('..')) return;
        for (const id of [serverModule, browserModule]) {
          const module = server.moduleGraph.getModuleById(`\0${id}`);
          if (module) server.moduleGraph.invalidateModule(module);
        }
      };
      server.watcher.on('add', update);
      server.watcher.on('unlink', update);
      server.watcher.on('change', update);
    },
  };
}
