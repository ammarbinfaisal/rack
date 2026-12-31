import './style.css'
import type { Binding } from 'rack/compiler'
import { examples } from './examples'
import { previewDocument, type MutationTotals } from './preview'

interface Compilation {
  generated: string
  bindings: Binding[]
  browserCode: string
}

document.querySelector('#app')!.innerHTML = `
  <header class="topbar">
    <a class="brand" href="./" aria-label="Rack Playground home"><span class="brand-mark" aria-hidden="true"></span>rack<span class="brand-divider"></span><span class="brand-context">Playground</span></a>
  </header>
  <main class="shell">
    <section class="intro">
      <div>
        <h1>Compiler Playground<span>.</span></h1>
        <p>Edit JSX, inspect the generated code, and see what changes in the DOM.</p>
      </div>
      <div class="example-picker">
        <label for="examples">Example</label>
        <select id="examples"></select>
      </div>
    </section>
    <div class="workspace">
      <section class="panel editor-panel" aria-label="Code editor">
        <div class="panel-bar editor-bar">
          <div class="tabs" role="tablist" aria-label="Code view">
            <button type="button" id="source-tab" role="tab" aria-controls="source-pane" aria-selected="true"><span class="tab-symbol" aria-hidden="true">‹›</span> Source</button>
            <button type="button" id="generated-tab" role="tab" aria-controls="generated-pane" aria-selected="false" tabindex="-1"><span class="tab-symbol" aria-hidden="true">⇥</span> Generated</button>
          </div>
          <button type="button" id="run" class="run-button"><span class="run-icon" aria-hidden="true"></span> Run <kbd id="shortcut"></kbd></button>
        </div>
        <div class="editor-caption"><span class="file-icon" aria-hidden="true">TSX</span> <span id="filename">Counter.tsx</span></div>
        <div id="source-pane" class="editor-pane" role="tabpanel" aria-labelledby="source-tab">
          <div id="source-lines" class="gutter" aria-hidden="true"></div>
          <div class="source-area">
            <pre class="highlight" id="source-highlight" aria-hidden="true"></pre>
            <textarea id="source" aria-label="JSX source" spellcheck="false" autocomplete="off" autocapitalize="off" wrap="off"></textarea>
          </div>
        </div>
        <div id="generated-pane" class="editor-pane generated-pane" role="tabpanel" aria-labelledby="generated-tab" tabindex="0" hidden>
          <div id="generated-lines" class="gutter" aria-hidden="true"></div>
          <pre class="highlight" id="generated-highlight"></pre>
        </div>
        <div class="editor-footer">
          <span id="status" role="status" class="status"><span></span><span id="status-text">Ready</span></span>
          <span id="line-info"></span>
        </div>
      </section>
      <div class="side">
        <section class="panel preview-panel" aria-labelledby="preview-title">
          <div class="panel-bar side-bar">
            <h2 id="preview-title"><span class="preview-icon" aria-hidden="true"></span>Live preview</h2>
            <button type="button" class="reset-button" id="reset" aria-label="Reset preview" title="Restart the preview and clear mutation counts" disabled>↻ <span>Reset</span></button>
          </div>
          <div class="preview-surface">
            <iframe title="Rendered component" id="preview" sandbox="allow-scripts"></iframe>
            <output id="preview-error" hidden></output>
          </div>
          <dl class="mutations" aria-label="DOM mutations since the component mounted">
            <div><dd id="text-count">0</dd><dt>Text</dt></div>
            <div><dd id="attributes-count">0</dd><dt>Attributes</dt></div>
            <div><dd id="children-count">0</dd><dt>Child list</dt></div>
          </dl>
        </section>
        <section class="panel bindings-panel" aria-labelledby="bindings-title">
          <div class="panel-bar side-bar">
            <h2 id="bindings-title"><span class="bindings-icon" aria-hidden="true">⌘</span>State dependencies</h2>
            <span id="binding-total" class="binding-total"></span>
          </div>
          <div id="bindings" class="bindings" aria-live="polite"><p class="empty">Run a component to see its bindings.</p></div>
        </section>
      </div>
    </div>
  </main>
`

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}

const picker = element<HTMLSelectElement>('examples')
const source = element<HTMLTextAreaElement>('source')
const sourceHighlight = element<HTMLPreElement>('source-highlight')
const generatedHighlight = element<HTMLPreElement>('generated-highlight')
const sourceLines = element('source-lines')
const generatedLines = element('generated-lines')
const status = element('status')
const statusText = element('status-text')
const preview = element<HTMLIFrameElement>('preview')
const previewError = element<HTMLOutputElement>('preview-error')
const bindingList = element('bindings')
const reset = element<HTMLButtonElement>('reset')
const drafts = examples.map(example => example.source)

let compilation: Compilation | undefined
let compiledSource = ''
let request: AbortController | undefined
let revision = 0

function escapeHTML(value: string) {
  return value.replace(/[&<>]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]!)
}

const tokens = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:import|export|default|from|function|const|let|return|if|else|true|false|null|undefined|var|typeof|new|throw|as)\b|\b\d+(?:\.\d+)?\b|[a-zA-Z_$][\w$]*(?=\s*\()|(?<=<\/?)[a-zA-Z][\w.-]*/g

function highlight(value: string) {
  let decorated = ''
  let position = 0
  for (const match of value.matchAll(tokens)) {
    const index = match.index
    const token = match[0]
    const after = value.slice(index + token.length)
    const before = value.slice(Math.max(index - 2, 0), index)
    let color = 'keyword'
    if (token.startsWith('//') || token.startsWith('/*')) color = 'comment'
    else if (/^['"`]/.test(token)) color = 'string'
    else if (/^\d/.test(token)) color = 'number'
    else if (before.endsWith('<') || before === '</') color = 'tag'
    else if (/^\s*\(/.test(after) && !['if', 'return'].includes(token)) color = 'function'
    decorated += escapeHTML(value.slice(position, index))
    decorated += `<span class="syntax-${color}">${escapeHTML(token)}</span>`
    position = index + token.length
  }
  return decorated + escapeHTML(value.slice(position)) + '\n'
}

function renderText(value: string, code: HTMLElement, lines: HTMLElement) {
  code.innerHTML = highlight(value)
  const lineCount = value.split('\n').length
  lines.textContent = Array.from({ length: lineCount }, (_, index) => String(index + 1)).join('\n')
}

function updateSelection() {
  const prefix = source.value.slice(0, source.selectionStart)
  const line = prefix.split('\n').length
  const column = prefix.length - prefix.lastIndexOf('\n')
  element('line-info').textContent = `Ln ${line}, Col ${column}`
}

function syncScroll() {
  sourceHighlight.scrollTop = source.scrollTop
  sourceHighlight.scrollLeft = source.scrollLeft
  sourceLines.scrollTop = source.scrollTop
}

function renderSource() {
  renderText(source.value, sourceHighlight, sourceLines)
  updateSelection()
  syncScroll()
}

function setStatus(message: string, state = '') {
  statusText.textContent = message
  status.dataset.state = state
}

function selectTab(tab: 'source' | 'generated') {
  for (const mode of ['source', 'generated'] as const) {
    const selected = mode === tab
    const button = element<HTMLButtonElement>(`${mode}-tab`)
    button.setAttribute('aria-selected', String(selected))
    button.tabIndex = selected ? 0 : -1
    element(`${mode}-pane`).hidden = !selected
  }
  element('filename').textContent = tab === 'source'
    ? `${examples[picker.selectedIndex].name.replace(/\s/g, '')}.tsx`
    : 'Compiled.js'
  element('line-info').hidden = tab === 'generated'
}

function stateNames(value: string) {
  return [...value.matchAll(/\[\s*([$\w]+)\s*,\s*[$\w]+\s*\]\s*=\s*useState\b/g)].map(match => match[1])
}

function readableKind(kind: string) {
  return kind.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ').toLowerCase()
}

function sourceOffset(value: string, byteOffset: number) {
  return new TextDecoder().decode(new TextEncoder().encode(value).subarray(0, byteOffset)).length
}

function renderBindings(bindings: Binding[]) {
  const preset = examples.find(example => example.source === compiledSource)
  const slots = preset ? stateNames(preset.source) : []
  element('binding-total').textContent = `${bindings.length} ${bindings.length === 1 ? 'binding' : 'bindings'}`
  bindingList.replaceChildren()
  if (bindings.length === 0) {
    const message = document.createElement('p')
    message.className = 'empty'
    message.textContent = 'The compiler found no direct DOM bindings in this component.'
    bindingList.append(message)
    return
  }
  for (const binding of bindings) {
    const target = document.createElement('button')
    target.type = 'button'
    target.className = 'binding'
    const dependencies = document.createElement('span')
    dependencies.className = 'binding-inputs'
    const indexes = Array.isArray(binding.dependencies) ? binding.dependencies : []
    if (indexes.length === 0) dependencies.textContent = 'Static'
    for (const index of indexes) {
      const tag = document.createElement('span')
      tag.className = 'state-tag'
      tag.textContent = slots[index] ?? `State ${index + 1}`
      tag.title = `${binding.component} state slot ${index + 1}`
      dependencies.append(tag)
    }
    const connector = document.createElement('span')
    connector.className = 'connector'
    connector.setAttribute('aria-hidden', 'true')
    const kind = document.createElement('span')
    kind.className = 'binding-kind'
    kind.textContent = readableKind(binding.kind)
    const start = sourceOffset(compiledSource, binding.start)
    const end = sourceOffset(compiledSource, binding.end)
    const line = document.createElement('span')
    line.className = 'binding-line'
    line.textContent = `L${compiledSource.slice(0, start).split('\n').length}`
    target.title = `Show ${binding.component} binding in the source`
    target.append(dependencies, connector, kind, line)
    target.addEventListener('click', () => {
      selectTab('source')
      source.focus()
      if (source.value === compiledSource) {
        source.setSelectionRange(start, end)
        const lineHeight = Number.parseFloat(getComputedStyle(source).lineHeight)
        source.scrollTop = Math.max(0, (compiledSource.slice(0, start).split('\n').length - 4) * lineHeight)
        syncScroll()
        updateSelection()
      }
    })
    bindingList.append(target)
  }
}

function renderCounts(totals: MutationTotals) {
  element('text-count').textContent = String(totals.text)
  element('attributes-count').textContent = String(totals.attributes)
  element('children-count').textContent = String(totals.children)
}

function refreshPreview() {
  if (!compilation) return
  previewError.hidden = true
  renderCounts({ text: 0, attributes: 0, children: 0 })
  preview.srcdoc = previewDocument(compilation.browserCode, ++revision)
  reset.disabled = false
}

async function run() {
  request?.abort()
  const currentRequest = new AbortController()
  request = currentRequest
  const value = source.value
  setStatus('Compiling…', 'busy')
  const start = performance.now()
  try {
    const result = await fetch('/api/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: value }),
      signal: currentRequest.signal,
    })
    const output = await result.json() as Compilation & { error?: string }
    if (!result.ok) throw new Error(output.error ?? 'Compilation failed.')
    if (request !== currentRequest) return
    compilation = output
    compiledSource = value
    renderText(output.generated, generatedHighlight, generatedLines)
    renderBindings(output.bindings)
    refreshPreview()
    setStatus(
      value === source.value ? `Compiled in ${Math.round(performance.now() - start)} ms` : 'Edited · Run to compile',
      value === source.value ? 'ready' : 'dirty',
    )
  } catch (failure) {
    if (currentRequest.signal.aborted) return
    const error = failure instanceof Error ? failure.message : String(failure)
    setStatus('Compilation failed', 'error')
    previewError.textContent = error
    previewError.hidden = false
  }
}

window.addEventListener('message', event => {
  if (event.source !== preview.contentWindow || event.data?.source !== 'rack-playground' || event.data.revision !== revision) return
  if (event.data.counts) renderCounts(event.data.counts)
  if (event.data.type === 'error') {
    previewError.textContent = event.data.error
    previewError.hidden = false
  }
})

for (const example of examples) picker.add(new Option(example.name))
picker.addEventListener('change', () => {
  source.value = drafts[picker.selectedIndex]
  source.scrollTop = 0
  source.scrollLeft = 0
  renderSource()
  selectTab('source')
  void run()
})
source.addEventListener('input', () => {
  drafts[picker.selectedIndex] = source.value
  renderSource()
  setStatus('Edited · Run to compile', 'dirty')
})
source.addEventListener('scroll', syncScroll)
source.addEventListener('select', updateSelection)
source.addEventListener('click', updateSelection)
source.addEventListener('keyup', updateSelection)
document.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    event.preventDefault()
    void run()
  }
})
for (const button of ['source', 'generated'] as const) {
  const tab = element<HTMLButtonElement>(`${button}-tab`)
  tab.addEventListener('click', () => selectTab(button))
  tab.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const next = event.key === 'Home' ? 'source' : event.key === 'End' ? 'generated' : button === 'source' ? 'generated' : 'source'
    selectTab(next)
    element(`${next}-tab`).focus()
  })
}
reset.addEventListener('click', refreshPreview)
element('run').addEventListener('click', () => void run())
element('shortcut').textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ ↵' : 'Ctrl ↵'
source.value = drafts[0]
renderSource()
void run()
