# Smolter 0.6.3 performance with 5 to 20 routes

Compared with 0.6.2 (`7f5de61`), mixed navigation ran 1.39–1.52× faster and loaders reading only params ran 3.11–3.78× faster. With 20 routes, eager view bundles shrank 19.2–19.3% gzip across React and Preact. Split apps with a server loader and action saved 8.9–9.8% with default hydration and 20.6–24.5% with explicit client-only mounting.

The largest isolated speedup comes from skipping a recursive scan of already decoded server JSON. The browser measurements below separate that work from JSON parsing, network waits and rendering. They do not establish a 100× improvement in whole applications.

## Reproducing the measurements

Measured on an Apple M1 running macOS arm64 with Node 26.12.0, pnpm 12.29.0, Vite 8.4.3, React 19.3.1, Preact 11.3.0 and Playwright 1.66.0. Both versions used the same dependencies and hardware. Build each revision with `pnpm install --frozen-lockfile` and `pnpm build`. Keep each distribution under its package root so the bundler sees the same `sideEffects` declaration. Run the current scripts against each distribution, with no competing builds.

```sh
# Set BASE to the 0.6.2 checkout with its compiled dist and dependencies.
for build in "$BASE/dist" dist; do
  NODE_ENV=production node scripts/benchmark.ts --small "$build"
  node scripts/benchmark-vite.ts --small "$build"
done
SMOLTER_BENCHMARK=1 SMOLTER_BENCHMARK_DIST="$BASE/dist" \
  pnpm exec vitest run --config vitest.smoke.config.ts \
  --reporter=verbose --silent=false small-production.test.ts
```

For the reusable exports run `pnpm size` in each checkout. For the full examples run `pnpm build:examples` and `pnpm benchmark:browser` in each checkout. See [benchmark commands](../../../../CONTRIBUTING.md#performance-measurements). Arrows show 0.6.2 → this revision. Small timings vary between processes and machines.

## Router operations

Microseconds per operation, including correctness checks. Each number is the median of three process medians. Each process warms up and doubles the batch until it takes at least 20 ms, then records seven timed batches. Requests alternate between opposite halves of each table. The 16 and 17 route samples straddle the old indexing threshold.

| Operation | 5 routes | 10 routes | 16 routes | 17 routes | 20 routes |
|---|---:|---:|---:|---:|---:|
| Mixed lookup | 0.168 → 0.128 | 0.264 → 0.207 | 0.356 → 0.28 | 0.447 → 0.283 | 0.476 → 0.309 |
| Static | 0.252 → 0.067 | 0.368 → 0.113 | 0.504 → 0.138 | 0.454 → 0.142 | 0.465 → 0.162 |
| Parameter | 0.33 → 0.283 | 0.442 → 0.366 | 0.589 → 0.452 | 0.575 → 0.457 | 0.58 → 0.499 |
| Leading parameter | 0.531 → 0.37 | 0.795 → 0.47 | 1.15 → 0.608 | 0.79 → 0.596 | 0.791 → 0.661 |
| Escaped leading parameter | 1.275 → 0.631 | 2.116 → 0.714 | 3.184 → 0.842 | 1.291 → 0.854 | 1.332 → 0.897 |
| Shallow copy lookup | 0.328 → 0.286 | 0.438 → 0.37 | 0.601 → 0.448 | 0.696 → 0.462 | 0.768 → 0.503 |
| Miss | 0.224 → 0.136 | 0.416 → 0.257 | 0.625 → 0.362 | 0.272 → 0.373 | 0.283 → 0.431 |
| Mixed navigation | 1.267 → 0.837 | 1.321 → 0.951 | 1.443 → 1.031 | 1.581 → 1.042 | 1.592 → 1.057 |
| Parameter navigation | 1.279 → 0.868 | 1.372 → 0.959 | 1.54 → 1.067 | 1.537 → 1.062 | 1.515 → 1.105 |
| Loader reading params | 10.425 → 2.757 | 9.202 → 2.935 | 9.597 → 3.052 | 9.853 → 3.038 | 9.486 → 3.046 |
| Loader reading request URL | 8.26 → 9.465 | 9.417 → 9.1 | 9.591 → 9.412 | 9.93 → 9.452 | 9.623 → 9.021 |
| Prefetch then navigate | 14.261 → 11.804 | 16.334 → 12.942 | 16.961 → 12.928 | 16.557 → 13.803 | 16.52 → 12.974 |
| Fetcher | 7.423 → 2.453 | 8.407 → 2.574 | 8.854 → 2.69 | 8.566 → 2.747 | 8.785 → 2.716 |
| Action and revalidation | 30.952 → 22.888 | 29.503 → 22.821 | 29.788 → 23.554 | 30.057 → 22.783 | 29.163 → 22.101 |
| HTTP dispatch | 8.511 → 9.165 | 7.515 → 6.829 | 7.455 → 6.689 | 7.465 → 6.821 | 7.481 → 6.711 |
| SSR router | 20.988 → 12.056 | 18.748 → 11.689 | 19.004 → 12.151 | 18.802 → 12.163 | 18.897 → 12.389 |
| SSR router reading request URL | 19.728 → 15.455 | 18.464 → 17.1 | 18.841 → 15.04 | 18.54 → 15.556 | 17.476 → 15.101 |
| SSR document | 50.989 → 41.854 | 49.983 → 37.729 | 46.256 → 39.354 | 45.415 → 38.082 | 42.112 → 37.351 |
| Nested setup | 6.314 → 6.234 | 8.469 → 8.618 | 11.567 → 11.805 | 13.761 → 13.026 | 15.605 → 14.54 |

The mixed table includes the home page, account settings, static posts, docs slugs and localized edit paths. Mixed navigation includes query strings and fragments. Shallow copies reuse route objects and can reuse cached patterns. The local loaders have no network or database work. SSR uses Preact, and the document test consumes the rendered body.

Small tables use a linear scan through 24 routes. Static hits can avoid splitting the pathname. Failed parameter candidates avoid allocating params or decoding escapes. A full miss at 17 or 20 routes costs an extra 0.10–0.15 µs. Loaders reading the request still pay to construct it. At five routes that loader and HTTP dispatch were slower, and nested setup was close to baseline across the range.

## Production JavaScript

The [Vite benchmark](../../../../scripts/benchmark-vite.ts) builds 90 apps per version. Each has a home page, an item parameter and static sections. **Views** have no handlers. **Server** adds a server loader and action to the item route. **Client** adds a client loader returning a nested promise. React, React DOM and Preact are external in this comparison.

- **Eager** uses `fileRouter()`, a provider, a link and `Routes` in a single chunk. It uses `createRouter` for views and `createDataRouter` for the other cases.
- **Split** uses `applicationPlugins({ ssr: false })`, `mountApplication`, a root layout, a link and an outlet. The default retains support for a separately rendered document.
- **Client-only** uses the same split setup with `{ hydrate: false }` and an empty root. Version 0.6.2 ignores that new option. Keep the default when hydrating server HTML.

### Entry gzip bytes

All 90 entries were smaller. The median reduction across the 30 builds in each group was 8.2% for eager apps, 7.0% for split apps with default hydration and 21.2% for client-only apps. The largest reduction was 28.0% for the 17-route Preact views app with an empty root. Entry figures exclude imported chunks.

| App | 5 routes | 10 routes | 16 routes | 17 routes | 20 routes |
|---|---:|---:|---:|---:|---:|
| React · views · eager | 2034 → 1894 | 2134 → 1957 | 2237 → 2028 | 2516 → 2038 | 2565 → 2069 |
| Preact · views · eager | 2006 → 1873 | 2108 → 1937 | 2209 → 2009 | 2489 → 2017 | 2538 → 2050 |
| React · server · eager | 3549 → 3393 | 3646 → 3462 | 3752 → 3532 | 4021 → 3550 | 4071 → 3575 |
| Preact · server · eager | 3526 → 3373 | 3625 → 3441 | 3732 → 3512 | 4001 → 3528 | 4048 → 3559 |
| React · client · eager | 3185 → 3153 | 3282 → 3219 | 3389 → 3294 | 3663 → 3304 | 3719 → 3340 |
| Preact · client · eager | 3164 → 3133 | 3261 → 3198 | 3370 → 3272 | 3648 → 3284 | 3697 → 3316 |
| React · views · split | 7329 → 6587 | 7416 → 6675 | 7515 → 6776 | 7778 → 6792 | 7827 → 6841 |
| Preact · views · split | 7698 → 6987 | 7784 → 7069 | 7883 → 7169 | 8143 → 7185 | 8192 → 7234 |
| React · server · split | 7334 → 6820 | 7420 → 6904 | 7519 → 7002 | 7782 → 7018 | 7832 → 7066 |
| Preact · server · split | 7702 → 7223 | 7788 → 7306 | 7887 → 7405 | 8147 → 7424 | 8196 → 7469 |
| React · client · split | 7330 → 7279 | 7417 → 7363 | 7517 → 7464 | 7778 → 7480 | 7828 → 7528 |
| Preact · client · split | 7699 → 7670 | 7786 → 7754 | 7884 → 7854 | 8144 → 7870 | 8193 → 7919 |
| React · views · client-only | 7335 → 5693 | 7421 → 5783 | 7520 → 5883 | 7783 → 5898 | 7832 → 5945 |
| Preact · views · client-only | 7704 → 5662 | 7789 → 5749 | 7889 → 5850 | 8148 → 5865 | 8198 → 5913 |
| React · server · client-only | 7339 → 5983 | 7425 → 6064 | 7524 → 6160 | 7788 → 6175 | 7837 → 6221 |
| Preact · server · client-only | 7708 → 5947 | 7793 → 6032 | 7893 → 6128 | 8152 → 6143 | 8202 → 6190 |
| React · client · client-only | 7335 → 6446 | 7423 → 6533 | 7522 → 6632 | 7784 → 6648 | 7833 → 6696 |
| Preact · client · client-only | 7704 → 6419 | 7791 → 6506 | 7890 → 6604 | 8150 → 6621 | 8199 → 6666 |

### Twenty-route detail

Bytes are minified / gzip level 9 / Brotli. Combined figures compress the concatenated JavaScript once. They include pages loaded on demand and do not measure network transfer, which compresses files separately.

| App | 0.6.2 entry | 0.6.3 entry | Gzip change | All chunks, before → after |
|---|---:|---:|---:|---:|
| React · views · eager | 5,986 / 2,565 / 2,224 | 4,701 / 2,069 / 1,794 | −19.3% | Same as entry |
| Preact · views · eager | 5,942 / 2,538 / 2,207 | 4,661 / 2,050 / 1,774 | −19.2% | Same as entry |
| React · server · eager | 9,699 / 4,071 / 3,603 | 8,324 / 3,575 / 3,182 | −12.2% | Same as entry |
| Preact · server · eager | 9,655 / 4,048 / 3,577 | 8,284 / 3,559 / 3,164 | −12.1% | Same as entry |
| React · client · eager | 8,777 / 3,719 / 3,274 | 7,740 / 3,340 / 2,954 | −10.2% | Same as entry |
| Preact · client · eager | 8,733 / 3,697 / 3,245 | 7,700 / 3,316 / 2,932 | −10.3% | Same as entry |
| React · views · split | 20,196 / 7,827 / 7,071 | 16,737 / 6,841 / 6,193 | −12.6% | 21,266 / 7,919 / 7,142 → 17,807 / 6,933 / 6,254 |
| Preact · views · split | 21,061 / 8,192 / 7,414 | 17,739 / 7,234 / 6,563 | −11.7% | 22,131 / 8,282 / 7,482 → 18,809 / 7,325 / 6,652 |
| React · server · split | 20,216 / 7,832 / 7,094 | 17,326 / 7,066 / 6,420 | −9.8% | 21,286 / 7,924 / 7,151 → 18,396 / 7,159 / 6,482 |
| Preact · server · split | 21,081 / 8,196 / 7,398 | 18,328 / 7,469 / 6,777 | −8.9% | 22,151 / 8,286 / 7,480 → 19,398 / 7,559 / 6,861 |
| React · client · split | 20,196 / 7,828 / 7,081 | 18,638 / 7,528 / 6,820 | −3.8% | 21,349 / 7,966 / 7,183 → 19,791 / 7,669 / 6,933 |
| Preact · client · split | 21,061 / 8,193 / 7,413 | 19,640 / 7,919 / 7,184 | −3.3% | 22,214 / 8,329 / 7,504 → 20,793 / 8,059 / 7,300 |
| React · views · client-only | 20,209 / 7,832 / 7,075 | 14,534 / 5,945 / 5,376 | −24.1% | 21,279 / 7,924 / 7,141 → 15,604 / 6,036 / 5,455 |
| Preact · views · client-only | 21,074 / 8,198 / 7,395 | 14,443 / 5,913 / 5,360 | −27.9% | 22,144 / 8,288 / 7,486 → 15,513 / 6,005 / 5,424 |
| React · server · client-only | 20,229 / 7,837 / 7,081 | 15,202 / 6,221 / 5,617 | −20.6% | 21,299 / 7,929 / 7,146 → 16,272 / 6,313 / 5,690 |
| Preact · server · client-only | 21,094 / 8,202 / 7,414 | 15,111 / 6,190 / 5,616 | −24.5% | 22,164 / 8,292 / 7,492 → 16,181 / 6,282 / 5,677 |
| React · client · client-only | 20,209 / 7,833 / 7,069 | 16,514 / 6,696 / 6,053 | −14.5% | 21,362 / 7,971 / 7,192 → 17,667 / 6,838 / 6,176 |
| Preact · client · client-only | 21,074 / 8,199 / 7,397 | 16,423 / 6,666 / 6,031 | −18.7% | 22,227 / 8,335 / 7,519 → 17,576 / 6,808 / 6,149 |

### Reusable exports

Unrestricted router modules retain support for dynamic tables. Demand-driven request creation and cancellation, import ordering and renderer subscriptions have a cost here. General data and SSR feature selections grew while routing-only exports stayed close to baseline.

| Feature selection | 0.6.2 | 0.6.3 | Gzip change |
|---|---:|---:|---:|
| React routing | 5,042 / 2,212 / 1,959 | 4,880 / 2,209 / 1,964 | −0.1% |
| React common data | 11,564 / 4,391 / 3,932 | 11,910 / 4,614 / 4,140 | +5.1% |
| React SSR features | 33,723 / 11,176 / 10,129 | 34,428 / 11,578 / 10,483 | +3.6% |
| Preact routing | 5,018 / 2,207 / 1,952 | 4,863 / 2,204 / 1,954 | −0.1% |
| Preact common data | 11,515 / 4,380 / 3,916 | 11,868 / 4,604 / 4,129 | +5.1% |
| Preact SSR features | 34,614 / 11,515 / 10,407 | 35,501 / 11,942 / 10,819 | +3.7% |

The complete React adapter changed from 6,575 to 6,788 gzip bytes and Preact from 7,196 to 7,455. See the [README size table](../../../../README.md#size-and-checks) for full export sets.

## Production browser

### Twenty-route apps

The [Chromium fixture](../../smoke/small-production.test.ts) builds real production entries with the renderer included, 20 dynamic page chunks, route CSS, persistent input and link navigation. Playwright serves built assets and simulates the data endpoint. The mixed variant also has a deferred client loader on a different page. The reference React plugin rejects a standalone build containing React, so the matched comparison uses Preact. Both current adapters run the same tests.

**Cold navigation.** Times in milliseconds run from the link click to the first DOM update containing the detail value. No prefetch. Both the JavaScript response for the detail route and its GET have 80 ms of added delay. The two can now overlap. Each result is the median of three runs of seven fresh document visits. This measures DOM availability before paint.

| Table | Preact before → after | Speedup | React now |
|---|---:|---:|---:|
| Server only | 171.7 → 85.5 | 2.01× | 85.3 |
| Mixed | 171.6 → 85.7 | 2.00× | 85.1 |

The ordinary smoke test holds the JavaScript response until the GET starts. It separately checks route styling, one PATCH, revalidation, redirects, the structured error boundary and retained draft text. The mixed variant checks that the deferred field remains a promise.

**Warm fetcher.** Microseconds per `fetcher.load` on the Preact server-backed page. Rows contain an ID, a title and a nested category. The decoded case reuses an object through a stubbed `json()` method. The second case creates a fresh `Response` from pre-serialized text on every call and reads it with `Response.json()`. Both check the last returned row and exclude network and rendering. Each result is the median of three medians of seven batches calibrated to at least 16 ms.

| Table | Rows | Already decoded | Speedup | Including response and JSON parsing | Speedup |
|---|---:|---:|---:|---:|---:|
| Server only | 1 | 11.13 → 9.86 | 1.13× | 17.58 → 16.41 | 1.07× |
| Server only | 100 | 30.08 → 9.57 | 3.14× | 61.52 → 36.13 | 1.70× |
| Server only | 1,000 | 203.13 → 8.98 | 22.62× | 445.31 → 214.84 | 2.07× |
| Server only | 5,000 | 1000.00 → 8.69 | 115.07× | 2043.75 → 953.13 | 2.14× |
| Mixed | 1 | 10.84 → 9.96 | 1.09× | 17.48 → 16.70 | 1.05× |
| Mixed | 100 | 29.88 → 8.89 | 3.36× | 61.33 → 34.96 | 1.75× |
| Mixed | 1,000 | 203.91 → 8.69 | 23.46× | 445.31 → 210.94 | 2.11× |
| Mixed | 5,000 | 1012.50 → 8.15 | 124.23× | 2043.75 → 925.00 | 2.21× |

Previously the client searched every nested object for deferred promises. JSON from the server cannot contain those promises. The build now skips that scan when it can identify the handler, even with a client loader elsewhere. The 124.23× result for 5,000 already decoded rows in the mixed app falls to 2.21× with response creation and parsing. A small response saves much less.

### Existing SSR examples

Medians from seven fresh Chromium contexts per page, 4× CPU slowdown, 80 ms latency and 400,000 bytes/s in each direction. Encoded JavaScript includes the framework and app. Times are milliseconds from navigation start except the last column. Enabled marks removal of `inert`. Counter success requires the displayed count to reach one after a real click. The small timing differences here do not show a consistent improvement in LCP or interaction latency.

| Page | Encoded JS bytes | TTFB | Document end | DOMContentLoaded | Enabled | LCP | Counter success | After click |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| React guide | 73,343 → 73,082 | 81 → 81 | 116 → 112 | 452 → 435 | 452 → 434 | 328 → 328 | — | — |
| React counter | 73,343 → 73,082 | 81 → 81 | 106 → 104 | 447 → 441 | 446 → 441 | — | 772 → 773 | 229 → 242 |
| Preact guide | 21,640 → 21,234 | 81 → 81 | 111 → 112 | 351 → 361 | 351 → 361 | 324 → 332 | — | — |
| Preact counter | 21,640 → 21,234 | 81 → 81 | 103 → 107 | 314 → 320 | 314 → 320 | — | 624 → 625 | 230 → 245 |

The table shows the first matched run. Across that run and two repeats of the optimized build, median time after the click ranged from 228 to 242 ms for React and 231 to 245 ms for Preact.
