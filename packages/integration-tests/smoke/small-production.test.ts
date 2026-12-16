import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { expect } from "vitest";
import { deferred } from "../../../tooling/test/deferred.ts";
import { test } from "../tests/helpers/browser.ts";
import { measureFirstRead, transportTimings } from "./browser-timings.ts";

const benchmark = process.env.SMOLTER_BENCHMARK;
const comparison = benchmark && process.env.SMOLTER_BENCHMARK_DIST;
const builds = [
  { framework: "react", dist: "dist", reference: false },
  { framework: "preact", dist: "dist", reference: false },
];
// The older React application plugin rejects React itself in browser output.
if (comparison)
  builds.push({ framework: "preact", dist: comparison, reference: true });

// Serve the actual entry, split chunks and CSS in memory. Only the transport
// responses are simulated. Both builds exercise the distributed Vite plugin.
for (const { framework, dist, reference, mixed } of builds.flatMap((build) =>
  [false, true].map((mixed) => ({ ...build, mixed })),
)) {
  const name = `${framework}${reference ? " reference" : ""}${mixed ? " mixed" : ""}`;
  test(`${name} client-only file routes keep transport, CSS and the persistent shell`, async ({
    page,
    onTestFinished,
  }) => {
    const root = await mkdtemp(resolve(".generated/small-app-"));
    onTestFinished(() => rm(root, { recursive: true, force: true }));
    const source = join(root, "src");
    const routes = join(source, "routes");
    await mkdir(routes, { recursive: true });
    const api = `@kasperrt/smolter/${framework}`;
    const {
      applicationPlugins,
    }: typeof import("@kasperrt/smolter/react/vite") = await import(
      pathToFileURL(resolve(dist, `vite/${framework}.js`)).href
    );
    await writeFile(
      join(root, "tsconfig.json"),
      '{"compilerOptions":{"strict":true}}',
    );
    await writeFile(
      join(source, "entry.ts"),
      `
      import routes from "virtual:smolter/routes";
      import { mountApplication } from "${api}/client";
      import { Link, Outlet, useRouteError } from "${api}";
      import { createElement as h } from "${framework}";
      function App() {
        return h("main", null,
          h("input", { "aria-label": "Draft" }),
          h(Link, { to: "/item/1?q=one", prefetch: "none" }, "Read"),
          h(Link, { to: "/item/2" }, "Redirect"),
          h(Link, { to: "/item/3" }, "Fail"),
          h("article", null, h(Outlet)));
      }
      function ErrorBoundary() {
        const error = useRouteError();
        return error.status + " " + error.message + " " + error.data.id;
      }
      function Layout({ children }) { return children; }
      const app = mountApplication(routes, { default: App, Layout, ErrorBoundary }, { hydrate: false });
      ${benchmark ? "globalThis.app = await app;" : ""}`,
    );
    await writeFile(
      join(source, "data.ts"),
      'export const loader = () => "SERVER_ONLY"; export const action = loader;',
    );
    await writeFile(
      join(source, "item.css"),
      "output { color: rgb(24, 48, 72) }",
    );
    await writeFile(
      join(routes, "_index.ts"),
      'export default function Home() {return "Home"}',
    );
    await writeFile(
      join(routes, "item.$id.ts"),
      `
      import "../item.css";
      import { useRouter, useLoaderData } from "${api}";
      import { createElement as h } from "${framework}";
      export {loader,action} from "../data.ts";
      export default function Detail() {
        const router = useRouter();
        const data = useLoaderData();
        function save() {
          const body = new FormData();
          body.set("title", "New title");
          void router.submit("/item/1?q=one", body, {method:"PATCH"});
        }
        return h("section", null, h("output", null, data.title),
          h("button", {onClick:save}, "Save"));
      }`,
    );
    for (let i = 2; i < 20; i++)
      await writeFile(
        join(routes, `section-${i}.ts`),
        mixed && i === 19
          ? `import { useLoaderData } from "${api}";
             export const clientLoader = () => ({ title: "Section 19", later: Promise.resolve("more") });
             export default function Page() {
               const data = useLoaderData();
               return data?.later instanceof Promise ? data.title : "Lost deferred value";
             }`
          : `export default function Page() {return "Section ${i}"}`,
      );
    const endpoint = framework === "preact" ? "/api/route" : undefined;
    const result = await build({
      configFile: false,
      root,
      logLevel: "silent",
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      plugins: applicationPlugins({ ssr: false, dataEndpoint: endpoint }),
      resolve: {
        alias: ["client", "lazy-route", ""].map((name) => ({
          find: api + (name ? `/${name}` : ""),
          replacement: resolve(dist, `${framework}/${name || "index"}.js`),
        })),
      },
      build: {
        write: false,
        rolldownOptions: { input: join(source, "entry.ts") },
      },
    });
    const built = Array.isArray(result) ? result[0] : result;
    if (!("output" in built)) throw Error("Missing browser bundle");
    const entry = built.output.find(
      (item) => item.type === "chunk" && item.isEntry,
    )!;
    const chunks = built.output.filter((item) => item.type === "chunk");
    expect(
      chunks.some((chunk) =>
        Object.keys(chunk.modules).some((id) => id.endsWith(".development.js")),
      ),
    ).toBe(false);
    expect(chunks.filter((item) => item.isDynamicEntry)).toHaveLength(20);
    const detail = chunks.find((item) =>
      item.facadeModuleId?.includes("/item.$id.ts"),
    );
    expect(detail?.isDynamicEntry).toBe(true);
    expect(chunks.map((item) => item.code).join("")).not.toContain(
      "SERVER_ONLY",
    );
    const modules = chunks.flatMap((chunk) =>
      Object.entries(chunk.modules)
        .filter(([, module]) => module.renderedLength)
        .map(([id]) => id),
    );
    if (!reference)
      for (const name of ["resolve", "route-index", "hydration", "root-data"])
        expect(
          modules.some((id) => id.endsWith(`/${name}.js`)),
          name,
        ).toBe(mixed && name === "resolve");
    const errors: string[] = [];
    const writes: string[] = [];
    const requests: string[] = [];
    const reading = deferred<void>();
    onTestFinished(() => reading.resolve(undefined));
    const visits = benchmark ? 7 : 1;
    let chunksRequested = 0;
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("https://small.test/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === "/")
        return route.fulfill({
          contentType: "text/html",
          body: `<div id="root"></div><script id="smolter-data" type="application/json">${reference ? "" : "invalid"}</script><script type="module" src="/${entry.fileName}"></script>`,
        });
      const asset = built.output.find(
        (item) => `/${item.fileName}` === url.pathname,
      );
      if (asset === detail) {
        chunksRequested++;
        // Hold the JS until the data request starts. A serial waterfall
        // would stall here. In benchmark mode both requests cost 80 ms.
        if (!benchmark) await reading.promise;
        if (benchmark) await delay(80);
      }
      if (asset?.type === "chunk")
        return route.fulfill({
          contentType: "text/javascript",
          body: asset.code,
        });
      if (asset?.type === "asset" && typeof asset.source === "string")
        return route.fulfill({ contentType: "text/css", body: asset.source });
      if (
        endpoint
          ? url.pathname !== endpoint
          : !url.pathname.endsWith(".__smolter")
      )
        return route.fulfill({ status: 404 });
      const target = endpoint
        ? url.searchParams.get("url")
        : url.pathname.slice(0, -".__smolter".length) + url.search;
      requests.push(`${request.method()} ${target}`);
      if (
        target === "/item/1?q=one" &&
        !writes.length &&
        request.method() === "GET"
      ) {
        reading.resolve(undefined);
        if (benchmark) await delay(80);
      }
      if (request.method() === "PATCH") writes.push(request.postData() ?? "");
      if (target === "/item/2")
        return route.fulfill({
          json: null,
          headers: { "X-smolter-Redirect": "/section-19" },
        });
      if (target === "/item/3")
        return route.fulfill({
          json: {
            __routeError: { message: "Missing", status: 404, data: { id: 3 } },
          },
        });
      return route.fulfill({
        json: { title: writes.length ? "Saved" : "Original" },
      });
    });
    page.setDefaultTimeout(5_000);
    const draft = page.getByLabel("Draft");
    const samples: number[] = [];
    if (benchmark) await page.addInitScript(measureFirstRead);
    for (let i = 0; i < visits; i++) {
      await page.goto("https://small.test/");
      await page.getByText("Home", { exact: true }).waitFor();
      await draft.fill("unchanged");
      await page.getByRole("link", { name: "Read" }).click();
      await page.getByText("Original", { exact: true }).waitFor();
      if (benchmark)
        samples.push(
          await page.evaluate(
            () => performance.getEntriesByName("read")[0].duration,
          ),
        );
    }
    expect(chunksRequested).toBe(visits);
    if (benchmark)
      console.info(
        name,
        "20 routes, median click to detail DOM, 80 ms per JS and data response",
        samples.sort((a, b) => a - b)[3].toFixed(1),
        "ms",
      );
    if (benchmark) await transportTimings(page, name);
    expect(
      await page
        .locator("output")
        .evaluate((node) => getComputedStyle(node).color),
    ).toBe("rgb(24, 48, 72)");
    await page.getByRole("button", { name: "Save" }).click();
    await page.getByText("Saved", { exact: true }).waitFor();
    expect(writes).toEqual([expect.stringContaining("New title")]);
    await page.getByRole("link", { name: "Redirect" }).click();
    await page.getByText("Section 19", { exact: true }).waitFor();
    expect(await draft.inputValue()).toBe("unchanged");
    await page.getByRole("link", { name: "Fail" }).click();
    await page.getByText("404 Missing 3", { exact: true }).waitFor();
    expect(requests).toEqual([
      ...Array.from({ length: visits }, () => "GET /item/1?q=one"),
      "PATCH /item/1?q=one",
      "GET /item/1?q=one",
      "GET /item/2",
      "GET /item/3",
    ]);
    expect(errors).toEqual([]);
  });
}
