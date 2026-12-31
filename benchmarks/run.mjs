import { readFile, readdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { availableParallelism, arch, platform, tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import { transformAsync } from '@babel/core'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import reactCompiler from 'babel-plugin-react-compiler'
import { chromium } from 'playwright'
import { build } from 'vite'
import solid from 'vite-plugin-solid'
import rack from 'rack/vite'

const directory = dirname(fileURLToPath(import.meta.url))
const targets = [
  { id: 'rack', label: 'Rack', plugin: () => rack() },
  { id: 'rack-runtime', label: 'Rack without state optimization', plugin: () => rack({ optimize: false }) },
  { id: 'react', label: 'React' },
  { id: 'react-compiler', label: 'React Compiler', plugin: compileReact },
  { id: 'solid', label: 'Solid', adapter: 'solid.jsx', plugin: () => solid() },
  { id: 'svelte', label: 'Svelte', adapter: 'svelte.js', plugin: () => svelte() },
  { id: 'vanilla', label: 'Native DOM', adapter: 'vanilla.js' },
]
const workloads = ['mount', 'counter', 'patch', 'swap', 'toggle']

const { values } = parseArgs({
  options: {
    samples: { type: 'string', default: '12' },
    rows: { type: 'string', default: '1000' },
    warmups: { type: 'string', default: '4' },
    out: { type: 'string' },
    headed: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
})

function wholeNumber(value, name, minimum) {
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < minimum) {
    throw new Error(`${name} must be an integer of at least ${minimum}.`)
  }
  return number
}

const rows = wholeNumber(values.rows, '--rows', 6)
if (rows % 2) throw new Error('--rows must be even')

function adapter(target) {
  const file = target.adapter ?? 'framework.jsx'
  return {
    name: 'benchmark-adapter',
    resolveId(id) {
      if (id === 'benchmark:adapter') return join(directory, 'src', file)
    },
  }
}

function compileReact() {
  const componentFile = join(directory, 'src', 'framework.jsx')
  return {
    name: 'benchmark-react-compiler',
    enforce: 'pre',
    async transform(source, id) {
      if (id !== componentFile) return
      const result = await transformAsync(source, {
        filename: id,
        configFile: false,
        babelrc: false,
        parserOpts: { plugins: ['jsx'] },
        plugins: [[reactCompiler, { target: '19', panicThreshold: 'ALL_ERRORS' }]],
        sourceMaps: true,
      })
      if (!result?.code?.includes('react/compiler-runtime')) {
        throw new Error('React Compiler did not optimize the benchmark fixture')
      }
      return { code: result.code, map: result.map }
    },
  }
}

async function buildTarget(target, temp) {
  const plugins = [adapter(target)]
  if (target.plugin) plugins.push(target.plugin())
  await build({
    configFile: false,
    root: directory,
    define: { __ROW_COUNT__: String(rows) },
    base: './',
    mode: 'production',
    logLevel: 'error',
    plugins,
    oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
    build: {
      outDir: join(temp, target.id),
      emptyOutDir: true,
      reportCompressedSize: false,
    },
  })
}

async function bundleSizes(temp, id) {
  const root = join(temp, id)
  const files = (await readdir(root, { recursive: true })).filter(file => file.endsWith('.js'))
  const buffers = await Promise.all(files.map(file => readFile(join(root, file))))
  return {
    jsBytes: buffers.reduce((sum, file) => sum + file.length, 0),
    gzipBytes: buffers.reduce((sum, file) => sum + gzipSync(file).length, 0),
  }
}

async function startServer(temp) {
  const server = createServer(async (request, response) => {
    try {
      const relative = new URL(request.url, 'http://localhost').pathname.slice(1)
      const path = resolve(temp, relative)
      if (!path.startsWith(temp + sep)) throw new Error('Unknown file')
      const body = await readFile(path)
      const mime = extname(path) === '.js' ? 'text/javascript' : 'text/html'
      response.writeHead(200, { 'Content-Type': `${mime}; charset=utf-8`, 'Cache-Control': 'no-store' })
      response.end(body)
    } catch {
      response.writeHead(404).end()
    }
  })
  await new Promise((done, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', done)
  })
  return server
}

function quantile(sorted, percentile) {
  const index = (sorted.length - 1) * percentile
  const lower = Math.floor(index)
  const upper = Math.ceil(index)
  return sorted[lower] + ((sorted[upper] - sorted[lower]) * (index - lower))
}

async function measureHeap(session) {
  await session.send('HeapProfiler.collectGarbage')
  const { usedSize } = await session.send('Runtime.getHeapUsage')
  const { nodes } = await session.send('Memory.getDOMCounters')
  return { usedSize, nodes }
}

async function measureMemory(context, page) {
  const session = await context.newCDPSession(page)
  try {
    const empty = await measureHeap(session)
    await page.evaluate(() => { window.cleanupBenchmark = window.rackBenchmark.mountForMemory() })
    const mounted = await measureHeap(session)
    await page.evaluate(() => {
      window.cleanupBenchmark()
      delete window.cleanupBenchmark
    })
    const unmounted = await measureHeap(session)
    return {
      emptyHeapBytes: empty.usedSize,
      mountedHeapBytes: mounted.usedSize,
      unmountedHeapBytes: unmounted.usedSize,
      retainedHeapBytes: mounted.usedSize - empty.usedSize,
      mountedDOMNodes: mounted.nodes - empty.nodes,
    }
  } finally {
    await session.detach()
  }
}

async function measureTarget(browser, url, warmups, samples) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  try {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(url)
    try {
      await page.waitForFunction(() => Boolean(window.rackBenchmark), undefined, { timeout: 5000 })
    } catch (failure) {
      throw new Error(`Could not load ${url}${errors.length ? '\n' + errors.join('\n') : ''}`, { cause: failure })
    }

    const timings = {}
    for (const name of workloads) {
      const result = await page.evaluate(({ name, warmups, samples }) => {
        const { run } = window.rackBenchmark
        for (let index = 0; index < warmups; index++) run(name, false)
        const sampleMs = []
        for (let index = 0; index < samples; index++) sampleMs.push(run(name, false).elapsed)
        const { mutations, operations } = run(name, true)
        return { operations, sampleMs, mutations }
      }, { name, warmups, samples })
      const sorted = result.sampleMs.toSorted((left, right) => left - right)
      timings[name] = { ...result, medianMs: quantile(sorted, 0.5), p95Ms: quantile(sorted, 0.95) }
    }
    if (errors.length) throw new Error(`${url}\n${errors.join('\n')}`)
    return { timings, memory: await measureMemory(context, page) }
  } finally {
    await context.close()
  }
}

function printResults(results) {
  const kiloBytes = bytes => (bytes / 1024).toFixed(1)
  for (const name of workloads) {
    const operations = results.targets[0].timings[name].operations
    console.log(`\n${name} · ${operations} ${operations === 1 ? 'operation' : 'operations'} per sample`)
    console.table(Object.fromEntries(results.targets.map(({ name: target, timings }) => {
      const { medianMs, p95Ms, mutations } = timings[name]
      return [target, {
        'Median ms': medianMs.toFixed(2),
        'p95 ms': p95Ms.toFixed(2),
        Text: mutations.text,
        Attributes: mutations.attributes,
        'Child list': mutations.childList,
      }]
    })))
  }
  console.log('\nProduction bundles and heap after mounting ' + rows + ' rows')
  console.table(Object.fromEntries(results.targets.map(({ name, bundle, memory }) => [name, {
    'JS KiB': kiloBytes(bundle.jsBytes),
    'Gzip KiB': kiloBytes(bundle.gzipBytes),
    'Mounted heap KiB': kiloBytes(memory.mountedHeapBytes),
    'Heap delta KiB': kiloBytes(memory.retainedHeapBytes),
    'DOM node delta': memory.mountedDOMNodes,
  }])))
}

async function main() {
  if (values.help) {
    console.log('Usage: pnpm bench [--rows 1000] [--samples 12] [--warmups 4] [--out results.json] [--headed]')
    return
  }
  const samples = wholeNumber(values.samples, '--samples', 1)
  const warmups = wholeNumber(values.warmups, '--warmups', 0)
  const temp = await mkdtemp(join(tmpdir(), 'rack-bench-'))
  let server
  let browser
  try {
    for (const target of targets) await buildTarget(target, temp)
    server = await startServer(temp)
    browser = await chromium.launch({ headless: !values.headed })
    const port = server.address().port
    const results = {
      environment: {
        browser: 'Chromium ' + browser.version(),
        platform: platform(),
        arch: arch(),
        logicalCpus: availableParallelism(),
        node: process.version,
        headed: values.headed,
      },
      samples,
      rows,
      warmups,
      targets: [],
    }
    for (const target of targets) {
      console.log('Measuring ' + target.label)
      const measurement = await measureTarget(browser, `http://127.0.0.1:${port}/${target.id}/index.html`, warmups, samples)
      results.targets.push({
        name: target.label,
        bundle: await bundleSizes(temp, target.id),
        ...measurement,
      })
    }
    printResults(results)
    if (values.out) await writeFile(values.out, JSON.stringify(results, null, 2) + '\n')
  } finally {
    await browser?.close()
    if (server) await new Promise(done => server.close(done))
    await rm(temp, { recursive: true, force: true })
  }
}

await main()
