// Use the suite's saved medians and units, without fitting a new score.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const labels = {
  '01': 'Create 1,000 rows',
  '02': 'Replace 1,000 rows',
  '03': 'Update every tenth row',
  '04': 'Select one row',
  '05': 'Swap two rows',
  '06': 'Remove one row',
  '07': 'Create 10,000 rows',
  '08': 'Append 1,000 rows',
  '09': 'Clear 1,000 rows',
  21: 'Ready memory',
  22: 'Memory with 1,000 rows',
  25: 'Memory after five create/clear cycles',
  41: 'Uncompressed size',
  42: 'Brotli size',
  43: 'First paint',
}

export function summarize({ frameworks, raw }) {
  const [rack, react] = frameworks
  const metrics = Object.keys(labels)
  for (const name of frameworks) {
    const records = raw.filter((row) => row.framework === name)
    if (records.length !== metrics.length) throw Error('Incomplete upstream results for ' + name)
    for (const id of metrics) {
      const rows = records.filter((row) => row.benchmark.startsWith(id + '_'))
      if (rows.length !== 1 || !rows[0].keyed)
        throw Error('Expected one keyed ' + id + ' result for ' + name)
    }
  }
  return metrics.sort().map((id) => {
    const get = (name) => {
      const row = raw.find((row) => row.framework === name && row.benchmark.startsWith(id + '_'))
      const data = row.values.total ?? row.values.DEFAULT
      if (
        !Number.isFinite(data.median) ||
        !data.values.length ||
        data.values.some((x) => !Number.isFinite(x))
      )
        throw Error('Invalid samples for ' + row.benchmark)
      return data
    }
    const a = get(rack),
      b = get(react)
    if (a.values.length !== b.values.length) throw Error('Unequal sample counts for ' + id)
    return {
      workload: labels[id],
      unit: id.startsWith('2') ? 'MiB' : ['41', '42'].includes(id) ? 'KiB' : 'ms',
      samples: a.values.length,
      Rack: a.median.toFixed(2),
      React: b.median.toFixed(2),
    }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = JSON.parse(readFileSync(new URL('./results.json', import.meta.url), 'utf8'))
  console.log(data.frameworks.join(' vs '), data.chrome ?? 'Chrome', data.revision)
  console.table(summarize(data))
}
