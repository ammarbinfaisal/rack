# Rack App Router example

Start the development server from the repository root.

```sh
pnpm rack dev examples/app-router
```

Build and start the production server from the repository root.

```sh
pnpm rack build examples/app-router
pnpm rack start examples/app-router
```

Increment the layout counter, then open a post or the About page. The counter keeps its value across link navigation. The post counter also keeps its value when moving between posts. Opening the streamed post shows `loading.tsx` while its server component resolves. The Error demo renders `error.tsx`.

The router accepts static segments, `[id]`, `[...parts]`, `[[...parts]]`, and `(group)` folders. Pages and layouts receive `params` and `searchParams`. Keep document layouts on the server and put interactive components in modules with a `'use client'` directive and serializable props. A streamed document uses a small browser script to replace its loading HTML when the completed server output arrives.

With a server running and Playwright Chromium installed, run the smoke test from the repository root.

```sh
node examples/app-router/smoke.mjs http://127.0.0.1:3000
```
