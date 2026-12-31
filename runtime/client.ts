import {
  begin,
  commit,
  connect,
  dispose,
  element,
  Fragment,
  isBinding,
  portal,
  run,
  scope,
  suspense,
  type Scope,
  type Writer,
  type Props,
} from './core.ts'
import { release, props } from './props.ts'

type Parent = Element | DocumentFragment
interface Entry {
  key?: string
  end?: Node
  type?: any
  scope?: Scope
  dispose?: () => void
}
const templates = new WeakMap<object, Node>()
const sources = new WeakMap<Node, unknown>()
const entries = new WeakMap<Node, Entry>()
const after = (node: Node) => (entries.get(node)?.end ?? node).nextSibling
// Disposing a detached subtree should cost one DOM removal. Descendants
// still need hook and ref cleanup, including components with external portals.
function remove(node: Node, detach = true) {
  const item = entries.get(node)
  if (item?.scope) dispose(item.scope)
  item?.dispose?.()
  if (node.nodeType === 1) {
    release(node as Element)
    sources.delete(node)
    for (let child = node.firstChild; child; child = child.nextSibling) remove(child, false)
  }
  entries.delete(node)
  if (!detach) return
  if (item?.end) {
    while (node.nextSibling && node.nextSibling !== item.end) remove(node.nextSibling)
    item.end.parentNode?.removeChild(item.end)
  }
  node.parentNode?.removeChild(node)
}

// Preserve the longest subsequence already in DOM order. A distant swap
// then moves two rows regardless of how many siblings lie between them.
function stableIndices(order: number[]) {
  const tails: number[] = [],
    previous: number[] = []
  order.forEach((n, i) => {
    if (n < 0) return
    let lo = 0,
      hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (order[tails[mid]] < n) lo = mid + 1
      else hi = mid
    }
    previous[i] = tails[lo - 1]
    tails[lo] = i
  })
  const stable = new Set<number>()
  for (let i = tails.at(-1); i !== undefined; i = previous[i]) stable.add(i)
  return stable
}

// A cursor traverses the real DOM. Only component ranges carry hook scopes.
// Key lookup is lazy and limited to the siblings of a reordered range.
class Cursor implements Writer {
  keys?: Map<string, Node>
  constructor(
    public parent: Parent,
    public next: Node | null,
    public end: Node | null,
    public owner: Scope,
  ) {}
  finish() {
    while (this.next && this.next !== this.end) {
      const node = this.next
      this.next = after(node)
      remove(node)
    }
  }
  take(key?: string) {
    const node = this.next
    if (!node || node === this.end) return null
    if (entries.get(node)?.key === key) return node
    if (key === undefined) return null
    if (!this.keys) {
      this.keys = new Map()
      for (let n: Node | null = node; n && n !== this.end; n = after(n)) {
        const k = entries.get(n)?.key
        if (k !== undefined) this.keys.set(k, n)
      }
    }
    const found = this.keys.get(key)
    if (!found) return null
    const stop = after(found)
    for (let n: Node | null = found; n && n !== stop;) {
      const following: Node | null = n.nextSibling
      this.parent.insertBefore(n, node)
      n = following
    }
    this.next = found
    return found
  }
  replace(node: Node | null, make: () => Node, key?: string) {
    if (node) {
      this.next = after(node)
      remove(node)
    }
    const fresh = make()
    this.parent.insertBefore(fresh, this.next)
    if (key !== undefined) entries.set(fresh, { key })
    return fresh
  }
  tag(name: string, p: Props | null, children?: (d: Writer) => void) {
    const k = p?.key == null ? undefined : String(p.key)
    if (this.owner.hydrating && this.next?.nodeType === 1 && k !== undefined)
      entries.set(this.next, { key: k })
    const old = this.take(k)
    const svg =
      name === 'svg' ||
      (this.parent instanceof Element &&
        this.parent.namespaceURI === 'http://www.w3.org/2000/svg' &&
        this.parent.localName !== 'foreignObject')
    const reuse = old?.nodeType === 1 && (old as Element).localName === name
    // Assemble new subtrees off-document. Insert the completed subtree once.
    const el = reuse
      ? (old as Element)
      : svg
        ? document.createElementNS('http://www.w3.org/2000/svg', name)
        : document.createElement(name)
    if (old) {
      this.next = after(old)
      if (!reuse) remove(old)
      else sources.delete(el)
    }
    if (!reuse && k !== undefined) entries.set(el, { key: k })
    if (p || reuse) props(el, p ?? {})
    if (!p?.dangerouslySetInnerHTML) {
      const sub = new Cursor(el, el.firstChild, null, this.owner)
      if (children) children(sub)
      else sub.value(p?.children)
      sub.finish()
    }
    if (!reuse) this.parent.insertBefore(el, this.next)
  }
  each(items: any[], key: (v: any) => any, draw: (w: Writer, v: any) => void) {
    // Avoid building the index during mount or in-order updates.
    let reordered = false
    items.forEach((item, i) => {
      const k = key(item)
      if (
        !reordered &&
        k != null &&
        this.next &&
        sources.has(this.next) &&
        entries.get(this.next)?.key !== String(k)
      ) {
        reordered = true
        const index = new Map<string, number>(),
          nodes: Node[] = []
        let end = this.next as Node | null
        while (end && end !== this.end && sources.has(end)) {
          const id = entries.get(end)?.key
          if (id == null) break
          index.set(id, nodes.length)
          nodes.push(end)
          end = end.nextSibling
        }
        const order = items.slice(i).map((x) => index.get(String(key(x))) ?? -1)
        const stable = stableIndices(order)
        const kept = new Set(order)
        nodes.forEach((n, j) => {
          if (!kept.has(j)) remove(n)
        })
        let anchor = end
        for (let j = order.length - 1; j >= 0; j--) {
          const n = nodes[order[j]]
          if (!n) continue
          if (!stable.has(j)) this.parent.insertBefore(n, anchor)
          anchor = n
        }
        this.next = anchor
      }
      const existing = this.take(k == null ? undefined : String(k))
      if (existing && sources.get(existing) === item) {
        this.next = after(existing)
        return
      }
      draw(this, item)
      const row = this.next ? this.next.previousSibling : this.parent.lastChild
      if (row) sources.set(row, item)
    })
  }
  value(v: any): void {
    if (v == null || typeof v === 'boolean') return
    if (Array.isArray(v)) {
      for (const x of v) this.value(x)
      return
    }
    if (typeof v === 'object' && typeof v.draw === 'function') {
      if (!v.fixed) {
        v.draw(this)
        return
      }
      const template = templates.get(v)
      const old = this.take()
      if (old && sources.get(old) === v) {
        this.next = after(old)
        return
      }
      if (template && !old && !this.owner.hydrating) {
        const clone = this.replace(null, () => template.cloneNode(true))
        sources.set(clone, v)
      } else {
        v.draw(this)
        const node = this.next ? this.next.previousSibling : this.parent.lastChild
        if (node) {
          sources.set(node, v)
          if (!template) templates.set(v, node.cloneNode(true))
        }
      }
      return
    }
    if (isBinding(v) || ['string', 'number', 'bigint'].includes(typeof v)) {
      const old = this.take()
      const text = (
        old?.nodeType === 3 ? old : this.replace(old, () => document.createTextNode(''))
      ) as Text
      const write = (x: any) => {
        if (x != null && typeof x === 'object') throw Error('Rack binding expected primitive text')
        const str = x == null || typeof x === 'boolean' ? '' : String(x)
        if (this.owner.hydrating && text.length > str.length && text.data.startsWith(str))
          text.splitText(str.length)
        if (text.data !== str) text.data = str
      }
      if (isBinding(v)) connect(v, write)
      else write(v)
      this.next = text.nextSibling
      return
    }
    if (v.$$typeof !== element)
      throw Error('Unsupported child in Rack. Use a component or primitive.')
    const { type, props: p } = v
    if (type === Fragment && v.key == null) {
      this.value(p.children)
      return
    }
    if (typeof type === 'string') {
      this.tag(type, v.key == null ? p : { ...p, key: v.key })
      return
    }
    const key = v.key ?? undefined
    const old = this.take(key)
    const item = old && entries.get(old)
    const reuse = item?.type === type && item?.scope
    const start = reuse
      ? old!
      : this.replace(this.owner.hydrating ? null : old, () => document.createComment(''), key)
    const id = this.owner.prefix + '.' + this.owner.children++
    const s = reuse || scope(this.owner.context, id)
    const entry: Entry = reuse ? item! : { key, type, scope: s }
    entries.set(start, entry)
    s.context = type.context ? new Map(this.owner.context).set(type, p.value) : this.owner.context
    s.hydrating = this.owner.hydrating
    const parent = this.parent
    const limit = this.end
    s.render = () => {
      begin(s)
      const child = new Cursor(parent, start.nextSibling, entry.end ?? limit, s)
      const existing = !!entry.end
      if (type === portal) {
        if (!entry.dispose) {
          const root = makeRoot(p.container, false, true)
          entry.dispose = root.unmount
          ;(entry as any).root = root
        }
        ;(entry as any).root.render(p.children, s.context)
      } else if (type === suspense) {
        try {
          child.value(p.children)
        } catch (error: any) {
          if (!error?.then) throw error
          error.then(() => {
            if (!s.disposed) {
              s.render()
              commit()
            }
          })
          child.next = start.nextSibling
          child.value(p.fallback)
        }
      } else if (type === Fragment) child.value(p.children)
      else if (typeof type === 'function') {
        run(s, () => child.value(type(p)))
      } else throw Error('Unsupported Rack component type: ' + String(type))
      if (existing) child.finish()
      else entry.end = parent.insertBefore(document.createComment(''), child.next)
      s.hydrating = false
    }
    s.render()
    this.next = entry.end!.nextSibling
  }
}
function makeRoot(container: Parent, hydrate = false, append = false) {
  const root = scope(new Map(), '0')
  root.hydrating = hydrate
  let start: Node | null = null,
    end: Node | null = null
  if (append) {
    start = container.appendChild(document.createComment(''))
    end = container.appendChild(document.createComment(''))
  } else if (!hydrate) container.replaceChildren()
  return {
    render(value: any, context?: Map<any, any>) {
      if (root.disposed) throw Error('Cannot render into an unmounted Rack root')
      root.children = 0
      if (context) root.context = context
      const cursor = new Cursor(
        container,
        start ? start.nextSibling : container.firstChild,
        end,
        root,
      )
      run(root, () => cursor.value(value))
      cursor.finish()
      root.hydrating = false
      if (!append) commit()
    },
    unmount() {
      if (root.disposed) return
      dispose(root)
      new Cursor(container, start ? start.nextSibling : container.firstChild, end, root).finish()
      if (start) container.removeChild(start)
      if (end) container.removeChild(end)
    },
  }
}
export function createRoot(container: Parent, _options?: unknown) {
  return makeRoot(container)
}
export function hydrateRoot(container: Parent, value: any, _options?: unknown) {
  const root = makeRoot(container, true)
  root.render(value)
  return root
}
