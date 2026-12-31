export type Props = Record<string, any>
export type Component = (props: Props) => any
export interface Writer {
  tag(name: string, props: Props | null, children?: (writer: Writer) => void): void
  value(value: any): void
  each(items: any[], key: (v: any) => any, draw: (w: Writer, v: any) => void): void
}
export const view = (draw: (writer: Writer) => void, fixed = false) => ({ draw, fixed })
export const Fragment = Symbol.for('react.fragment')
export const portal = Symbol.for('rack.portal')
export const suspense = Symbol.for('react.suspense')
export const element = Symbol.for('react.transitional.element')
export interface Scope {
  server?: boolean
  hydrating?: boolean
  children: number
  hooks: any[]
  context: Map<any, any>
  disposed: boolean
  fast: boolean
  bindings: Set<Binding>[]
  dirty: Set<number>
  render: () => void
  prefix: string
}
let current: Scope | undefined
let index = 0
export function scope(context: Map<any, any>, prefix: string): Scope {
  return {
    children: 0,
    hooks: [],
    context,
    disposed: false,
    fast: false,
    bindings: [],
    dirty: new Set(),
    render: () => {},
    prefix,
  }
}
export function run(s: Scope, fn: () => any) {
  const prev = current,
    old = index
  current = s
  index = 0
  try {
    return fn()
  } finally {
    current = prev
    index = old
  }
}
export function owner() {
  if (!current) throw Error('Rack hooks must run inside a component')
  return current
}
export function hook<T>(init: (i: number, s: Scope) => T): T {
  const s = owner(),
    i = index++
  return (s.hooks[i] ??= init(i, s))
}
export function dispose(s: Scope) {
  s.disposed = true
  queue.delete(s)
  for (const h of s.hooks) h.cleanup?.()
  s.bindings = []
}
interface Binding {
  scope: Scope
  deps: number[]
  read: (...args: any[]) => any
  write?: (value: any) => void
}
export function optimized() {
  owner().fast = true
}
export function bind(deps: number[], read: Binding['read']): Binding {
  return { scope: owner(), deps, read }
}
export function isBinding(x: any): x is Binding {
  return x?.read instanceof Function && Array.isArray(x.deps) && !!x.scope
}
export function evaluate(b: Binding) {
  return b.read(...b.scope.hooks.map((h) => h.value))
}
export function connect(b: Binding, write: NonNullable<Binding['write']>) {
  b.write = write
  for (const i of b.deps) (b.scope.bindings[i] ??= new Set()).add(b)
  write(evaluate(b))
}
const queue = new Set<Scope>()
let pending = false
export function invalidate(s: Scope, i: number) {
  if (s.disposed) return
  s.dirty.add(i)
  queue.add(s)
  if (!pending) {
    pending = true
    queueMicrotask(flush)
  }
}
const layouts = new Set<() => void>()
const passive = new Set<() => void>()
export function effectQueue(layout: boolean) {
  return layout ? layouts : passive
}
function drain(tasks: Set<() => void>) {
  const list = Array.from(tasks)
  tasks.clear()
  for (const task of list) task()
}
export function commit() {
  drain(layouts)
  if (passive.size) queueMicrotask(() => drain(passive))
}
export function flush() {
  pending = false
  for (const s of Array.from(queue)) {
    if (!queue.delete(s) || s.disposed) continue
    if (s.fast) {
      const updates = new Set<Binding>()
      for (const i of s.dirty) for (const b of s.bindings[i] ?? []) updates.add(b)
      s.dirty.clear()
      for (const b of updates) b.write!(evaluate(b))
    } else s.render()
  }
  commit()
}
export function begin(s: Scope) {
  queue.delete(s)
  s.dirty.clear()
  s.children = 0
  s.fast = false
  s.bindings = []
}
