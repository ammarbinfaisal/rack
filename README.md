# Rack

Rack is an experimental compiler and DOM runtime for React-style function components. It has a Vite plugin, a local compiler playground, and a standalone Node server with a subset of the Next.js App Router conventions. This workspace is private and has no published package. The existing npm package called `rack` is unrelated.

## Try it

Use Node 24, pnpm 9 and Rust 1.98 or later. Build the native compiler on each development machine.

```sh
pnpm install --frozen-lockfile
pnpm build:compiler
pnpm dev
```

Open the [playground](http://127.0.0.1:4173/), select **Order total** and increment the quantity. The quantity and total change while the price stays untouched. The generated tab shows the binding callbacks and the DOM writes. The compilation endpoint requires the Vite dev or preview server. Keep it local.

To run the [App Router example](examples/app-router/README.md), use `pnpm rack dev examples/app-router`. For the production build use `pnpm rack build examples/app-router` followed by `pnpm rack start examples/app-router`.

## Using the compiler

Inside this workspace, add the plugin to a Vite app. It takes over JSX compilation and redirects React, React DOM and JSX runtime imports to Rack. Use it as the JSX plugin for the app. Existing supported components can keep their React imports.

```ts
import { defineConfig } from 'vite'
import rack from 'rack/vite'

export default defineConfig({ plugins: [rack()] })
```

```tsx
import { useState } from 'rack'
import { createRoot } from 'rack/dom/client'

function Counter() {
  const [count, setCount] = useState(0)
  return <button onClick={() => setCount(count + 1)}>Count {count}</button>
}

createRoot(document.querySelector('#app')!).render(<Counter />)
```

The standalone CLI configures the plugin automatically. Use `'use client'` on interactive modules imported by a server page. Rack sends HTML and serialized client props over its own protocol. It does not run inside Next.js or consume React Flight payloads.

## Rendering model

1. The [Rust compiler](crates/rack-compiler/src/lib.rs) uses Oxc's scope and reference information to trace state reads through pure local expressions. It inserts bindings for eligible JSX text, attributes and event closures. Each closure captures the state snapshot for that update.
2. The [Vite transform](vite.ts) uses esbuild and Babel to lower host JSX into writer operations, hoist static views and specialize simple keyed maps. Source maps cover the native transform and JSX lowering.
3. On mount the browser writer builds real DOM. An optimized update looks up the affected bindings, deduplicates them and writes the new values. More complex components rerun their functions against a cursor into the existing DOM. Immutable keyed rows can be reused and reordered by moving only the rows outside the longest ordered subsequence.
4. JSX passed to other components and compatibility calls such as `cloneElement` can still allocate element objects. Rack does not keep two virtual trees or diff them. It retains component scopes, DOM ranges, keys and previous host properties.
5. The server writer renders escaped HTML. The router can stream a loading shell and then the completed route. Hydration attaches handlers to server markup, and soft navigation replaces the changed outlet while preserving shared layouts.

`compile(source, filename)` from `rack/compiler` returns transformed TSX, optional source map and binding metadata. Binding offsets are UTF-8 bytes. `lower(code, filename, map)` from `rack/vite` produces JavaScript. Use `rack({ optimize: false })` to isolate the native state pass while retaining DOM lowering and keyed map specialization.

## Compatibility and limits

| Tested package | Verified scenario |
| --- | --- |
| Zustand 5.1.1 | Store subscription and selector updates |
| TanStack React Query 5.109.0 | Provider, async query, invalidation and refetch |
| Radix Slot 1.5.6 and Dialog 1.3.8 | Cloned children, portal, dialog focus, Escape, trigger focus restoration and close |
| React 19.3.1 | Differential tests for state snapshots, batching and keyed identity |

These results cover specific fixtures. Unverified packages, private React internals, class components and React-specific server APIs are outside the supported set. Component effects, Suspense, event handling, controlled forms, hydration mismatch recovery and dynamic child identity have partial coverage. Transitions currently run synchronously, `memo` is a pass-through, and Strict Mode does not replay effects. Use immutable data with stable unique keys. The optimizer expects primitive values for bound text.

The router supports server layouts and pages, dynamic segments, loading, error and not-found UI, redirects, link prefetch and client boundaries with serializable props. It has no Server Actions, edge deployment support, Next.js cache semantics or generalized server-component children inside client wrappers. Streaming completion uses a browser script. Treat this as a prototype for evaluation.

## Verify

```sh
PLAYWRIGHT_SKIP_BROWSER_GC=1 pnpm exec playwright install chromium --only-shell
pnpm typecheck
pnpm test
pnpm test:app
pnpm build
```

The application smoke test builds the example and launches its own temporary server. Run commands which build that example sequentially because they share its `.rack` directory. The intentional error page logs a server error during the smoke test.

Run `pnpm bench` for the [upstream js-framework-benchmark](benchmarks/upstream/README.md) or `pnpm bench:report` to view the saved medians.

See [local benchmark methodology and raw results](benchmarks/README.md) for repeatable performance checks across Rack, React, React Compiler, Solid, Svelte and native DOM.
