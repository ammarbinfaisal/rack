import { patchRows, swapRows, ROW_COUNT, SWAP_FIRST, SWAP_SECOND, PATCH_STEP } from './fixtures.js'

function button(action, label, callback) {
  const node = document.createElement('button')
  node.dataset.action = action
  node.textContent = label
  node.addEventListener('click', callback)
  return node
}

function makeRow(row) {
  const node = document.createElement('tr')
  node.dataset.id = row.id
  const id = document.createElement('td')
  const label = document.createElement('td')
  id.textContent = row.id
  label.textContent = row.label
  node.append(id, label)
  return node
}

function mountCounter(container) {
  let count = 0
  const counter = button('increment', '0', () => {
    counter.firstChild.data = String(++count)
  })
  container.append(counter)
}

function mountRows(container, initialRows) {
  let rows = initialRows
  let visible = ROW_COUNT
  const tbody = document.createElement('tbody')

  function appendRows(start, end) {
    const batch = document.createDocumentFragment()
    for (let index = start; index < end; index++) {
      batch.append(makeRow(rows[index]))
    }
    tbody.append(batch)
  }

  const wrapper = document.createElement('div')
  wrapper.append(button('patch', 'Patch rows', () => {
    rows = patchRows(rows)
    for (let index = 0; index < visible; index += PATCH_STEP) {
      tbody.children[index].lastChild.firstChild.data = rows[index].label
    }
  }))
  wrapper.append(button('swap', 'Swap rows', () => {
    rows = swapRows(rows)
    if (visible <= SWAP_SECOND) {
      tbody.children[SWAP_FIRST].replaceWith(makeRow(rows[SWAP_FIRST]))
      return
    }
    const first = tbody.children[SWAP_FIRST]
    const second = tbody.children[SWAP_SECOND]
    const afterSecond = second.nextSibling
    tbody.insertBefore(second, first)
    tbody.insertBefore(first, afterSecond)
  }))
  wrapper.append(button('toggle', 'Toggle rows', () => {
    const middle = ROW_COUNT / 2
    if (visible === ROW_COUNT) {
      for (let index = visible; index > middle; index--) tbody.lastChild.remove()
      visible = middle
    } else {
      appendRows(middle, ROW_COUNT)
      visible = ROW_COUNT
    }
  }))

  appendRows(0, ROW_COUNT)
  const table = document.createElement('table')
  table.append(tbody)
  wrapper.append(table)
  container.append(wrapper)
}

export function mount(container, workload, initialRows) {
  if (workload === 'counter') mountCounter(container)
  else mountRows(container, initialRows)
  return () => container.replaceChildren()
}

export function commit(callback) {
  callback()
}
