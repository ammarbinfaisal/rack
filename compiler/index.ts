import { createRequire } from 'node:module'

export interface Binding {
  component: string
  kind: 'text' | 'attribute' | 'event'
  dependencies: number[]
  /** Start of the original expression in UTF-8 bytes. */
  start: number
  /** End of the original expression in UTF-8 bytes, exclusive. */
  end: number
}

export interface SourceMap {
  version: 3
  sources: string[]
  sourcesContent: string[]
  names: string[]
  mappings: string
}

export interface CompileResult {
  code: string
  map?: SourceMap
  bindings: Binding[]
}

const require = createRequire(import.meta.url)
const native = require('./rack_compiler.node') as {
  compile(source: string, filename: string): CompileResult
}

export function compile(source: string, filename: string): CompileResult {
  return native.compile(source, filename)
}
