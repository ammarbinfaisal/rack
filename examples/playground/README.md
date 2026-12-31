# Rack Compiler Playground

Run from the repository root.

```sh
pnpm build:compiler
pnpm dev
```

The development server prints the local address. Pick an example or edit the source, then select **Run** or press Ctrl/⌘+Enter. The source can export either a default component or a named `App` component.

The **Generated** tab shows the JavaScript produced by the native compiler and the Vite transform. Select a state dependency to jump to its location in the source. The isolated preview counts DOM mutation records after the component mounts. Select **Reset** in the preview header to remount it and clear the counts.

Run `pnpm build` to build the playground, then `pnpm exec vite preview --config examples/playground/vite.config.ts` to serve the built site with its local compiler endpoint.
