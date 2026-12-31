export const examples = [
  {
    name: 'Counter',
    source: `import { useState } from 'rack'

export default function Counter() {
  const [count, setCount] = useState(0)

  return (
    <section className="demo">
      <span className="demo-label">Count</span>
      <strong className="demo-value">{count}</strong>
      <div className="demo-actions">
        <button onClick={() => setCount(count - 1)}>−</button>
        <button onClick={() => setCount(0)}>Reset</button>
        <button onClick={() => setCount(count + 1)}>+</button>
      </div>
    </section>
  )
}
`,
  },
  {
    name: 'Order total',
    source: `import { useState } from 'rack'

export default function OrderTotal() {
  const [price, setPrice] = useState(12)
  const [quantity, setQuantity] = useState(2)
  const total = price * quantity

  return (
    <section className="demo">
      <span className="demo-label">Order total</span>
      <strong className="demo-value">{total}</strong>
      <div className="demo-actions">
        <button onClick={() => setPrice(price + 1)}>Price: {price}</button>
        <button onClick={() => setQuantity(quantity + 1)}>Qty: {quantity}</button>
      </div>
    </section>
  )
}
`,
  },
  {
    name: 'Live text',
    source: `import { useState } from 'rack'

export default function LiveText() {
  const [name, setName] = useState('Rack')

  return (
    <section className="demo">
      <label className="demo-label" htmlFor="name">Your name</label>
      <input id="name" value={name}
        onInput={event => setName(event.currentTarget.value)}
      />
      <strong className="demo-value">Hello, {name}!</strong>
    </section>
  )
}
`,
  },
]
