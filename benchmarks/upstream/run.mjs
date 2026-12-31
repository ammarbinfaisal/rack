// Build the upstream React Hooks app twice. Nothing in the test source or
// browser driver is rewritten, including React imports and memo comparators.
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  existsSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  copyFileSync,
  readdirSync,
  statSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { summarize } from './report.mjs'
import { build } from 'vite'
import rack from 'rack/vite'

const revision = 'b1b9f732a174c03f5bc9ecc8b1aeec89ff04b144'
const here = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(here, '../..')
const checkout = join(root, '.js-framework-benchmark')
const react = join(checkout, 'frameworks/keyed/react-hooks')
const target = join(checkout, 'frameworks/keyed/rack')
const driver = join(checkout, 'webdriver-ts')
const server = join(checkout, 'server')
const chromePath = (values) =>
  values.chrome ??
  (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : process.platform === 'linux'
      ? '/snap/bin/chromium'
      : undefined)
const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const { values } = parseArgs({
  options: {
    count: { type: 'string' },
    setup: { type: 'boolean' },
    check: { type: 'boolean' },
    chrome: { type: 'string', default: process.env.CHROME_BIN },
  },
})
const browser = chromePath(values)
if (browser && !existsSync(browser))
  throw Error('Set CHROME_BIN or --chrome to a Chrome executable')
const chrome =
  browser && process.platform !== 'win32'
    ? execFileSync(browser, ['--version'], { encoding: 'utf8' }).trim()
    : 'Chrome'
if (values.count && !/^[1-9]\d*$/.test(values.count))
  throw Error('--count must be a positive integer')
const env = {
  ...process.env,
  HOST: 'localhost',
  PORT: process.env.PORT || '8078',
  LANG: 'en_US.UTF-8',
}
function run(cwd, cmd, ...args) {
  execFileSync(cmd, args, { cwd, env, stdio: 'inherit' })
}
if (!existsSync(checkout)) {
  run(
    root,
    'git',
    'clone',
    '--no-checkout',
    '--filter=blob:none',
    '--depth=1',
    'https://github.com/krausest/js-framework-benchmark.git',
    checkout,
  )
  run(
    checkout,
    'git',
    'sparse-checkout',
    'set',
    'frameworks/keyed/react-hooks',
    'server',
    'webdriver-ts',
    'css',
  )
  run(checkout, 'git', 'fetch', '--depth=1', 'origin', revision)
  run(checkout, 'git', 'checkout', '--detach', revision)
}
const git = (...args) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8' }).trim()
if (git('rev-parse', 'HEAD') !== revision || git('status', '--porcelain', '--untracked-files=no')) {
  throw Error('Expected a clean js-framework-benchmark checkout at ' + revision)
}
for (const dir of [react, server, driver]) {
  if (values.setup || !existsSync(join(dir, 'node_modules/.package-lock.json'))) {
    run(dir, 'npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund')
  }
}
if (values.setup || !existsSync(join(driver, 'dist/benchmarkRunner.js')))
  run(driver, 'npm', 'run', 'compile')
run(react, 'npm', 'run', 'build-prod')
mkdirSync(target, { recursive: true })
copyFileSync(join(react, 'index.html'), join(target, 'index.html'))
const version = read(join(root, 'package.json')).version
const name = 'js-framework-benchmark-rack'
const json = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n')
json(join(target, 'package.json'), {
  name,
  version,
  'js-framework-benchmark': {
    frameworkVersion: version,
    frameworkHomeURL: 'https://github.com/ammarbinfaisal/rack',
    language: 'JavaScript',
  },
})
json(join(target, 'package-lock.json'), {
  name,
  version,
  lockfileVersion: 3,
  requires: true,
  packages: { '': { name, version } },
})
await build({
  root: target,
  configFile: false,
  plugins: [rack()],
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: join(target, 'dist'),
    lib: {
      entry: join(react, 'src/main.jsx'),
      name: 'RackBenchmark',
      formats: ['iife'],
      fileName: () => 'main.js',
    },
  },
})
const child = spawn(process.execPath, ['--import', 'tsx', 'index.ts'], {
  cwd: server,
  env,
  stdio: ['ignore', 'pipe', 'inherit'],
})
const flags = ['--headless', '--framework', 'keyed/rack', 'keyed/react-hooks']
if (values.chrome) flags.push('--chromeBinary', values.chrome)
try {
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk) => {
      process.stdout.write(chunk)
      if (chunk.toString().includes('Server running on port')) resolve()
    })
    child.once('exit', (code) => reject(Error('Server stopped: ' + code)))
    child.once('error', reject)
  })
  const listed = await (await fetch('http://localhost:' + env.PORT + '/ls')).json()
  const names = flags
    .slice(2, 4)
    .map((id) => listed.find((f) => f.type + '/' + f.directory === id)?.frameworkVersionString)
  if (!names.every(Boolean)) throw Error('Missing upstream frameworks: ' + JSON.stringify(listed))
  const validation = execFileSync(process.execPath, ['dist/isKeyed.js', ...flags], {
    cwd: driver,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  process.stdout.write(validation)
  for (const name of names)
    if (!validation.includes(name + ' is keyed') || validation.includes('ERROR'))
      throw Error('Upstream keyed validation failed for ' + name)
  if (!values.check) {
    const started = Date.now()
    run(
      driver,
      process.execPath,
      'dist/benchmarkRunner.js',
      ...flags,
      ...(values.count ? ['--count', values.count] : []),
    )
    const results = join(driver, 'results')
    const raw = readdirSync(results)
      .filter(
        (file) =>
          names.some((n) => file.startsWith(n + '_')) &&
          file.endsWith('.json') &&
          statSync(join(results, file)).mtimeMs >= started,
      )
      .sort()
      .map((file) => read(join(results, file)))
    const result = {
      revision,
      frameworks: names,
      count: values.count ?? 'upstream defaults',
      chrome,
      headless: true,
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      raw,
    }
    console.table(summarize(result))
    json(join(here, 'results.json'), result)
  }
} finally {
  if (child.exitCode === null) {
    const closed = once(child, 'close')
    child.kill()
    await closed
  }
}
