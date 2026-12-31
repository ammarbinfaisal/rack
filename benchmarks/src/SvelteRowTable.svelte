<script>
  import { untrack } from 'svelte'
  import { patchRows, swapRows, ROW_COUNT } from './fixtures.js'

  let { initialRows } = $props()
  let rows = $state.raw(untrack(() => initialRows))
  let visible = $state(ROW_COUNT)
</script>

<div>
  <button data-action="patch" onclick={() => rows = patchRows(rows)}>Patch rows</button>
  <button data-action="swap" onclick={() => rows = swapRows(rows)}>Swap rows</button>
  <button data-action="toggle" onclick={() => visible = visible === ROW_COUNT ? ROW_COUNT / 2 : ROW_COUNT}>Toggle rows</button>
  <table>
    <tbody>
      {#each rows.slice(0, visible) as row (row.id)}
        <tr data-id={row.id}>
          <td>{row.id}</td>
          <td>{row.label}</td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>
