import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'

function Branch({ depth, value }) {
  return depth ? <Branch depth={depth - 1} value={value} /> : <output>{value}</output>
}
function Nested() {
  const [n, set] = useState(0)
  return (
    <div>
      <button onClick={() => set(n + 1)}>Change</button>
      <Branch depth={50} value={n} />
    </div>
  )
}
function Controlled() {
  const [text, set] = useState('')
  return (
    <div>
      <input value={text} onChange={(e) => set(e.currentTarget.value)} />
      <output>{text}</output>
    </div>
  )
}

window.measure = (kind) => {
  const node = document.body.appendChild(document.createElement('main'))
  const root = createRoot(node)
  const deep = kind === 'deep'
  flushSync(() => root.render(deep ? <Nested /> : <Controlled />))
  const button = node.querySelector('button')
  const input = node.querySelector('input')
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  const t = performance.now()
  for (let i = 1; i <= 200; i++) {
    flushSync(() => {
      if (deep) button.click()
      else {
        setter.call(input, String(i))
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }
    })
  }
  const result = performance.now() - t
  if (node.querySelector('output').textContent !== '200') throw Error('Missed update in ' + kind)
  root.unmount()
  node.remove()
  return result
}
