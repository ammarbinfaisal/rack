import { Buffer } from 'node:buffer'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import { build, type Plugin as BuildPlugin } from 'esbuild'
import { defineConfig, type Plugin } from 'vite'
import rack, { lower } from 'rack/vite'
import { compile } from 'rack/compiler'

const directory = fileURLToPath(new URL('.', import.meta.url))
const imports = new Map([
  ['react', 'rack'],
  ['react/jsx-runtime', 'rack/jsx-runtime'],
  ['react/jsx-dev-runtime', 'rack/jsx-dev-runtime'],
  ['react-dom', 'rack/dom'],
  ['react-dom/client', 'rack/dom/client'],
  ['rack', 'rack'],
  ['rack/dom', 'rack/dom'],
  ['rack/dom/client', 'rack/dom/client'],
  ['rack/internal', 'rack/internal'],
  ['rack/jsx-runtime', 'rack/jsx-runtime'],
  ['rack/jsx-dev-runtime', 'rack/jsx-dev-runtime'],
])

const entry = `
  import { createElement } from 'rack'
  import { createRoot } from 'rack/dom/client'
  import * as lesson from 'playground-source'
  const Component = lesson.default || lesson.App
  if (!Component) throw new Error('Export a default component or a named App component.')
  createRoot(document.getElementById('demo-root')).render(createElement(Component))
`

function sandboxModule(code: string): BuildPlugin {
  return {
    name: 'playground-module',
    setup(builder) {
      builder.onResolve({ filter: /^playground-source$/ }, () => ({
        path: 'source.js',
        namespace: 'playground',
      }))
      builder.onLoad({ filter: /.*/, namespace: 'playground' }, () => ({
        contents: code,
        loader: 'js',
        resolveDir: directory,
      }))
      builder.onResolve({ filter: /.*/, namespace: 'playground' }, async (args) => {
        const target = imports.get(args.path)
        if (!target) return { errors: [{ text: `Unsupported import: ${args.path}` }] }
        return builder.resolve(target, { kind: args.kind, resolveDir: directory })
      })
    },
  }
}

async function readSource(request: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const input of request) {
    const chunk = Buffer.from(input)
    size += chunk.length
    if (size > 96_000) throw new Error('Source must be under 96 KB.')
    chunks.push(chunk)
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { source?: unknown }
  if (typeof body.source !== 'string') throw new Error('Expected a JSX source string.')
  return body.source
}

async function compileRequest(request: IncomingMessage, response: ServerResponse, next: () => void) {
  if (request.method !== 'POST' || request.url?.split('?')[0] !== '/api/compile') {
    next()
    return
  }
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  try {
    const source = await readSource(request)
    const result = compile(source, 'Playground.tsx')
    const lowered = await lower(result.code, 'Playground.tsx', result.map)
    const bundled = await build({
      stdin: { contents: entry, resolveDir: directory, sourcefile: 'preview-entry.js' },
      plugins: [sandboxModule(lowered.code)],
      bundle: true,
      write: false,
      platform: 'browser',
      format: 'iife',
      target: 'es2022',
      logLevel: 'silent',
      define: { 'process.env.NODE_ENV': '"production"' },
    })
    response.end(JSON.stringify({
      generated: lowered.code,
      bindings: result.bindings,
      browserCode: bundled.outputFiles[0].text,
    }))
  } catch (failure) {
    response.statusCode = 400
    response.end(JSON.stringify({ error: failure instanceof Error ? failure.message : String(failure) }))
  }
}

function playgroundCompiler(): Plugin {
  return {
    name: 'playground-compiler',
    configureServer(server) {
      server.middlewares.use(compileRequest)
    },
    configurePreviewServer(server) {
      server.middlewares.use(compileRequest)
    },
  }
}

export default defineConfig({
  root: directory,
  plugins: [rack(), playgroundCompiler()],
  server: { port: 4173 },
  preview: { port: 4173 },
})
