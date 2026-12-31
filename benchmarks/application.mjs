import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'

const example = 'examples/app-router'
const cli = 'framework/bin.mjs'
execFileSync(process.execPath, [cli, 'build', example], { stdio: 'inherit' })
const server = spawn(process.execPath, [cli, 'start', example, '--port', '0'], {
  stdio: ['ignore', 'pipe', 'inherit'],
})
const lines = createInterface({ input: server.stdout })
try {
  let origin
  for await (const line of lines) {
    if (line.startsWith('Rack start ')) {
      origin = line.split(' ').at(-1)
      break
    }
  }
  if (!origin) throw Error('Production server did not start')
  if (!process.argv.includes('--measure')) {
    execFileSync(process.execPath, [example + '/smoke.mjs', origin], {
      stdio: 'inherit',
      timeout: 90000,
    })
  } else {
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage()
      const responseMs = [],
        interactiveMs = [],
        navigationMs = []
      await page.addInitScript(() => {
        const observer = new MutationObserver(() => {
          // Rack inserts range boundaries when it claims server-rendered markup.
          if (!document.querySelector('main rack-island button')) return
          if (document.querySelector('main rack-island').firstChild?.nodeType !== 8) return
          window.hydratedAt = performance.now()
          observer.disconnect()
        })
        observer.observe(document, { childList: true, subtree: true })
      })
      for (let i = -2; i < 12; i++) {
        await page.goto(origin)
        await page.waitForFunction(() => window.hydratedAt !== undefined)
        const sample = await page.evaluate(async () => {
          const navigation = performance.getEntriesByType('navigation')[0]
          const button = document.querySelector('main button')
          button.click()
          await Promise.resolve()
          if (button.textContent !== 'Page count 11') throw Error('Hydration failed')
          const start = performance.now()
          const elapsed = await new Promise((resolve) => {
            const change = new MutationObserver(() => {
              if (document.querySelector('h1')?.textContent !== 'About') return
              change.disconnect()
              resolve(performance.now() - start)
            })
            change.observe(document.body, { childList: true, subtree: true })
            document.querySelector('a[href="/about"]').click()
          })
          return [navigation.responseStart, window.hydratedAt, elapsed]
        })
        if (i >= 0) {
          responseMs.push(sample[0])
          interactiveMs.push(sample[1])
          navigationMs.push(sample[2])
        }
      }
      const start = performance.now()
      await Promise.all(
        Array.from({ length: 4 }, async () => {
          for (let n = 0; n < 25; n++) {
            const response = await fetch(origin)
            assert.equal(response.status, 200)
            assert.match(await response.text(), /Page count/)
          }
        }),
      )
      const summary = (sampleMs) => {
        const sorted = sampleMs.toSorted((a, b) => a - b)
        return { medianMs: (sorted[5] + sorted[6]) / 2, p95Ms: sorted[11], sampleMs }
      }
      const result = {
        browser: browser.version(),
        ssrRequestsPerSecond: 100000 / (performance.now() - start),
        ttfb: summary(responseMs),
        hydrated: summary(interactiveMs),
        navigation: summary(navigationMs),
      }
      console.log(result)
      await writeFile('benchmarks/application.json', JSON.stringify(result, null, 2) + '\n')
    } finally {
      await browser.close()
    }
  }
} finally {
  lines.close()
  if (server.exitCode === null) {
    const closed = once(server, 'close')
    server.kill()
    await closed
  }
}
