import { build } from 'vite'
import { chromium } from 'playwright'
import { writeFile } from 'node:fs/promises'
import rack from 'rack/vite'
const browser = await chromium.launch()
const results = { browser: browser.version(), operations: 200, targets: {} }
try {
  for (const name of ['Rack', 'React']) {
    const bundles = await build({
      configFile: false,
      plugins: name === 'Rack' ? [rack()] : [],
      define: { 'process.env.NODE_ENV': '"production"' },
      oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
      build: {
        write: false,
        lib: { entry: 'benchmarks/interaction.jsx', name: 'Fixture', formats: ['iife'] },
      },
    })
    const page = await browser.newPage()
    await page.setContent('<!doctype html><body></body>')
    await page.addScriptTag({
      content: [bundles].flat()[0].output.find((x) => x.type === 'chunk').code,
    })
    results.targets[name] = await page.evaluate(() => {
      const measure = (kind) => {
        for (let i = 0; i < 4; i++) window.measure(kind)
        const sampleMs = Array.from({ length: 12 }, () => window.measure(kind))
        const sorted = sampleMs.toSorted((a, b) => a - b)
        return { medianMs: (sorted[5] + sorted[6]) / 2, p95Ms: sorted[11], sampleMs }
      }
      return { deep: measure('deep'), input: measure('input') }
    })
    await page.close()
  }
  await writeFile('benchmarks/interaction.json', JSON.stringify(results, null, 2) + '\n')
  console.dir(results, { depth: 3 })
} finally {
  await browser.close()
}
