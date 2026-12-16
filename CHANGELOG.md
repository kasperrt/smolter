# Changelog

## 0.6.3

### Performance

- Match small tables with a bounded pattern cache and a linear scan through 24 routes. Compare static paths directly and decode parameters only for successful candidates. Keep declaration order and live route edits.
- Create loader requests and cancellation signals on demand. Preserve eager form serialization, request-specific headers and cancellation. Avoid rebuilding a second request for server loader reads.
- Subscribe React and Preact links and data hooks to the values they use. Keep the application shell stable across page changes and retain cleanup of streamed Preact content.
- Generate smaller page imports for flat file routes. Start a separate server read alongside the page download on navigation. Actions still wait for a successful import. Skip recursive deferred-value inspection on routes with only server handlers, including in mixed apps.
- Omit unused root revalidation and count route files independently of colocated helpers. Use direct export bindings and share transport handlers in eager production builds. Deduplicate the example documentation catalogue.

In [matched local benchmarks](https://github.com/kasperrt/smolter/blob/v0.6.3/packages/integration-tests/tests/reproductions/small-route-performance.md) with 5 to 20 routes, mixed navigation ran 1.39–1.52× faster and loaders reading only params ran 3.11–3.78× faster than in 0.6.2. Across 90 React and Preact builds, the median gzip entry savings were 8.2% for eager apps, 7.0% for split apps with default hydration and 21.2% for client-only apps. These figures exclude the framework and lazy chunks. General-purpose data exports grew 5.1% gzip.

### Browser applications

- Support `mountApplication(routes, root, { hydrate: false })` for client-only rendering into an empty `#root`. Existing mounts keep document hydration enabled.
- Expose `lazyPage` and `PageModule` from the renderer’s `/lazy-route` entry and `requestRouteData` from `/client` for manual browser route tables.
- Allow React in React production builds while keeping checks for accidental server imports and React code in Preact builds.

## 0.6.2

### Security

- Exclude Vite versions affected by [CVE-2026-140097](https://github.com/vitejs/vite/security/advisories/GHSA-p4f5-76q4-ffq7) from the optional peer range. Applications using the plugin must update their own Vite dependency. The workspace already included the fix in 8.3.8 and now uses 8.4.3 for development, builds and packed consumer tests.
- Update pnpm from 11.8.0 to 12.29.0 to address a [lockfile verification bypass](https://github.com/pnpm/pnpm/security/advisories/GHSA-vhr2-359g-qgjm).

### Performance

- Index reused route tables with more than 16 entries by literal segment. Preserve first-match order, in-place edits, parameter decoding and wildcard behavior. The first lookup still uses a linear scan.
- Bind server handlers only as needed for each request. Share route definitions across requests while keeping credentials, abort signals, results and redirects isolated.
- Resolve ordinary JSON fields synchronously and wait for deferred values together. Skip the hydration reviver when the snapshot contains no possible markers.
- Avoid repeated scans when setting up nested routes. Reuse unchanged Vite transforms and the TypeScript project during development, and read route files in bounded batches.
- Restore production removal of unused discovery and transition code. Small applications can also omit the route index, hash history and deployment recovery. Keep support for dynamic mount options.
- Generate smaller lazy route imports and load example source tabs on demand. Ship compiled JavaScript and types on npm without duplicating the portable sources that JSR uses.

In [matched local benchmarks](https://github.com/kasperrt/smolter/blob/v0.6.2/packages/integration-tests/tests/reproductions/0.6.2-performance.md), repeated navigation was 1.2× faster with four routes and 152× faster with 32,768. The 256-route Vite build took 154 ms, down from 352 ms. Default one-page mounts used 20–21% less gzip JavaScript. Reusable routing exports grew by 270–276 gzip bytes to support the index. Browser interaction times were similar.

### Maintenance

- Update Preact to 11.3.0 and preact-render-to-string to 6.8.4.
- Update @vitejs/plugin-react to 6.3.1 and oxc-transform-react to 0.163.0. The React examples use a peer override for this tested compiler version.
- Update Vitest and its browser and coverage packages to 5.1.2, Playwright to 1.66.0, Biome to 2.6.11, @types/node to 26.6.12, @types/react to 19.3.4, Deno to 2.9.9 and Semgrep to 1.189.0.

## 0.6.1

### Security

- Update the workspace Terser dependency from 5.51.2 to 5.51.4 to fix CVE-2026-140012 (GHSA-6jpm-p5cq-9q44), which could include original source content in output source maps despite `includeSources: false`. The full workspace dependency audit reports no known vulnerabilities. Terser is build/test tooling and is not a runtime dependency shipped by Smolter; applications using their own Terser installation must update it separately.

## 0.6.0

### Routing and production builds

- React and Preact applications can discover protected routes on demand. Configure `routeDiscovery.protect` in Vite, pass the private manifest and an `authorize` callback to `createRequestHandler`, and pass `discover` to `mountApplication`. This works with deep links, navigation and prefetching for flat and nested routes. Call `router.resetDiscovery()` when permissions change.
- Protected routes are omitted from the public route table. Keep the discovery manifest, Vite build metadata and source maps private. Anyone with a static chunk URL can fetch it, so loaders and actions still need their own authorization checks.
- Use `prerenderPlugin` to generate HTML from a production SSR entry for an explicit list of paths. Redirects and non-HTML responses are skipped.
- Set `manifestMode: "version-only"` to expose only the deployment version. `manifestFile` supports custom names, including extensionless paths. The `namespace` option customizes data URLs, headers and hydration identifiers. Use the same namespace in the Vite build and in separately configured request handlers.

### Security and compatibility

- The Node adapter validates request targets and hosts, rejects text-decoded upload streams, and preserves cookies set by earlier middleware. Upload middleware must pass raw bytes for body-size enforcement. Mutation checks also validate the referring origin when the Origin header is absent.
- Navigation, forms, hash history and deployment recovery validate URL protocols and origins. SSR stops running loaders after the first redirect, and private responses override CDN cache directives.
- Hydration validates serialized errors and reserved markers. Custom bootstrap code should select the JSON script by both ID and type, using `script#smolter-data[type="application/json"]` with the default namespace.
- Build tooling enforces route-directory and server-module boundaries, validates prerender origins and output paths, and writes private manifests atomically with owner-only permissions. Route preload headers reject unsafe characters.

### Performance

- Hydration skips unnecessary JSON processing and starts matched route preloads synchronously. The SSR examples lazy-load guide content, compress responses and cache hashed assets. In matched cold Chromium runs on the getting-started guide, median transfer fell from 214 to 99 kB for React and from 159 to 47 kB for Preact.
- Vite removes discovery support from builds that omit it. In the README benchmarks without the Vite plugins, discovery added 154–160 bytes gzip to full application bundles during alpha.6.

### Prerelease history

| Version | Changes introduced |
| --- | --- |
| 0.6.0-alpha.1 | Custom namespaces and manifest names, faster SSR example loads, and request and hydration hardening |
| 0.6.0-alpha.2 | TypeScript scripts and fixtures, shared navigation types, and Vitest integration tests |
| 0.6.0-alpha.3 | Synchronized workspace versions, dependency updates, and SSR documentation |
| 0.6.0-alpha.4 | Retry for failed documentation site deployments |
| 0.6.0-alpha.5 | Prerendering, version-only deployment manifests, extensionless manifest paths, and leading underscores in namespaces |
| 0.6.0-alpha.6 | Authorized route discovery, safer build outputs and navigation, and isolated SSR example sessions |

## 0.5.6

### Features

- Departure handlers can call `commit({ crossDocument: ["handoff"] })` to opt the leaving document into a browser cross-document view transition. Smolter sets the outgoing transition types, removes the temporary opt-in on departure, and waits one animation frame so opt-in also works after a same-document fade finishes. `commit()` skips a browser transition; an empty array opts in without adding types. The destination must opt in through its initial HTML/CSS and configure its own incoming types. React and Preact share the implementation.

## 0.5.5

### Features

- Route `viewTransition` exports now also present departures from the document, not only arrivals. When navigation leaves the document — a configured `isDocumentHandoff`, a cross-origin `router.navigate`, or a `Link` to another application — Smolter calls the current page's `viewTransition`, falling back to its nearest nested layout. The new `next.leaving` flag is `true`, `next.url` is the destination and `next.path` is absent. `commit` performs the departure once, through `leaveDocument` when configured and `location.assign` otherwise. Pages without an export leave immediately, so exit transitions stay per-page. The destination document keeps presenting its entry through its first commit, where `previous.loaded` is `false`.

### Behavior changes

- Existing `viewTransition` handlers on the leaving page now also run for document departures and must call `commit`, or navigation does not happen. Handlers that only animate in-app navigation can check `next.leaving` and call `commit()` immediately. Ordinary external anchors that are not configured handoffs keep browser handling and do not reach the callback.

### Size

- Application bundles that use view transitions grow for the departure dispatch. Matched gzip sizes: React application +84 B, React lazy application +84 B, Preact application +80 B, Preact file-routed application +79 B. Routing-only and common data subsets are unchanged. File-route applications without `viewTransition` exports still remove transition dispatch at build time, including departures.

## 0.5.4

### Fixes

- Keep loaded page data on hash-only navigation in manually defined routers. Adding, changing or removing only the URL hash no longer reruns the page loader, matching file-routed and application routers. Navigating to the same URL, or to a new path or query, still loads. Nested layouts keep their existing hash-only reuse, now checked in the nested router itself.

### Performance

- Move hash-only revalidation handling out of the per-route `prepareRoutes` wrapper into the core router, so application routes no longer each carry a `shouldRevalidate` wrapper. Matched gzip sizes: React application −38 B, React lazy application −35 B, Preact application −40 B, Preact file-routed application −38 B. Adapter-only entries grow by 24–29 B for the manual-router hash fix; routing-only and common data subsets are unchanged.
- Share hash-history destination formatting between programmatic navigation and router updates.

### Maintenance

- Import `createStore` directly in the Preact router and remove the internal `createRootStore` alias, matching the React router.
- Build the prefetch-mode size fixtures with production JSX so measurements no longer include development source paths that varied between runs. Budgets are lowered by 50 B, the smallest removed JSX overhead.

## 0.5.3

### Security

- Preserve private/no-store caching on SSR root, route and action redirects, and when data handlers throw Responses. Prevent inherited Node/CDN cache directives from overriding the transport policy. Redirect destinations and cookies are preserved; explicit resource-route responses retain their caching contract.
- Define nested loader values as own data properties so a configured `__proto__` route ID cannot replace the value map’s prototype or introduce inherited values. This is local dictionary pollution, not global prototype pollution or demonstrated RCE.

### Maintenance

- Simplify HTTP error paths with early returns, remove redundant error normalization, and group document/root-data imports consistently.

## 0.5.2

### Security

- Keep route-data and SSR responses private when application metadata includes targeted CDN caching headers. Override existing `*-Cache-Control` and `Surrogate-Control` directives alongside `Cache-Control`, preventing public/max-age metadata from taking precedence over the framework’s private/no-store policy. Regression coverage includes both data dispatchers and React/Preact SSR. This hardens conditional cache disclosure; CDN rules that deliberately override origin headers remain a hosting responsibility.

- Prevent cross-origin form-field disclosure in browser data transport. Same-origin route URLs whose pathname starts with `//` now fail before fetch instead of being interpreted as another host. Transport requests also use `mode: "same-origin"`, preventing HTTP redirects from forwarding mutation bodies to another origin. React and Preact minified-browser regressions cover both paths, cross-origin redirects and successful local submissions. Explicit legacy data endpoints must stay on the page origin; use a same-origin proxy for remote APIs. This requires an application to accept an attacker-influenced matching route URL or an upstream cross-origin redirect; it is not evidence of server RCE.

- Contain malformed-target parser crashes in Vite development hosting. Guard Connect's public request entrypoint before its middleware parser; malformed URLs now receive a generic, non-cacheable 400 with a closed connection instead of terminating the process. Applies through `routerPlugin`/`fileRouter` and `applicationPlugins`, including middleware mode and server restarts. Unexpected failures still reach the host callback or server logger with a generic 500 response; no global exception handler or dependency fork is introduced. This protects Smolter-integrated development servers, not standalone Vite or a parent host that parses requests before Vite.

- Enforce the production browser boundary for `*.server.ts/js` modules outside `src/`, including raw imports. Previously a root-level or shared-directory server-marked module could be bundled into client JavaScript if accidentally imported. Both React and Preact application builds now reject it; SSR builds remain supported. This closes a conditional credential/source disclosure, not an arbitrary file-read or RCE exploit.

- Preserve every `Set-Cookie` header in the standalone Vite data transport. Previously only the final cookie survived, so a session-revocation cookie could be dropped when a response also updated another cookie. Reuse the shared streaming response writer instead of buffering and rewriting responses independently. This affects development transport; production Node hosting already uses the shared writer.

- Close a Vite server-export boundary bypass: destructured bindings and class declarations named `loader`/`action` are now rejected alongside ordinary inline handlers. Previously these forms could leave server-only implementation or embedded credentials in served browser modules. Named re-exports from separate server files remain supported; client-only destructuring is unchanged. This is a conditional source-disclosure issue when applications use these export forms, not evidence of remote code execution.

- Add blocking Semgrep code/workflow scans and a full-workspace pnpm audit to PR/main CI, with SARIF code-scanning results and retained audit artifacts. Pin GitHub Actions to commit SHAs and enable pnpm release-age, exotic-transitive-source and trust-downgrade protections. Scanners remain outside package dependencies.

- **Cookie compatibility:** preserve `Secure` and all other `Set-Cookie` attributes verbatim in the Node adapter, regardless of `NODE_ENV`. Previously an unset or non-production environment silently removed `Secure`, making an HTTPS session cookie eligible for plain HTTP. Applications own local cookie configuration; use local HTTPS when testing secure sessions. A Chromium regression uses synthetic cookies and an intercepted HTTPS origin to verify HTTP exclusion.

- Parse deferred settlement payloads as JSON instead of evaluating them as JavaScript object literals. A `__proto__` data key can no longer alter a queued value’s prototype or disappear during hydration. Keep script-closing text escaped; existing nonce and streaming behavior remain supported. A minified Chromium regression covers the queue before hydration and the final resolved data.

- Restore route and hydration errors without invoking property setters. A JSON `__proto__` key can no longer replace the revived Error prototype or bypass Error classification. Ordinary error data is retained. This is object-local prototype injection, not a demonstrated global prototype pollution or Critical exploit.

- Stop copying arbitrary Error properties into route-data responses and hydration snapshots. Transported errors retain name/message and explicit HTTP status/statusText/data, while request configs, credentials, causes, stacks and custom serialization hooks are excluded. Covers root, route and action failures, early/deferred hydration, and React/Preact static Scripts. Thrown non-Error objects remain failures instead of becoming successful loader data. Error messages and explicit public response data remain application-controlled and must not contain secrets. Consumers that relied on custom Error properties in the browser should move intentionally public fields into explicit route-error data or a Response payload.

- Anchor Node request targets to the HTTP request origin. Leading double slashes or backslashes cannot change the origin used for action authorization, closing a browser-reproduced bypass of the new mutation checks. Preserve route paths and queries.
- Reject executable `javascript:` destinations after URL normalization and deployment URL mapping, before React/Preact link rendering, document handoff or recovery-marker consumption. Mixed-case and embedded-tab/newline variants are covered. Normal HTTP(S), mail and telephone links remain supported. This prevents script execution when an application passes untrusted navigation targets; applications must still validate redirect destinations.
- Restrict Vite client-route transforms to discovered route files and enforce canonical route-directory and Vite filesystem permissions. Crafted module queries can no longer read protected environment files or files outside the route directory through this transform. This fixes a development-server disclosure; production static hosting is not affected by this path.
- Reject browser mutations whose Origin differs from the request URL origin, opaque/malformed origins, and requests marked cross-site. Apply the same policy to HTTP hosting, data dispatch and SSR document actions before application handlers run. Headerless non-browser clients remain supported; this does not replace authentication, authorization or application CSRF tokens. Reverse proxies must supply the correct public request URL through a trusted hosting configuration; forwarded headers are not trusted automatically.
- Return 405 with Allow for unsupported action methods, including OPTIONS, instead of executing mutations. Normalize GET/HEAD as read operations across both data dispatchers; HEAD cannot reach an action.
- **Upload compatibility:** bound Node and Vite request buffering to 1 MiB by default, including multipart overhead. Return 413 before application handlers run for oversized declared or chunked bodies; reject forbidden origins and methods before reading upload bytes. Set `maxBodySize` consistently on `createRequestHandler` and `applicationPlugins`/`routerPlugin` for intentionally larger uploads. Low-level `webRequest` accepts the limit as its fourth argument and throws a Response for rejection. Direct Web Request integrations and hosting still own request-time, rate, concurrency and decompression limits.

### Code maintenance

- Unify the feature calculator and Smolter routing/data table rows around the same production Vite measurements. Optional features start unchecked; the default data selection matches the data row. Verify both frameworks against displayed table cells in the hosted-site browser check. Complete-entry bundles and competitor snapshots remain clearly labeled with their measurement methods.

- Replace cross-package source-path imports in tests and streaming fixtures with declared workspace exports. Move the Vite browser-boundary unit test into its owning package. Keep React and Preact entrypoints separate; no new public npm exports or dependencies.

## 0.5.1

Stable release of the nested-layout and route-owned presentation work tested in 0.4.12-beta.1–beta.4, plus build-time removal of unused transition dispatch.

### Routing and presentation

- Add optional React and Preact nested client routing through `/react/nested` and `/preact/nested`. Shared layouts retain state and focus; loaders, actions, fetchers, errors and `shouldRevalidate` belong to their route. `router.revalidate({ route: id })` refreshes only the selected owner(s), while respecting their revalidation vetoes.
- Infer nested ownership from file routes. The generated virtual module selects nested routing only when actual parent/child route modules exist; flat applications do not include the nested engine. Nested SSR is not supported by this release.
- Keep loader-free parent layouts mounted while child loaders show their own `HydrateFallback`.
- **Presentation compatibility:** replace the previous `NavigateOptions.viewTransition` boolean (including stable 0.4.11) with a page or layout export, `viewTransition(commit, previous, next)`. The destination page takes precedence over its nearest layout. Smolter does not start browser transitions or select animations. Consumers own browser support, reduced motion, CSS, image readiness and animation errors. Call `commit()` to apply the destination; stale/repeated commits are ignored. The callback return value is not awaited.
- Vite removes transition selection and lazy dispatch when analyzed file-route applications do not use them. Manual factories, opaque references and computed writes retain support conservatively. Builds without Smolter’s Vite plugin keep transition support. This does not remove route retention, recovery ownership or normal scroll restoration.
- Add real-scroll React/Preact regressions alongside the existing hash and `preventScrollReset` checks. Page-owned scroll animations should clean up in a layout effect before paint; passive cleanup can run after a router reset. No router workaround for consumer animation lifetimes is introduced.

### Tooling and serving

- Preserve root/route response headers in SSR, including errors, while removing obsolete content length/encoding metadata.
- Harden example static asset serving against hidden files and symlink escapes.
- Remove the separate TypeScript 6 compiler alias; retain the TypeScript 7 analyzer introduced in beta.1. It uses TypeScript’s unstable build-only API and stays out of browser bundles.
- Publish catalog-resolved packages and centralize development dependencies. Keep competitor measurements as labeled documentation snapshots rather than installed router dependencies.
- Update guides, API references and generated size measurements. Reuse package builds in CI without weakening browser, package, coverage or size gates.

## 0.4.12-beta.4

- Keep loader-free nested layouts mounted while children load, so child hydration skeletons are not hidden by an unrelated layout fallback. Preserve layout input and focus through settlement in React and Preact.
- Remove automatic document transitions and the `viewTransition` boolean options from both adapters. Consumers own presentation through a route-module `viewTransition(commit, previous, next)` export. The destination page wins, falling back to its nearest nested layout. The synchronous commit ignores stale and repeated calls; lazy file routes retain the export. Smolter no longer chooses animations, reduced-motion policy or component-based transition rules. Consumers using the boolean must move that policy into their own callback.

## 0.4.12-beta.3

- Publish the pnpm-packed npm artifact so workspace catalog dependencies resolve to installable versions. Beta.2 incorrectly published `typescript: "catalog:"`; consumers should use beta.3. Runtime behavior is unchanged.

## 0.4.12-beta.2

- Add optional React and Preact nested routing for client-only applications, using the existing data router. Preserve layout state and focus, scope forms/fetchers to their owning route, and support exclusive parent revalidation with per-layout shouldRevalidate vetoes.
- Infer parent/index/pathless relationships from flat route filenames in the application Vite plugin. Keep flat builds on their existing entrypoints and recognize nested Link imports in prefetch analysis.
- Preserve root and route HTTP response metadata during document rendering, including error response headers. Strip obsolete content lengths/encodings from rendered HTML.

## 0.4.12-beta.1

- Reuse package builds within CI jobs, avoid repeating independent browser fixtures in manual-route checks, and overlap docs size compression without changing measurements.
- Harden both example SSR asset servers against hidden files and symlink escapes; add raw-HTTP traversal and Vite secret-file regression tests. The core SSR adapter dispatches routes and does not serve arbitrary files.
- Move package tests and framework development dependencies into their owning packages, with cross-package suites in a private integration-test workspace.
- Update development tools to current compatible stable releases and refresh comparison measurements for React Router 8.5.1, wouter 3.13.0 and wouter-preact 3.13.0.
- Replace the separate TypeScript 6 compiler alias with pinned TypeScript 7.0.2 native analysis. Retain typed prefetch selection, imported/JSDoc type tracking and HMR; close the compiler after each analysis. This explicitly uses TypeScript’s unstable API without adding compiler code to browser bundles.
- Remove installed competitor routers and retain versioned reference size measurements for the documentation site. Run size generation only for hosted docs, keep React Compiler tooling in the React examples, centralize development versions and declare internal adapter renderers as peers. Preserve browser runtime dependencies and size gates.

## 0.4.11

- Update the documentation site, examples and development validation to Preact 11.1.1 and preact-render-to-string 6.8.2. Update JSR dependency imports to the same versions.
- Validate packed consumers against both the existing minimum Preact 11.0.1 / renderer 6.8.1 and the new versions. npm peer minimums and public APIs remain unchanged; npm consumers select their Preact versions independently.

## 0.4.10

- Inspect directly imported JSX links before expensive prefetch type inference. When those links already require every capability, skip the remaining expression analysis; otherwise retain the complete alias, wrapper and dynamic-spread checks. Continue watching all source dependencies for HMR. This build-only optimization changes no public API or browser runtime.
- Avoid parsing documentation-only TypeScript comments and enumerating discarded tsconfig include lists during prefetch analysis. Preserve JavaScript JSDoc types, inherited compiler options, the complete type graph and watched dependencies. Add regressions for JSDoc imports and dynamically supplied Link components.

## 0.4.9

- Reduce prefetch capability analysis work during Vite builds. Reject irrelevant syntax before requesting TypeScript types and stop semantic traversal once every capability must be retained, while continuing to track source dependencies for HMR. Preserve aliased components, typed spreads and conservative handling of dynamic usage.
- Add React/Preact regressions for resolved aliases, re-exports, typed wrappers and later watched dependencies, plus development capability updates when source files are added or removed. Public APIs, browser bundles and application configuration are unchanged.

## 0.4.8

- Reduce duplicated prefetch, submission and adapter bookkeeping while preserving cancellation, consume-once reads, mutation invalidation and React/Preact behavior. Keep excluded prefetch capabilities removable from browser builds.
- Share scroll history with the existing navigation store and avoid route-component lookups when view transitions are disabled or unavailable. Retain Preact root updates required for streamed Suspense cleanup.
- Let previously created fetchers notify the currently installed deployment watcher when submissions finish. A replaced watcher can recover its eligible destination after protected work settles; stale cleanup cannot discard the new watcher.
- Preserve externally managed React document classes across subsequent application renders. Keep hydration, input state, root errors and deferred promise values covered by regressions.
- Start guarded mutation work in call order so an earlier page action cannot redirect over newer navigation. Preserve cancellation before speculative loader execution.
- Release redirecting fetchers from submission state when destination loading or root refresh rejects, then surface the original failure without replaying the mutation.
- Preserve error-element attributes, including alert roles, ARIA metadata and styles, when Preact resumes a rejected streamed Suspense boundary. Mount the replacement error UI before paint while retaining the surrounding shell and input state.

## 0.4.7

- Cancel unread response bodies when the Node destination has already closed or ended, preventing ERR_STREAM_UNABLE_TO_PIPE after a client disconnects during rendering.
- Treat clean downstream disconnects during streaming as cancellation while preserving genuine renderer, source, destination and body-cancellation failures for error handling. Abort Web Request signals even when the destination closed before request conversion.
- Check the newest available releases of Node 22, 24 and 26 with stable major-version job names. Coverage, browser, documentation and publication jobs use the newest Node 26 release without a patch-version pin; consumer runtime requirements are unchanged.
- Add gated HTTP disconnect/error regressions and deterministic nested-stream ownership tests. Document the Node adapter cancellation contract. Browser bundle sizes are unchanged.

## 0.4.6

[Validation and matched bundle sizes](reports/0.4.6.md).

- Preserve nested clientLoader promises in React and Preact applications instead of resolving them before committing navigation. Top-level required work still blocks; optional data renders through Await or use/Suspense. Promise identity is retained for revalidation, fetchers and prefetch reuse.
- Observe deferred rejections without replacing promises so abandoned or speculative values do not create unhandled rejections; mounted boundaries still receive the original failure.
- Transfer consumed prefetch cancellation to its navigation, allowing signal-aware optional requests to abort when their owner leaves.
- Keep server JSON transport, action-result normalization and the 8-second SSR hydration deadline unchanged. Client-created promises have no automatic Smolter deadline.
- Document deferred loader rendering, rejection, cancellation and cache behavior; add production-built React/Preact acceptance tests.

## 0.4.5

**Compatibility: initial deferred data now has an 8-second total budget, reduced from 30 seconds.** This applies to React and Preact hydration. If initial data intentionally takes longer, pass `mountApplication(routes, root, { deferredTimeout: 30_000 })` (or another explicit budget). Settlements do not restart the deadline. This bounds silent stream interruptions; it is not immediate disconnect detection or a performance improvement.

This release promotes the tested 0.4.5-beta.7 implementation without runtime or dependency changes.

- Add viewport and loader-data prefetching to both adapters through `prefetch="viewport"` and `prefetchData`. Smolter’s Vite plugin omits unused intent, viewport and data capabilities, retaining possible capabilities for dynamic spreads. Bounded speculative reads are invalidated by mutations, revalidation and disposal.
- Use route-local `.__smolter` data URLs by default while retaining explicitly configured scoped endpoints. Generate granular route/dependency fingerprints and support an explicit compatibility key for independently changed server contracts.
- Keep routine deployment checks off the navigation and history critical path. Recover missing action-redirect chunks after protected work finishes, without mutation replay or duplicate root refresh. Retain the usable view during successful built-in recovery and show genuine failures when recovery is unavailable.
- Support TypeScript 7 consumers with Smolter-owned stable compiler-API tooling that stays out of browser bundles. Improve lazy-import retry, submission cleanup and bounded route-pattern reuse.
- Prevent abandoned Preact streamed content and nested errors from appearing after navigation. Preserve boundary structure, shared components, root controls and Await identity during revalidation.
- Update guides, API reference and matched bundle measurements. Consumer validation reported both streaming reproductions fixed and recovery intact; this is not blanket browser/device, offline or CDN sign-off. See the [streaming report](https://github.com/kasperrt/smolter/blob/main/reports/0.4.5-beta.7.md) for reproduction details and raw/gzip/Brotli sizes.

## 0.4.5-beta.7

- Prevent late Preact Suspense islands from restoring abandoned route content. Claim stream targets within inert outlet anchors during hydration while retaining Preact’s boundary structure, then remove abandoned markers on component changes, including later nested markers. Preserve shared components and persistent root boundaries.
- Keep Await component identity stable when a pending promise becomes resolved data, including root revalidation during streaming.
- Reduce the default initial deferred-data deadline from 30 seconds to 8 seconds so silent document interruptions reach failure UI within a bounded interval. Longer explicit deferredTimeout budgets remain supported; this is timeout handling, not immediate transport failure detection.
- Add production regressions for outer Suspense, delayed island animation frames, root revalidation, and default-budget response destruction. See the [reproduction and size report](https://github.com/kasperrt/smolter/blob/main/reports/0.4.5-beta.7.md).

## 0.4.5-beta.6

- Replace promise chains with guarded async/await across runtime, tooling and fixtures while preserving rejected responses, deferred errors and cleanup. Enforce async syntax, explicit types and contiguous blocks during lint.
- Release speculative-read mutation protection even when a submission throws synchronously.
- Render Preact application document content when the optional root module is absent, matching React. Remove redundant internal Preact hydration/root-data forwarding modules.
- Reuse up to 256 parsed route patterns without caching modules, params or loader results. Preserve first-match ordering and changed route paths. Repeated navigation is faster in matched local API benchmarks; first-seen pattern churn pays cache insertion overhead.
- Consolidate speculative-read settlement bookkeeping and retain lazy-route retry cleanup across both import and module-preparation failures.

- Consolidate response normalization and deferred settlement branches without changing supported results or rejection handling. See [audit and matched measurements](https://github.com/kasperrt/smolter/blob/main/reports/0.4.5-beta.6.md) for all five audit and eight optimization passes, byte deltas and timing limitations.

## 0.4.5-beta.5

- Keep the previous usable React/Preact application view while a failed chunk is being checked for deployment recovery. Successful document recovery no longer briefly commits the route error boundary.
- Release genuine errors when confirmation fails, the manifest is unchanged, recovery is unavailable or a custom reload callback returns. Preserve submission ownership and redirect recovery without delaying ordinary navigation.
- Allow locally validated beta releases directly from current main, retaining main CI and stable-release PR requirements.

## 0.4.5-beta.4

- Recover a missing action-redirect destination chunk after tracked submissions and root revalidation finish. Keep the original destination, query and hash without replaying the mutation or refreshing root data twice.
- Invalidate queued recovery when newer navigation, history, mutation or watcher cleanup supersedes it. Other pending tracked fetchers continue to prevent document recovery.
- Add rejected-promise and production missing-chunk regressions with fast and delayed manifest responses. Ordinary navigation remains nonblocking.

## 0.4.5-beta.3

- Publish npm independently of JSR registry queues, retaining JSR validation in CI and npm prerelease/provenance checks.

- Keep deployment manifest requests off the navigation and Back/Forward critical path. Routine checks run in the background; confirmed changes apply on the next eligible navigation, without reloading a successfully rendered page when a late response arrives.
- Reuse completed routine checks, including failed checks, for 30 seconds by default. Missing-chunk recovery bypasses the interval and refreshes an older in-flight result when necessary; concurrent recovery callers share the fresh request.
- Use safeWrapAsync for deployment cleanup and submission failure propagation; remove promise chains and catch/finally paths from the deployment fixture and runtime.
- Preserve destination fingerprints, query/hash/base paths, mutation protection and one-reload safeguards. Add production coverage for a held manifest request, persistent input and subsequent deployment recovery.

## 0.4.5-beta.2

- Fix Vite production builds in TypeScript 7 consumers by declaring the compiler API used for prefetch analysis as Smolter's own pinned, separately named `typescript-compiler` build-time dependency instead of an unconstrained consumer peer. Application TypeScript versions remain independent; no compiler enters browser output.
- Upgrade Smolter compilation and typechecking to TypeScript 7.0.2. Analysis and documentation tooling use the stable TypeScript 6 compiler API; no experimental TypeScript APIs are used.
- Add packed-package React 18/19 and Preact consumer builds with TypeScript 7.0.2, checking browser/SSR output, disabled prefetch, viewport/data selection, and conservative union spreads.
- Clarify compiler ownership in the README and prefetch guides. Browser implementations and size budgets are unchanged.

## 0.4.5-beta.1

- Use route-local `.__smolter` data URLs by default, with shared dev/production validation and explicit legacy endpoint compatibility.
- Generate deterministic deployment identities and dependency fingerprints for lazy file routes; avoid unrelated-route reloads, cache routine checks briefly, and force fresh missing-chunk recovery. Server-only contract changes support an explicit compatibility key.


- Infer intent, viewport and data prefetch capabilities in the Vite plugin from typed JSX and spreads. Keep the string-based Link API identical in React and Preact; omit unused implementations without capability imports. Unions and opaque inputs retain all possible capabilities. Refresh client and SSR capability selection during development. TypeScript is an optional build-only peer required by the Vite plugin.
- Select supported browser exports in generated lazy file-route imports so unrelated exports can be removed without disabling CSS or module side effects.
- Publish this prerelease under npm `beta`, never `latest`; JSR remains the first publication gate.
- Add opt-in viewport code/data prefetching to React and Preact links. Reuse bounded, router-local speculative loader results on navigation; invalidate on mutations, revalidation and disposal. Keep existing links intent/code-only by default.

## 0.4.4

- Remove the separate `/react/data` resource router. Both main adapters provide route data, forms, submissions and independent fetchers through `createDataRouter`; migrate ResourceProvider/Resource hooks to RouterProvider and the main data hooks. The old pathless resource store and tuple fetcher API are removed, not aliased to incompatible signatures.

- Complete React routing-hook parity: navigation/submission state, URL/search/history helpers, route errors, root data and route-ID data. Add React RouterApplication and match Preact loader/fetcher type inference.
- Support React application SSR and hydration, document helpers, lazy routes and application Vite middleware. React DOM 19+ powers integrated documents; routing hooks and manual loadRouter SSR retain React 18 support. Share transport, root revalidation, hash history, hydration payloads and server orchestration across renderers.
- Export renderer-independent dispatchRoute from both server entries. Preserve scoped endpoints, private caching, redirects, cancellation and mutation ownership.
- Add React link intent prefetching, structured/GET fetcher submissions and real NavLink pending state in both adapters. Report pending destinations under plain providers as well as retained application views.
- Update compatibility badges, guides, package-isolation checks and bundle tables. Verify React production early hydration, persistent input, root refresh, CSP and abandoned deferred boundaries.

## 0.4.3

- Prefetch individual guide articles on pointer, keyboard and touch intent. Keep the shared header, sidebar and current article visible during cold guide navigation; show a quiet pending status without replacing the layout. Link the header directly to the canonical Getting started guide.
- Publish compact React/Preact and SSR compatibility indicators in guide navigation and detailed support information on each page.
- Document every public JSR entrypoint and exported symbol. Validate the generated documentation before publishing, preserving JSR-before-npm release ordering.

- Add React `Outlet`, `useMatches` and `useOutletContext`; allow Preact matches under a plain RouterProvider. Show renderer and SSR compatibility in documentation navigation and on each page. Integrated document/early-hydration APIs remain Preact-only.

- Remove the public `safeWrapAsync` utility; retain it internally for router and server error handling. Existing consumers of this export must provide their own error handling. `useMatches` and `useOutletContext` remain public Preact APIs.

## 0.4.2

- Add integrated `Await fallback` for early hydration: pending and resolved content belongs to the mounted component, so navigation, root revalidation and late settlement cannot leave abandoned content behind. Migrate early-hydrated deferred sections from outer Preact `Suspense` to this prop, including root sections. Native Preact streamed Suspense remains unsupported for this ownership contract; it is not patched. Ordinary non-early SSR still streams resolved HTML.
- Preserve deployment recovery ownership across overlapping page/fetcher submissions and watcher replacement, including old cleanup calls. Mutations are not replayed and pending submissions continue to prevent recovery reloads.
- Bound initial deferred-data hydration with one total deadline (30 seconds by default); validate integer millisecond budgets, reject outstanding promises on expiry and clear lifecycle state on disposal. This is not an inactivity timer or an immediate network-disconnect detector.
- Support literal dots in flat route filenames and folders: `robots[.]txt` maps to `/robots.txt`. Generated file routes reject `id` and `routePath` overrides; derive identity from their filename and use their path for targeted revalidation. Manually defined route arrays retain explicit identities.
- Keep the thirteen-case ownership matrix, streaming/CSP/head-preservation checks, scoped transports, deployment recovery and route HMR as production regression gates. Preserve the native Preact diagnostic separately; passing Smolter tests do not claim native Preact or Vibes/device parity.

## 0.4.1

- Invalidate pending deployment recovery when an independent fetcher submits. Prevent recovery reloads while any tracked fetcher submission is pending, without blocking ordinary client navigation. Install the watcher before creating fetchers; mountApplication already does this.
- Add regressions for two fetcher mutations completing before an older manifest check, overlapping pending submissions, unused recovery markers, later recovery, and watcher cleanup. These deterministic tests do not establish the complete streaming/offline browser matrix.
- Clarify that root stylesheet URL imports rely on rendered stylesheet links and are outside route CSS discovery. Empty route styles arrays are expected in that setup; explicit host preload hints should be justified by measurements.

## 0.4.0

- Add opt-in `earlyHydration: true` to Preact `renderApplication`: hydrate the shell before optional nested loader promises settle, using Preact Suspense and independently streamed values/errors. Default hydration timing is unchanged.
- Preserve shared promise identity, nonce-aware script serialization and the renderer's streaming container. Reject unfinished values when the document stream ends or the router is disposed; cancel server readers on disconnect.
- Add production regressions for interaction and input retention during a 1,500 ms delay, independent deferred boundaries, rejection, one-time mutation, navigation before settlement, injected head nodes and CSP nonces. These are fixture results, not Vibes performance or device sign-off.
- Include matched-route CSS in generated asset manifests and stylesheet preload hints using Vite’s anonymous CORS mode. Verify cross-origin preload reuse in Chromium. Keep transitive JavaScript dependencies discoverable and optional dynamic imports lazy. Preload hints do not apply styles or imply a measured latency improvement.
- Update SSR and loading documentation, including removal of stale claims that the Express adapter buffers responses.

## 0.3.5

- Preserve explicitly unmanaged head elements marked data-smolter-preserve during Preact document hydration, without matching them to application-owned nodes.
- Test injected script/meta preservation, one-time script execution, styling and subsequent navigation.
- Add interaction-before/after-deferred-completion assertions and document that streaming does not provide progressive hydration.
- Fix route asset manifests incorrectly including external module specifiers as preload file URLs; retain transitive emitted chunks and leave optional dynamic imports lazy. No general request-count or latency improvement is claimed.

## 0.3.4

- Cancel stale deployment checks when newer Back/Forward operations return to the current route, including hash changes.
- Recover missing action-redirect chunks at the committed destination, preserving query/hash and avoiding mutation replay.
- Invalidate pending chunk recovery when a mutation starts; validate recovery ownership before claiming the reload marker.
- Expand production-browser coverage for scoped application paths, separate CDN asset/manifest origins, overlapping navigation, Chromium offline/online recovery and history races. Manual and file-route HMR remain covered.

## 0.3.3

- Ignore idle intent-prefetch chunk failures in deployment recovery so the next click retains its destination and reload marker.
- Keep active-navigation chunk recovery and latest-navigation wins behavior, with unit and production-browser regressions.

## 0.3.2

- Configure transport endpoints consistently across browser handlers, file routes, Express and development middleware for multiple apps sharing one origin.
- Refresh root data after action redirects, preserve redirect cookies and synchronize hash-history redirects.
- Recover missing initial route chunks when deployment metadata is passed to mountApplication.
- Stream Preact SSR with concurrent root/route loading, deferred data, root error boundaries and disconnect cleanup. Hydration begins after the document stream completes; requires preact-render-to-string >=6.8.1.
- Enforce private, no-store on route-data responses, including errors and mutations.
- Expose loader execution reason for explicit navigation/revalidation handling.
- Add regression coverage, production streaming browser tests and updated API documentation.

## 0.3.1

- Refresh browser and SSR file-route discovery on additions, renames and removals; preserve normal Vite HMR for colocated helpers and components.

- Add optional production deployment manifests through `deploymentPlugin` for both React and Preact Vite integrations.
- Add `watchDeployment` to both client entrypoints: check before navigation and Back/Forward, recover stale Vite chunks after confirmed build changes, and preserve the requested URL.
- Skip hash-only links, development builds and SSR; bound failed checks and prevent repeated reloads. Keep routing-only bundles unchanged.
- Document production cache headers, CDN/application-specific manifest paths, unsaved state and rollout limitations.

## 0.3.0

### Migration from 0.2.0

- **Breaking:** use `createDataRouter` for loaders, actions, fetchers and revalidation. `createRouter` now creates a navigation-only router. Framework imports remain `@kasperrt/smolter/react` and `@kasperrt/smolter/preact`.
- **Breaking:** the Preact adapter requires Preact 11.0.1 or newer.
- Optional Preact application helpers use explicit `/preact/client`, `/preact/document`, `/preact/lazy-route` and `/preact/server` entry points. Server code and Vite tooling remain outside browser bundles.

### Added

- Navigation-only engines that tree-shake out data handling: 1,245 B React and 1,405 B Preact gzip with the documented routing subset.
- Preact application SSR and hydration, lazy flat routes, retained route content while loading, prefetching, and controlled view transitions.
- Express-compatible request/response helpers and documented Vite virtual-module and entry-file contracts.
- Route-targeted revalidation, including explicitly configured root data, and independent fetcher reads.
- Optional React resource hooks through `/react/data`.
- Detailed guides for routing, handlers, forms, fetchers, SSR, Express, bundle sizes and every public export.

### Fixed and improved

- Serialize Preact fetcher GET submissions into the destination query without navigating or invoking an action.
- Share form submission and navigation interception logic between adapters.
- Preserve cancellation, error hydration and stable data during navigation and revalidation.
- Separate example handler and boundary files; use route-appropriate loading placeholders.
- Build the publishable package and site through Vite with preserved module boundaries, production smoke tests and 100% implementation line coverage.
- Generate honest size comparisons for routing-only, data, transport and application entry points.

## 0.2.0

- Breaking: choose `@kasperrt/smolter/react` or `@kasperrt/smolter/preact` for routing APIs and types.
- Move optional transport, SSR, and build tools under the selected renderer’s `/client`, `/server`, and `/vite` subpaths. Remove root and top-level core/client/server/files/vite exports.
- Keep browser-safe helpers in `@kasperrt/smolter/utils`.
- Verify unused exports and server/build modules are removed from browser bundles.

## 0.0.1

- First stable release of `@kasperrt/smolter` for React and Preact.
- Typed loaders, actions, client handlers, fetchers, and controlled revalidation.
- Manual and flat file routes, server transport, SSR, and hydration.
- Tokenless npm and JSR publishing through tested GitHub Actions.

## 0.0.1-rc.2

- Use `@kasperrt/smolter` explicitly in every public import and generated route module.
- Remove the unscoped install alias from examples and documentation.

## 0.0.1-rc.1

- Typed React and Preact routing with loaders, actions, and independent fetchers.
- Server handlers with optional clientLoader and clientAction call-through.
- Manual route tables and optional flat file routing.
- Server rendering, hydration, and controlled loader revalidation.
- Four standalone examples and shared UI.
