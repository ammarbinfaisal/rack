import { createSignal, For } from 'solid-js'
import { createStore, reconcile, unwrap } from 'solid-js/store'
import { render } from 'solid-js/web'
import { patchRows, swapRows, ROW_COUNT } from './fixtures.js'

function Counter() {
  const [count, setCount] = createSignal(0)
  return <button data-action="increment" onClick={() => setCount(count() + 1)}>{count()}</button>
}

function RowTable({ initialRows }) {
  const [rows, setRows] = createStore(initialRows)
  const [visible, setVisible] = createSignal(ROW_COUNT)
  const replaceRows = update => setRows(reconcile(update(unwrap(rows)), { key: 'id' }))

  return (
    <div>
      <button data-action="patch" onClick={() => replaceRows(patchRows)}>Patch rows</button>
      <button data-action="swap" onClick={() => replaceRows(swapRows)}>Swap rows</button>
      <button data-action="toggle" onClick={() => setVisible(visible() === ROW_COUNT ? ROW_COUNT / 2 : ROW_COUNT)}>Toggle rows</button>
      <table>
        <tbody>
          <For each={rows.slice(0, visible())}>
            {row => (
              <tr data-id={row.id}>
                <td>{row.id}</td>
                <td>{row.label}</td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  )
}

export function mount(container, workload, initialRows) {
  return render(() => workload === 'counter' ? <Counter /> : <RowTable initialRows={initialRows} />, container)
}

export function commit(callback) {
  callback()
}
