import { spawnSync } from 'node:child_process'
import { copyFileSync } from 'node:fs'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const cargoArgs = ['build', '--locked', '-p', 'rack-compiler', '--message-format=json-render-diagnostics']
if (process.argv.includes('--release')) cargoArgs.push('--release')

const { error, stdout, status } = spawnSync(process.env.CARGO || 'cargo', cargoArgs, {
  cwd: root,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'inherit'],
})
if (error) throw error

let library
for (const line of stdout.split('\n')) {
  if (!line) continue
  const message = JSON.parse(line)
  if (message.reason === 'compiler-message' && message.message.rendered) {
    process.stderr.write(message.message.rendered)
  }
  if (message.reason === 'compiler-artifact' && message.target.name === 'rack_compiler') {
    library = message.filenames.find(filename => ['.dylib', '.so', '.dll'].includes(extname(filename)))
  }
}
if (status !== 0) process.exit(status ?? 1)
if (!library) throw new Error('Cargo completed without producing the Rack compiler library')
copyFileSync(library, new URL('./rack_compiler.node', import.meta.url))
