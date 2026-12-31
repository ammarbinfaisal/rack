import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { build } from 'vite'
import rack from 'rack/vite'
import { compile } from 'rack/compiler'
import { readFileSync } from 'node:fs'
test('production compiler and third-party React imports in a real browser', async (t) => {
  const file = 'tests/fixture.tsx'
  const result = compile(readFileSync(file, 'utf8'), file)
  assert.deepEqual(
    result.bindings
      .filter((x) => x.component === 'Counter')
      .map((x) => x.kind)
      .sort(),
    ['event', 'text'],
  )
  const bundles = await build({
    configFile: false,
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [rack()],
    logLevel: 'error',
    build: {
      write: false,
      minify: false,
      lib: { entry: file, name: 'Fixture', formats: ['iife'] },
    },
  })
  const output = (Array.isArray(bundles) ? bundles[0] : bundles) as any
  const chunk = output.output.find((x: any) => x.type === 'chunk')
  assert.ok(!Object.keys(chunk.modules).some((id) => /node_modules\/(react|react-dom)\//.test(id)))
  const browser = await chromium.launch({ channel: process.env.RACK_CHROME })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(8000)
  const errors: string[] = []
  page.on('pageerror', (e) => {
    console.error(e.stack)
    errors.push(e.message)
  })
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: chunk.code })
  const click = (id: string) => page.locator('#' + id).click()
  const expectText = async (id: string, expected: string) =>
    page
      .locator('#' + id)
      .filter({ hasText: expected })
      .waitFor()
  await click('counter')
  await click('counter')
  await expectText('counter', 'Count: 2')
  await click('store')
  await expectText('store', 'Store 1')
  await expectText('query', 'Query 1')
  await click('query')
  await expectText('query', 'Query 2')
  assert.equal(await page.locator('#child').getAttribute('class'), 'slot')
  await click('trigger')
  await page.getByRole('dialog').waitFor()
  await page.waitForFunction(() => document.activeElement?.id === 'close')
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.id === 'trigger')
  await click('trigger')
  await page.getByRole('dialog').waitFor()
  await click('close')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  assert.deepEqual(errors, [])
})
