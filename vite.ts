import { fileURLToPath } from 'node:url'
import remapping from '@jridgewell/remapping'
import { transform } from 'esbuild'
import { transformAsync, types as t } from '@babel/core'
import type { Plugin } from 'vite'
import { compile } from './compiler/index.ts'

const path = (file: string) => fileURLToPath(new URL('./' + file, import.meta.url))
const aliases: Record<string, string> = {
  rack: 'runtime/index.ts',
  'rack/dom/client': 'runtime/client.ts',
  'rack/dom/server': 'runtime/server.ts',
  'rack/dom': 'runtime/dom.ts',
  'rack/internal': 'runtime/core.ts',
  'rack/jsx-runtime': 'runtime/jsx.ts',
  'rack/jsx-dev-runtime': 'runtime/jsx.ts',
  'rack/navigation': 'framework/navigation.ts',
  'rack/link': 'framework/link.tsx',
}
for (const [from, to] of Object.entries({
  react: 'rack',
  'react-dom': 'rack/dom',
  'react-dom/client': 'rack/dom/client',
  'react-dom/server': 'rack/dom/server',
  'react/jsx-runtime': 'rack/jsx-runtime',
  'react/jsx-dev-runtime': 'rack/jsx-dev-runtime',
  'next/link': 'rack/link',
  'next/navigation': 'rack/navigation',
}))
  aliases[from] = aliases[to]!

// Collapse static host nesting into a program of DOM writes. Keep JSX passed
// as data (e.g. to Slot) inspectable by compatibility APIs.
export async function lower(source: string, filename: string, inputMap?: any) {
  const first = await transform(source, {
    sourcefile: filename,
    loader: 'tsx',
    jsx: 'transform',
    jsxFactory: '__rackJSX',
    jsxFragment: '__rackFragment',
    sourcemap: 'external',
    target: 'esnext',
    tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
  })
  const out = await transformAsync(first.code, {
    filename,
    configFile: false,
    babelrc: false,
    sourceMaps: true,
    inputSourceMap: inputMap
      ? JSON.parse(remapping([JSON.parse(first.map), inputMap], () => null).toString())
      : JSON.parse(first.map),
    plugins: [
      () => ({
        visitor: {
          Program(p: import('@babel/core').NodePath<t.Program>) {
            const writer = p.scope.generateUidIdentifier('dom')
            const call = (name: string, args: t.Expression[]) =>
              t.callExpression(t.memberExpression(writer, t.identifier(name)), args)
            const host = (v: t.Node): v is t.CallExpression =>
              t.isCallExpression(v) &&
              t.isIdentifier(v.callee, { name: '__rackJSX' }) &&
              t.isStringLiteral(v.arguments[0])
            // A keyed map whose row only reads its item can reuse an unchanged row
            // by identity. A captured prop, index or effect disables this optimization.
            function simple(node: t.Node, item?: string): boolean {
              if (
                t.isStringLiteral(node) ||
                t.isNumericLiteral(node) ||
                t.isNullLiteral(node) ||
                t.isBooleanLiteral(node)
              )
                return true
              if (
                item &&
                t.isMemberExpression(node) &&
                !node.computed &&
                t.isIdentifier(node.object, { name: item })
              )
                return true
              if (t.isObjectExpression(node))
                return node.properties.every(
                  (p) =>
                    t.isObjectProperty(p) &&
                    !p.computed &&
                    !t.isIdentifier(p.key, { name: 'ref' }) &&
                    simple(p.value, item),
                )
              return host(node) && node.arguments.every((n) => simple(n, item))
            }
            function emit(v: t.Expression): t.Expression {
              if (
                t.isCallExpression(v) &&
                t.isMemberExpression(v.callee) &&
                !v.callee.computed &&
                t.isIdentifier(v.callee.property, { name: 'map' }) &&
                t.isExpression(v.callee.object) &&
                v.arguments.length === 1
              ) {
                const fn = v.arguments[0]
                if (
                  t.isArrowFunctionExpression(fn) &&
                  !fn.async &&
                  fn.params.length === 1 &&
                  t.isIdentifier(fn.params[0]) &&
                  host(fn.body) &&
                  simple(fn.body, fn.params[0].name)
                ) {
                  const props = fn.body.arguments[1]
                  const key =
                    t.isObjectExpression(props) &&
                    props.properties.find(
                      (p) => t.isObjectProperty(p) && t.isIdentifier(p.key, { name: 'key' }),
                    )
                  if (key && t.isObjectProperty(key) && t.isMemberExpression(key.value)) {
                    return call('each', [
                      v.callee.object,
                      t.arrowFunctionExpression(fn.params, key.value),
                      t.arrowFunctionExpression([writer, ...fn.params], emit(fn.body)),
                    ])
                  }
                }
              }
              if (!host(v)) return call('value', [v])
              const [tag, props, ...children] = v.arguments as t.Expression[]
              const args = [tag, props]
              if (children.length)
                args.push(
                  t.arrowFunctionExpression(
                    [writer],
                    t.blockStatement(children.map((x) => t.expressionStatement(emit(x)))),
                  ),
                )
              return call('tag', args)
            }
            const view = p.scope.generateUidIdentifier('view')
            const constants: t.Statement[] = []
            let used = false
            p.traverse({
              CallExpression(c) {
                if (!host(c.node)) return
                const parent = c.parentPath
                if (!parent.isReturnStatement() && !parent.isArrowFunctionExpression()) return
                // Defer only pure JSX shapes. Expressions that require async/generator
                // control flow must still execute in their original function.
                let unsafe = false
                c.traverse({
                  AwaitExpression() {
                    unsafe = true
                  },
                  YieldExpression() {
                    unsafe = true
                  },
                  SpreadElement(s) {
                    if (s.parentPath.isCallExpression() && host(s.parentPath.node)) unsafe = true
                  },
                })
                if (unsafe) return
                used = true
                const program = t.callExpression(view, [
                  t.arrowFunctionExpression([writer], emit(c.node)),
                ])
                if (simple(c.node)) {
                  const id = p.scope.generateUidIdentifier('template')
                  program.arguments.push(t.booleanLiteral(true))
                  constants.push(
                    t.variableDeclaration('const', [t.variableDeclarator(id, program)]),
                  )
                  c.replaceWith(id)
                } else c.replaceWith(program)
                c.skip()
              },
            })
            if (constants.length) p.unshiftContainer('body', constants)
            if (used)
              p.unshiftContainer(
                'body',
                t.importDeclaration(
                  [t.importSpecifier(view, t.identifier('view'))],
                  t.stringLiteral('rack/internal'),
                ),
              )
            if (first.code.includes('__rackJSX'))
              p.unshiftContainer(
                'body',
                t.importDeclaration(
                  [
                    t.importSpecifier(t.identifier('__rackJSX'), t.identifier('createElement')),
                    t.importSpecifier(t.identifier('__rackFragment'), t.identifier('Fragment')),
                  ],
                  t.stringLiteral('rack'),
                ),
              )
          },
        },
      }),
    ],
  })
  return { code: out!.code!, map: out!.map }
}
export default function rack(options: { optimize?: boolean } = {}): Plugin {
  return {
    name: 'rack',
    enforce: 'pre',
    config() {
      return {
        resolve: {
          alias: Object.entries(aliases).map(([spec, file]) => ({
            find: new RegExp('^' + spec + '$'),
            replacement: path(file),
          })),
        },
        ssr: { noExternal: [/^@radix-ui\//, /^@tanstack\//, /^zustand/] },
        optimizeDeps: { exclude: Object.keys(aliases) },
      }
    },
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue
        for (const id of [...chunk.moduleIds, ...chunk.imports]) {
          if (
            /(?:^|\/node_modules\/)(?:react|react-dom|react-reconciler)(?:\/|$)/.test(
              id.replaceAll('\\', '/'),
            )
          ) {
            this.error('Rack cannot use a separate React renderer. Check the React import in ' + id)
          }
        }
      }
    },
    async transform(source, id) {
      const file = id.split('?')[0]
      if (!/\.[jt]sx$/.test(file) || file.includes('/node_modules/')) return
      const result =
        options.optimize === false ? { code: source, map: null } : compile(source, file)
      return lower(result.code, file, result.map)
    },
  }
}
