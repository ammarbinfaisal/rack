# Rack browser benchmarks

The primary benchmark is [js-framework-benchmark](upstream/README.md). Run `pnpm bench` for the upstream keyed suite or `pnpm bench:report` for the saved results.

## Local microbenchmarks

Build the native compiler, install Chromium through Playwright, and run the suite from the repository root.

```sh
pnpm build:compiler
pnpm exec playwright install chromium
pnpm bench:local
```

Use `pnpm bench:local --samples 25 --warmups 6 --out results.json` to control sample counts and save measurements, including individual samples and environment details. Pass `--headed` to run with a visible browser.

The runner builds seven independent production bundles. Rack, Rack without native state optimization, React, and React Compiler share the same JSX fixture. React Compiler applies its Babel plugin to that fixture before JSX lowering. Solid uses a keyed store with its Vite JSX plugin. Svelte uses keyed each blocks with its Vite plugin. The native DOM adapter implements the equivalent interactions imperatively. All seven adapters use the same fixtures, event counts, and DOM verification checks.

| Workload | Operations per sample |
| --- | --- |
| Mount | Mount 1,000 rows |
| Counter | Dispatch and commit 500 increment events |
| Patch | Change every tenth label in a 1,000-row table 20 times |
| Swap | Move two distant keyed rows 11 times and verify their DOM identity |
| Toggle | Remove or restore the lower 500 rows 11 times |

Median and p95 times cover all operations in each sample. Update times include event delivery and synchronous commits. Setup, validation, and cleanup happen outside the measured interval. The timed work covers JavaScript and DOM updates before the next paint. The runner validates the final DOM in each sample and counts mutation records in a separate run.

The runner reports minified JavaScript sizes and gzip sizes. Chromium DevTools Protocol reports live JavaScript heap usage after garbage collection, before and after mounting 1,000 rows, and after unmounting. These figures include the fixture code and JavaScript representations reachable from the page. DOM node deltas are reported separately.

## Local microbenchmark runs

These are local headless Chromium measurements on an arm64 Mac. The two table runs use different sample counts. The smaller run used 12 samples after four warmups. The 10,000-row run used three samples after one warmup, so its tail latency and speed ratios are exploratory. The state optimization switch leaves JSX lowering and keyed list specialization enabled in both Rack configurations.

| Median elapsed time in ms | Rack | React | React Compiler | Solid | Svelte | Native DOM |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Mount 1,000 rows | 2.20 | 1.75 | 2.40 | 3.20 | 2.10 | 1.40 |
| 500 counter updates | 0.90 | 3.00 | 3.55 | 1.00 | 1.40 | 0.50 |
| 20 partial updates, 1,000 rows | 4.60 | 10.30 | 11.50 | 25.50 | 3.00 | 0.60 |
| 11 swaps, 1,000 rows | 2.85 | 22.90 | 28.65 | 16.25 | 1.70 | 0.20 |
| 11 half-table toggles, 1,000 rows | 6.40 | 13.15 | 13.25 | 8.05 | 6.45 | 4.30 |
| Mount 10,000 rows | 25.00 | 24.80 | 25.70 | 55.30 | 25.50 | 24.00 |
| 11 swaps, 10,000 rows | 56.50 | 3891.20 | 3932.40 | 262.30 | 45.60 | 1.30 |

The 10,000-row swap is an outlier. Rack produced 44 child-list mutation records versus 219,934 for React over 11 swaps. Disabling the native state pass yielded 59.30 ms for that workload. The row movement algorithm accounts for most of this gain. Rack took longer than React to mount 1,000 rows. These tests do not establish a general 10× improvement.

[1,000 rows](results.json) · [10,000 rows](large.json) · [Controlled input and 50 nested components](interaction.json) · [App Router](application.json)

```sh
pnpm bench:local --out benchmarks/results.json
pnpm bench:local --rows 10000 --samples 3 --warmups 1 --out benchmarks/large.json
pnpm bench:interaction
pnpm bench:app
```

The interaction run compares 200 synchronous input events and 200 deep component updates per sample against React. The application run builds and starts the production example and tests Rack alone. It measures local HTTP time to first byte, time from navigation start to the first observed hydrated page counter, and time from clicking the About link to observing the new heading. It verifies that the hydrated counter works and measures throughput over 100 local requests with four concurrent clients. Neither test measures time to paint. Avoid concurrent example builds.
