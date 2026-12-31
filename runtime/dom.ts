import { portal, flush } from './core.ts'
import { jsx } from './jsx.ts'
export function createPortal(children: any, container: Element, key?: string) {
  return jsx(portal, { children, container }, key)
}
export function flushSync<T>(fn?: () => T) {
  try {
    return fn?.()
  } finally {
    flush()
  }
}
export function unstable_batchedUpdates(fn: Function, ...args: any[]) {
  return fn(...args)
}
export const version = '19.2.0'
