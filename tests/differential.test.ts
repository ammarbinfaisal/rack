import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { createRoot as reactRoot } from 'react-dom/client'
import { flushSync as reactFlush } from 'react-dom'
import * as Rack from 'rack'
import { createRoot as rackRoot } from 'rack/dom/client'
import { flushSync as rackFlush } from 'rack/dom'
import { view } from 'rack/internal'

const { window } = new JSDOM('<div id="react"></div><div id="rack"></div>')
Object.assign(globalThis, { window, document: window.document, Element: window.Element })

test('React and Rack agree on batched state, captured events and keyed identity', () => {
  function run(lib: any, create: any, flush: any) {
    const container = document.getElementById(lib === React ? 'react' : 'rack')!
    const root = create(container)
    const h = lib.createElement
    let captured: () => void
    function Item({ id }: { id: string }) {
      const [count, set] = lib.useState(0)
      const handler = () => {
        set(count + 1)
        set(count + 1)
        set((v: number) => v + 1)
      }
      if (id === 'B' && !captured) captured = handler
      return h('button', { onClick: handler }, id, ' ', count)
    }
    const render = (ids: string) =>
      flush(() =>
        root.render(
          h(
            'section',
            null,
            ids.split('').map((id) => h(Item, { key: id, id })),
          ),
        ),
      )
    const states: string[] = []
    render('ABC')
    const button = container.querySelectorAll('button')[1]
    for (const step of [
      () => button.click(),
      () => button.click(),
      () => captured(),
      () => render('CBAD'),
      () => render('DBA'),
      () => render('AC'),
      () => render('ABC'),
    ]) {
      flush(step)
      states.push(container.textContent + ' ' + container.contains(button))
    }
    root.unmount()
    return states
  }
  const react = run(React, reactRoot, reactFlush)
  assert.deepEqual(run(Rack, rackRoot, rackFlush), react)
})

test('randomized keyed inserts, deletions and permutations preserve surviving nodes', () => {
  const container = document.getElementById('rack')!
  const root = rackRoot(container)
  const data = Array.from({ length: 38 }, (_, id) => ({ id }))
  let seed = 197
  function random() {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  let nodes = new Map<number, Element>()
  for (let pass = 0; pass < 100; pass++) {
    const rows = data.filter(() => random() > 0.35)
    for (let i = rows.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[rows[i], rows[j]] = [rows[j], rows[i]]
    }
    root.render(
      view((d) =>
        d.each(
          rows,
          (r) => r.id,
          (w, r) => w.tag('span', { key: r.id }, (x) => x.value(r.id)),
        ),
      ),
    )
    const next = new Map<number, Element>()
    assert.equal(container.children.length, rows.length)
    rows.forEach(({ id }, i) => {
      const item = container.children[i]
      assert.equal(item.textContent, String(id))
      if (nodes.has(id)) assert.equal(item, nodes.get(id))
      next.set(id, item)
    })
    nodes = next
  }
  root.unmount()
})
