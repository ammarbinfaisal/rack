import assert from 'node:assert/strict'
import test from 'node:test'
import { transform } from 'esbuild'
import { compile } from './index.ts'

test('state bindings preserve dependency order, derived expressions, and event closure scope', async () => {
  const source = `
import React, { useState as state } from 'react'
export const Counter = ({ label }: { label: string }) => {
  const [price, setPrice] = state<number>(12)
  const [quantity, setQuantity] = React.useState(2)
  const total = price * quantity
  const update = () => setQuantity(quantity + 1)
  return (
    <section>
      <strong title={'Total: ' + total}>🧾 {label}: {total}</strong>
      <button onClick={update} disabled={quantity >= 10}>Add</button>
      <button onClick={price => { void price; setPrice(p => p + 1) }}>Change price</button>
    </section>
  )
}
`
  const { code, map, bindings } = compile(source, 'Counter.tsx')
  const bytes = Buffer.from(source)
  assert.deepEqual(bindings.map(binding => [
    binding.component,
    binding.kind,
    binding.dependencies,
    bytes.subarray(binding.start, binding.end).toString(),
  ]), [
    ['Counter', 'attribute', [0, 1], "'Total: ' + total"],
    ['Counter', 'text', [0, 1], 'total'],
    ['Counter', 'event', [1], 'update'],
    ['Counter', 'attribute', [1], 'quantity >= 10'],
  ])
  assert.match(code, /__rack_optimized\(\);\n  return/)
  assert.match(code, /\(price, quantity\) => \{ const total = \(price \* quantity\); return \(total\)/)
  assert.match(code, /\(price, quantity\) => \{ const update = \(\(\) => setQuantity\(quantity \+ 1\)\)/)
  assert.deepEqual(map?.sources, ['Counter.tsx'])
  assert.deepEqual(map?.sourcesContent, [source])
  assert.ok(map?.mappings)
  await transform(code, { loader: 'tsx', jsx: 'automatic' })
})

test('compiler-generated imports preserve directives and avoid identifier collisions', () => {
  const source = `'use client'
import { useState } from 'rack'
export default function Counter() {
  const [count, __rack_bind] = useState(0)
  const __rack_optimized = count
  return <button onClick={() => __rack_bind(count + 1)}>{__rack_optimized}</button>
}
`
  const result = compile(source, 'Counter.tsx')
  assert.match(result.code, /^'use client'\nimport \{ bind as __rack_bind_, optimized as __rack_optimized_ \}/)
  assert.equal(result.bindings.length, 2)
})

test('components with unsupported render behavior fall back as a unit', () => {
  const cases = [
    'useEffect(() => { document.title = String(value) }); return <p>{value}</p>',
    'return <div>{value && <p>{value}</p>}</div>',
    'return <div><Custom value={value} /></div>',
    'return <button {...attributes} onClick={() => setValue(value + 1)}>{value}</button>',
    'return <button ref={() => console.log(value)}>{value}</button>',
    'return <button onClick={() => value++}>{value}</button>',
    'return <button onClick={() => eval("value")}>{value}</button>',
  ]
  for (const body of cases) {
    const source = `import { useState, useEffect } from 'react'; function Counter() { const [value, setValue] = useState(0); ${body} }`
    const result = compile(source, 'Counter.jsx')
    assert.equal(result.code, source)
    assert.deepEqual(result.bindings, [])
  }
})

test('a shadowed hook does not optimize and a syntax error identifies the file', () => {
  const source = `import { useState } from 'react'; function Counter(useState) { const [value, setValue] = useState(0); return <p>{value}</p> }`
  assert.equal(compile(source, 'Counter.jsx').code, source)
  assert.throws(() => compile('function Broken() { return <div>', 'Broken.tsx'), /Broken\.tsx/)
})
