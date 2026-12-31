import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import {
  createElement as h,
  useState,
  useEffect,
  useLayoutEffect,
  useContext,
  createContext,
  useId,
} from 'rack'
import { createRoot, hydrateRoot } from 'rack/dom/client'
import { renderToString } from 'rack/dom/server'
import { bind, optimized } from 'rack/internal'

const { window } = new JSDOM('<main></main>')
const el = window.document.querySelector('main')!
Object.assign(globalThis, { document: window.document, Element: window.Element })
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

test('optimized updates touch just the impacted bindings and preserve snapshots', async () => {
  const reads = [0, 0, 0]
  let renders = 0,
    captured!: () => void
  function Price() {
    renders++
    const [, setA] = useState(2)
    useState(3)
    optimized()
    return h(
      'section',
      null,
      h(
        'button',
        { onClick: bind([0], (a) => () => setA(a + 1)) },
        bind([0], (a) => {
          reads[0]++
          return a
        }),
      ),
      h(
        'b',
        null,
        bind([1], (_, b) => {
          reads[1]++
          return b
        }),
      ),
      h(
        'strong',
        null,
        bind([0, 1], (a, b) => {
          reads[2]++
          captured = () => setA(a + 1)
          return a * b
        }),
      ),
    )
  }
  const root = createRoot(el)
  root.render(h(Price))
  const first = captured
  el.querySelector('button')!.click()
  await tick()
  assert.equal(el.textContent, '339')
  assert.deepEqual(reads, [2, 1, 2])
  first()
  await tick()
  assert.equal(el.textContent, '339')
  assert.equal(renders, 1)
  root.unmount()
})
test('keyed list moves preserve hook state and nodes, clean up once', async () => {
  const logs: string[] = []
  function Row({ id }: { id: number }) {
    const [n, set] = useState(0)
    useLayoutEffect(() => {
      logs.push('layout' + id)
    }, [])
    useEffect(() => {
      logs.push('mount' + id)
      return () => logs.push('remove' + id)
    }, [])
    return h(
      'button',
      {
        onClick: () => {
          set((x) => x + 1)
          set((x) => x + 1)
        },
      },
      id,
      ':',
      n,
    )
  }
  const root = createRoot(el)
  const render = (ids: number[]) => root.render(ids.map((id) => h(Row, { id, key: id })))
  render([1, 2, 3])
  await tick()
  const b = el.querySelector('button')!
  b.click()
  await tick()
  render([3, 2, 1])
  assert.equal(el.lastElementChild, b)
  assert.equal(b.textContent, '1:2')
  render([2, 1])
  root.unmount()
  assert.deepEqual(logs, [
    'layout1',
    'layout2',
    'layout3',
    'mount1',
    'mount2',
    'mount3',
    'remove3',
    'remove2',
    'remove1',
  ])
})
test('async SSR, context, escaping and hydration reuse', async () => {
  const ctx = createContext('default')
  function Box() {
    const [value, set] = useState('<unsafe>')
    return h(
      'button',
      { id: useId(), title: value, onClick: () => set('done') },
      useContext(ctx),
      value,
    )
  }
  const value = h(ctx.Provider, { value: 'test' }, h(Box))
  const html = await renderToString(value)
  assert.match(html, /test&lt;unsafe&gt;/)
  assert.equal(await renderToString(h(async () => h('i', null, 'abc'))), '<i>abc</i>')
  el.innerHTML = html
  const b = el.querySelector('button')!
  const root = hydrateRoot(el, value)
  assert.equal(el.querySelector('button'), b)
  b.click()
  await tick()
  assert.equal(b.textContent, 'testdone')
  root.unmount()
})
