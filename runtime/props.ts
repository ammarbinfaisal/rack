import { isBinding, connect, type Props } from './core.ts'
export const alias: Props = {
  className: 'class',
  htmlFor: 'for',
  defaultValue: 'value',
  defaultChecked: 'checked',
  tabIndex: 'tabindex',
  readOnly: 'readonly',
}
export const bool = new Set(
  'disabled hidden checked selected multiple required autofocus readonly open controls loop muted autoplay inert'.split(
    ' ',
  ),
)
const unitless = new Set(
  'opacity flex flexGrow flexShrink fontWeight lineHeight order zIndex zoom scale gridRow gridColumn'.split(
    ' ',
  ),
)
export function style(name: string, value: any) {
  return typeof value === 'number' && value !== 0 && !unitless.has(name) && !name.startsWith('--')
    ? value + 'px'
    : (value ?? '')
}
export const events = new WeakMap<Element, Map<string, EventListener>>()
function set(el: any, k: string, v: any, old: any) {
  if (k === 'key' || k === 'children' || k === 'ref') return
  if (k === 'dangerouslySetInnerHTML') {
    if (v?.__html !== old?.__html) el.innerHTML = v?.__html ?? ''
    return
  }
  if (/^on[A-Z]/.test(k)) {
    const capture = k.endsWith('Capture')
    let name = k.slice(2, capture ? -7 : undefined).toLowerCase()
    if (name === 'doubleclick') name = 'dblclick'
    if (
      name === 'change' &&
      (el.localName === 'textarea' ||
        (el.localName === 'input' && !['radio', 'checkbox', 'file'].includes(el.type)))
    )
      name = 'input'
    let map = events.get(el)
    if (!map) events.set(el, (map = new Map()))
    if (!map.has(k))
      el.addEventListener(
        name,
        (event: Event) => {
          if (!('nativeEvent' in event))
            Object.defineProperty(event, 'nativeEvent', { value: event })
          map.get(k)?.(event)
        },
        capture,
      )
    map.set(k, v)
    return
  }
  if (k === 'style') {
    for (const a in old)
      if (!(a in (v ?? {})))
        el.style.removeProperty(a.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()))
    for (const a in v)
      if (a.startsWith('--')) el.style.setProperty(a, v[a])
      else el.style[a] = style(a, v[a])
    return
  }
  if (['checked', 'value', 'defaultValue', 'defaultChecked', 'selected'].includes(k) && k in el) {
    if (!Object.is(el[k], v)) el[k] = v ?? (k.endsWith('alue') ? '' : false)
    return
  }
  const name = alias[k] ?? k
  if (!/^[^\s"'<>/=]+$/.test(name) || /^on/i.test(name)) return
  if (v == null || typeof v === 'function' || (v === false && bool.has(name.toLowerCase())))
    el.removeAttribute(name)
  else el.setAttribute(name, v === true && bool.has(name.toLowerCase()) ? '' : String(v))
}
const prev = new WeakMap<Element, Props>()
const refs = new WeakMap<Element, () => void>()
function clearRef(el: Element) {
  refs.get(el)?.()
  refs.delete(el)
}
export function release(el: Element) {
  clearRef(el)
  events.get(el)?.clear()
  events.delete(el)
  prev.delete(el)
}
export function props(el: Element, next: Props) {
  const last = prev.get(el) ?? {}
  for (const k in last) if (!(k in next)) set(el, k, null, last[k])
  for (const k in next) {
    if (k === 'children') continue
    const value = next[k]
    if (isBinding(value)) {
      let old = last[k]
      connect(value, (v) => {
        set(el, k, v, old)
        old = v
      })
    } else if (!Object.is(last[k], value) || k === 'value' || k === 'checked')
      set(el, k, value, last[k])
  }
  if ('children' in next) {
    const { children, ...rest } = next
    prev.set(el, rest)
  } else prev.set(el, next)
  if (last.ref !== next.ref) {
    clearRef(el)
    const ref = next.ref
    if (ref) {
      const assign = (v: any) => (typeof ref === 'function' ? ref(v) : (ref.current = v))
      const cleanup = assign(el)
      refs.set(el, typeof cleanup === 'function' ? cleanup : () => assign(null))
    }
  }
}
