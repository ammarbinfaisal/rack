export const ROW_COUNT = __ROW_COUNT__
export const PATCH_STEP = 10
export const SWAP_FIRST = 1
export const SWAP_SECOND = ROW_COUNT - 2

export function makeRows() {
  return Array.from({ length: ROW_COUNT }, (_, id) => ({ id, label: 'Row ' + id }))
}

export function patchRows(rows) {
  return rows.map((row, index) => index % PATCH_STEP === 0
    ? { id: row.id, label: row.label + '!' }
    : row)
}

export function swapRows(rows) {
  const next = rows.slice()
  next[SWAP_FIRST] = rows[SWAP_SECOND]
  next[SWAP_SECOND] = rows[SWAP_FIRST]
  return next
}
