import { element, Fragment, suspense, hook, owner, invalidate, effectQueue } from './core.ts'
import { jsx } from './jsx.ts'
export { Fragment }
export const StrictMode = Fragment,
  Suspense = suspense
export const version = '19.2.0'
export function createElement(type: any, props?: any, ...children: any[]) {
  return jsx(
    type,
    children.length
      ? { ...props, children: children.length === 1 ? children[0] : children }
      : props,
  )
}
export function isValidElement(e: any) {
  return e?.$$typeof === element
}
export function cloneElement(e: any, props?: any, ...children: any[]) {
  if (!isValidElement(e)) throw Error('Expected an element')
  return createElement(e.type, { ...e.props, key: e.key, ...props }, ...children)
}
function flat(c: any): any[] {
  return c == null ? [] : [c].flat(Infinity).map((v) => (typeof v === 'boolean' ? null : v))
}
export const Children = {
  only(c: any) {
    if (!isValidElement(c)) throw Error('Expected one child')
    return c
  },
  count: (c: any) => flat(c).length,
  toArray: (c: any) => flat(c).filter((v) => v != null),
  forEach: (c: any, f: any, t?: any) => flat(c).forEach(f, t),
  map: (c: any, f: any, t?: any) =>
    c == null
      ? c
      : flat(c)
          .map(f, t)
          .flat(Infinity)
          .filter((v) => v != null),
}
export function useState<T = undefined>(
  initial?: T | (() => T),
): [T, (value: T | ((prev: T) => T)) => void] {
  const h = hook((i, s) => {
    const cell = {
      value: typeof initial === 'function' ? (initial as () => T)() : (initial as T),
      set(next: any) {
        const value = typeof next === 'function' ? next(cell.value) : next
        if (!Object.is(value, cell.value)) {
          cell.value = value
          invalidate(s, i)
        }
      },
    }
    return cell
  })
  return [h.value, h.set]
}
export function useReducer(reducer: any, initial: any, init?: any) {
  const [value, set] = useState(() => (init ? init(initial) : initial))
  const ref = useRef(reducer)
  ref.current = reducer
  return [value, useCallback((action: any) => set((v: any) => ref.current(v, action)), [])]
}
export function useRef<T>(value: T) {
  return hook(() => ({ current: value }))
}
export function createRef<T>() {
  return { current: null as T | null }
}
const equal = (a: any[], b: any[]) =>
  a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
export function useMemo<T>(fn: () => T, deps?: any[]): T {
  const h = hook<any>(() => ({}))
  if (!equal(h.deps, deps!)) {
    h.value = fn()
    h.deps = deps
  }
  return h.value
}
export function useCallback<T>(fn: T, deps?: any[]) {
  return useMemo(() => fn, deps)
}
function effect(layout: boolean, fn: () => any, deps?: any[]) {
  const h = hook<any>((_, s) => ({
    s,
    fire() {
      if (!s.disposed) {
        h.cleanup?.()
        const c = h.fn()
        h.cleanup = typeof c === 'function' ? c : null
      }
    },
  }))
  if (h.s.server || equal(h.deps, deps!)) return
  h.fn = fn
  h.deps = deps
  effectQueue(layout).add(h.fire)
}
export function useLayoutEffect(fn: () => any, deps?: any[]) {
  effect(true, fn, deps)
}
export const useInsertionEffect = useLayoutEffect
export function useEffect(fn: () => any, deps?: any[]) {
  effect(false, fn, deps)
}
export function useImperativeHandle(ref: any, init: () => any, deps?: any[]) {
  useLayoutEffect(
    () => {
      if (!ref) return
      const set = (v: any) => (typeof ref === 'function' ? ref(v) : (ref.current = v))
      set(init())
      return () => {
        set(null)
      }
    },
    deps && [...deps, ref],
  )
}
export function createContext<T>(initial: T) {
  const ctx: any = ({ children }: any) => children
  ctx.Provider = ctx
  ctx.context = ctx
  ctx.initial = initial
  ctx.Consumer = ({ children }: any) => children(useContext(ctx))
  return ctx
}
export function useContext(ctx: any) {
  const map = owner().context
  return map.has(ctx) ? map.get(ctx) : ctx.initial
}
export function useId() {
  return hook((i, s) => ({ id: ':r' + s.prefix + '-' + i + ':' })).id
}
export function useSyncExternalStore<T>(
  subscribe: (listener: () => void) => () => void,
  getSnapshot: () => T,
  serverSnapshot?: () => T,
): T {
  const s = owner()
  const read = s.server || s.hydrating ? serverSnapshot : getSnapshot
  if (!read) throw Error('getServerSnapshot required for SSR')
  const value = read()
  const state = hook((i, scope) => ({ i, scope, read: getSnapshot, value }))
  state.read = getSnapshot
  state.value = value
  useLayoutEffect(() => {
    const check = () => {
      if (!Object.is(state.value, state.read())) invalidate(s, state.i)
    }
    const off = subscribe(check)
    check()
    return off
  }, [subscribe])
  return value
}
export function forwardRef(fn: any) {
  return (props: any) => fn(props, props.ref ?? null)
}
export const memo = <T>(fn: T, _compare?: any) => fn
export function useDebugValue(_value: any) {}
export function startTransition(fn: () => any) {
  return fn()
}
export function useTransition() {
  return [false, startTransition] as const
}
export function useDeferredValue<T>(v: T) {
  return v
}
const promises = new WeakMap<Promise<any>, { ok: boolean; v: any }>()
export function use(input: any): any {
  if (!input?.then) return useContext(input)
  const state = promises.get(input)
  if (state) {
    if (state.ok) return state.v
    throw state.v
  }
  input.then(
    (v: any) => promises.set(input, { ok: true, v }),
    (v: any) => promises.set(input, { ok: false, v }),
  )
  throw input
}
