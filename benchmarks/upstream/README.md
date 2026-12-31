# js-framework-benchmark

This is a local headless Chrome run of the [upstream keyed suite](https://github.com/krausest/js-framework-benchmark/tree/b1b9f732a174c03f5bc9ecc8b1aeec89ff04b144). The results are specific to this machine and are independent of the public leaderboard.

## Recorded timing results

Median milliseconds in headless Chrome 159.0.8154.113 on macOS arm64. Both implementations passed the upstream keyed checks. Lower is faster.

| Workload | Samples per framework | Rack | React Hooks |
| --- | ---: | ---: | ---: |
| Create 1,000 rows | 3 | 42.3 | 45.1 |
| Replace all rows | 3 | 57.4 | 56.4 |
| Update every tenth row | 3 | 64.4 | 52.9 |
| Select one row | 13 | 51.6 | 15.1 |
| Swap two rows | 3 | 204.5 | 194.2 |
| Remove one row | 3 | 108.4 | 33.0 |
| Create 10,000 rows | 3 | 553.5 | 675.8 |
| Append 1,000 rows | 3 | 78.6 | 58.6 |
| Clear 1,000 rows | 3 | 42.6 | 36.4 |

Rack had the lower median on both creation cases. React had the lower median on the other seven cases. Selection showed the largest relative gap, with median script time of 38.3 ms for Rack and 5.1 ms for React. This run provides no evidence of a general 10× speedup.

## Memory, size and first paint

| Metric | Samples per framework | Rack | React Hooks |
| --- | ---: | ---: | ---: |
| Ready memory (MiB) | 3 | 0.64 | 1.19 |
| Memory with 1,000 rows (MiB) | 3 | 3.44 | 4.38 |
| Memory after five create/clear cycles (MiB) | 3 | 0.89 | 1.96 |
| Uncompressed size (KiB) | 1 | 12.90 | 190.30 |
| Brotli size (KiB) | 1 | 4.80 | 51.40 |
| First paint (ms) | 1 | 94.90 | 396.40 |

The suite measures page memory after garbage collection. Size includes the HTML and production JavaScript served for the example, excluding shared CSS and headers.

## Reproduce

Use Node 24, pnpm 9, Rust 1.98 or later, Git, npm and a Chrome installation. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm build:compiler
pnpm bench --count 3
pnpm bench:report
```

- `pnpm bench` uses upstream iteration defaults. Omit `--count` for a longer run.
- `pnpm bench --check` builds both apps and runs the upstream keyed DOM checks only.
- `pnpm bench --setup` reinstalls the three upstream dependency sets and recompiles the driver before measuring.
- Set `CHROME_BIN` to an absolute Chrome executable path if the upstream default path is unavailable. The temporary server uses port 8078 unless overridden with `PORT`.
- `pnpm bench:report` reads [the saved measurements](results.json) without starting a server, downloading a checkout or launching Chrome.

The first run downloads a sparse checkout into `.js-framework-benchmark/`. The runner installs only the locked server, driver and React Hooks dependencies, with npm lifecycle scripts disabled. It creates a local Rack entry in that checkout. Chrome traces and upstream per-case JSON stay under `webdriver-ts/` in the ignored checkout. Complete runs replace the saved measurements in this directory.

## Comparison

Both builds use the same [React Hooks source](https://github.com/krausest/js-framework-benchmark/blob/b1b9f732a174c03f5bc9ecc8b1aeec89ff04b144/frameworks/keyed/react-hooks/src/main.jsx), HTML, data generator, reducer, event handlers and row components. The React entry uses its upstream Webpack production build and locked React 19.2.0. The Rack build uses the Rack Vite plugin. It redirects the original React imports, so the page heading still says React Hooks. No edits to the workload or browser driver are needed.

This measures a source-compatible migration. The app uses `useReducer`, memoized rows and callbacks. Rack currently reruns that component logic, and its `memo` API does not skip renders. The simple `useState` optimization and specialized host-element map in the [local microbenchmarks](../README.md) do not apply to these rows.

The upstream driver verifies HTML and keyed behavior for creation, removal and swapping. The report uses the upstream total duration medians, including rendering, and retains script and paint breakdowns. The driver applies its own warmups and CPU throttling. A count of three gives three samples per ordinary timed case, thirteen for selection, three per memory case, and one each for size and first paint. This is a short diagnostic run. Small differences and single-sample values should be interpreted cautiously.
