import { flushSync, mount as mountComponent, unmount } from 'svelte'
import Counter from './SvelteCounter.svelte'
import RowTable from './SvelteRowTable.svelte'

export function mount(container, workload, initialRows) {
  const component = flushSync(() => workload === 'counter'
    ? mountComponent(Counter, { target: container })
    : mountComponent(RowTable, { target: container, props: { initialRows } }))
  return () => flushSync(() => unmount(component))
}

export function commit(callback) {
  flushSync(callback)
}
