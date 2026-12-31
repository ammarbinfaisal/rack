import {
  element,
  Fragment,
  run,
  scope,
  portal,
  suspense,
  evaluate,
  isBinding,
  type Props,
  type Scope,
  type Writer,
} from './core.ts'
import { style, alias, bool } from './props.ts'
export interface RenderOptions {
  renderClientBoundary?: (
    component: any,
    props: Props,
    renderInner: () => Promise<string>,
  ) => Promise<string> | string
}
const escape = (value: any) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#x27;')
const voidTags = new Set(
  'area base br col embed hr img input link meta param source track wbr'.split(' '),
)
function attr(name: string, value: any) {
  if (isBinding(value)) value = evaluate(value)
  if (
    value == null ||
    typeof value === 'function' ||
    ['ref', 'key', 'children', 'dangerouslySetInnerHTML'].includes(name) ||
    /^on/i.test(name) ||
    !/^[^\s"'<>/=]+$/.test(name)
  )
    return ''
  if (name === 'style')
    value = Object.keys(value)
      .map((k) => k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()) + ':' + style(k, value[k]))
      .join(';')
  name = alias[name] ?? name
  if (bool.has(name.toLowerCase())) return value ? ' ' + name + '=""' : ''
  return ' ' + name + '="' + escape(value) + '"'
}
class Stream implements Writer {
  parts: (Promise<string> | string)[] = []
  index = 0
  constructor(
    public s: Scope,
    public opts: RenderOptions,
  ) {}
  async finish() {
    return (await Promise.all(this.parts)).join('')
  }
  tag(name: string, p: Props | null, children?: (w: Writer) => void) {
    if (!/^[a-zA-Z][a-zA-Z0-9.:-]*$/.test(name)) throw Error('Invalid tag')
    let html = '<' + name
    for (const k in p) html += attr(k, p[k])
    this.parts.push(html + '>')
    if (voidTags.has(name)) return
    if (p?.dangerouslySetInnerHTML) this.parts.push(String(p.dangerouslySetInnerHTML.__html ?? ''))
    else if (children) children(this)
    else this.value(p?.children)
    this.parts.push('</' + name + '>')
  }
  each(items: any[], _key: (v: any) => any, draw: (w: Writer, v: any) => void) {
    items.forEach((v) => draw(this, v))
  }
  value(v: any): void {
    if (isBinding(v)) v = evaluate(v)
    if (v == null || typeof v === 'boolean') return
    if (Array.isArray(v)) {
      for (const item of v) this.value(item)
      return
    }
    if (typeof v.draw === 'function') {
      v.draw(this)
      return
    }
    if (typeof v !== 'object') {
      this.parts.push(escape(v))
      return
    }
    if (v.$$typeof !== element) throw Error('Invalid Rack server child')
    const { type, props } = v
    if (typeof type === 'string') {
      this.tag(type, props)
      return
    }
    if (type === portal) return
    if (type === Fragment || type === suspense) {
      this.value(props.children)
      return
    }
    const id = this.s.prefix + '.' + this.index++
    const boundary = !!type[Symbol.for('rack.client')] && this.opts.renderClientBoundary
    const render = async () => {
      const context = type.context ? new Map(this.s.context).set(type, props.value) : this.s.context
      const s = scope(context, boundary ? '0.0' : id)
      s.server = true
      const writer = new Stream(s, boundary ? {} : this.opts)
      const output = await run(s, () => type(props))
      run(s, () => writer.value(output))
      return writer.finish()
    }
    this.parts.push(boundary ? boundary(type, props, render) : render())
  }
}
export async function renderToString(value: any, opts: RenderOptions = {}): Promise<string> {
  const s = scope(new Map(), '0')
  s.server = true
  const writer = new Stream(s, opts)
  run(s, () => writer.value(value))
  return writer.finish()
}
export const renderToStaticMarkup = renderToString
