import test from 'node:test'
import assert from 'node:assert/strict'
import { summarize } from '../benchmarks/upstream/report.mjs'

function fixture() {
  const frameworks = ['rack-test-keyed', 'react-test-keyed']
  const ids = '01 02 03 04 05 06 07 08 09 21 22 25 41 42 43'.split(' ')
  const raw = frameworks.flatMap((framework) =>
    ids.map((id) => ({
      keyed: true, framework, benchmark: id + '_example',
      values: {
        [Number(id) < 10 ? 'total' : 'DEFAULT']: { values: [1, 2, 3], median: 2 },
        script: { values: [0.1, 0.2, 0.3], median: 0.2 },
      },
    })),
  )
  return { frameworks, raw }
}

test('benchmark report uses total time and distinguishes memory, size and paint', () => {
  const rows = summarize(fixture())
  assert.equal(rows.length, 15)
  assert.equal(rows[0].Rack, '2.00')
  assert.equal(rows[0].samples, 3)
  assert.equal(rows[9].unit, 'MiB')
  assert.equal(rows[12].unit, 'KiB')
  assert.equal(rows[14].unit, 'ms')
})

test('upstream results must be paired, complete and keyed', () => {
  const data = fixture()
  data.raw[0].keyed = false
  assert.throws(() => summarize(data), /Expected one keyed/)
  data.raw[0].keyed = true
  data.raw[0].values.total.values.pop()
  assert.throws(() => summarize(data), /Unequal sample counts/)
  data.raw.pop()
  assert.throws(() => summarize(data), /Incomplete/)
})
