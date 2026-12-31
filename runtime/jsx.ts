import { element, Fragment } from './core.ts'
export { Fragment }
export type { JSX } from 'react'
export function jsx(type: any, props: any, key?: any): any {
  const p = props ?? {}
  const k = key ?? p.key
  let clean = p
  if ('key' in p) {
    clean = { ...p }
    delete clean.key
  }
  return {
    $$typeof: element,
    type,
    props: clean,
    key: k == null ? null : String(k),
    ref: p.ref ?? null,
  }
}
export const jsxs = jsx,
  jsxDEV = jsx
