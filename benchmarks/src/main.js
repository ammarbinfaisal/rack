import { mount, commit } from 'benchmark:adapter'
import { makeRows, ROW_COUNT, SWAP_FIRST, SWAP_SECOND } from './fixtures.js'

const container = document.getElementById('benchmark')
const specs = {
  mount: { operations: 1 },
  counter: { operations: 500, action: 'increment' },
  patch: { operations: 20, action: 'patch' },
  swap: { operations: 11, action: 'swap' },
  toggle: { operations: 11, action: 'toggle' },
}

function check(condition, message) {
  if (!condition) throw new Error(message)
}

function verify(name, first, second) {
  if (name === 'counter') {
    check(container.querySelector('button').textContent === '500', 'Counter missed an update')
    return
  }

  const rows = container.querySelectorAll('tbody > tr')
  const expectedLength = name === 'toggle' ? ROW_COUNT / 2 : ROW_COUNT
  check(rows.length === expectedLength, 'Unexpected row count')
  const source = makeRows()
  for (let index = 0; index < expectedLength; index++) {
    let expected = source[index]
    if (name === 'swap' && index === SWAP_FIRST) expected = source[SWAP_SECOND]
    if (name === 'swap' && index === SWAP_SECOND) expected = source[SWAP_FIRST]
    check(rows[index].dataset.id === String(expected.id), 'Unexpected row ID at index ' + index)
    const label = index % 10 === 0 && name === 'patch'
      ? expected.label + '!'.repeat(specs.patch.operations)
      : expected.label
    check(rows[index].lastChild.textContent === label, 'Unexpected row label at index ' + index)
  }
  if (name === 'swap') {
    check(rows[SWAP_FIRST] === second && rows[SWAP_SECOND] === first, 'Swapped rows lost DOM identity')
  }
}

function run(name, observe) {
  const { action, operations } = specs[name]
  const initialRows = name === 'counter' ? undefined : makeRows()
  const cleanup = name === 'mount' ? undefined : mount(container, name, initialRows)
  const control = action && container.querySelector('[data-action=' + action + ']')
  const first = name === 'swap' && container.querySelector('[data-id="' + SWAP_FIRST + '"]')
  const second = name === 'swap' && container.querySelector('[data-id="' + SWAP_SECOND + '"]')

  const observer = observe && new MutationObserver(() => {})
  if (observer) observer.observe(container, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  })

  let unmount = cleanup
  try {
    const started = performance.now()
    if (name === 'mount') unmount = mount(container, name, initialRows)
    else {
      check(control, 'Missing control ' + action)
      const click = () => control.click()
      for (let step = 0; step < operations; step++) commit(click)
    }
    const elapsed = performance.now() - started

    const mutations = { text: 0, attributes: 0, childList: 0 }
    if (observer) {
      for (const record of observer.takeRecords()) {
        if (record.type === 'characterData') mutations.text++
        else mutations[record.type]++
      }
    }
    verify(name, first, second)
    return { elapsed, operations, mutations }
  } finally {
    if (observer) observer.disconnect()
    unmount?.()
  }
}

window.rackBenchmark = {
  run,
  mountForMemory() {
    return mount(container, 'mount', makeRows())
  },
}
