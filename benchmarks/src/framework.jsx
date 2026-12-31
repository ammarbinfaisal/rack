import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { patchRows, swapRows, ROW_COUNT } from './fixtures.js'

function Counter() {
  const [count, setCount] = useState(0)
  return <button data-action="increment" onClick={() => setCount(count + 1)}>{count}</button>
}

function RowTable({ initialRows }) {
  const [rows, setRows] = useState(initialRows)
  const [visible, setVisible] = useState(ROW_COUNT)

  return (
    <div>
      <button data-action="patch" onClick={() => setRows(patchRows(rows))}>Patch rows</button>
      <button data-action="swap" onClick={() => setRows(swapRows(rows))}>Swap rows</button>
      <button data-action="toggle" onClick={() => setVisible(visible === ROW_COUNT ? ROW_COUNT / 2 : ROW_COUNT)}>Toggle rows</button>
      <table>
        <tbody>
          {rows.slice(0, visible).map(row => (
            <tr key={row.id} data-id={row.id}>
              <td>{row.id}</td>
              <td>{row.label}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function mount(container, workload, initialRows) {
  const root = createRoot(container)
  flushSync(() => root.render(workload === 'counter' ? <Counter /> : <RowTable initialRows={initialRows} />))
  return () => root.unmount()
}

export function commit(callback) {
  flushSync(callback)
}
