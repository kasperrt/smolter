import { strict as assert } from "node:assert";
import { resolve } from "node:path";
import { setImmediate } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import type { DataArgs } from "@smolter/core";

// Run against built modules so both versions use the same Node runtime without a TS loader.
const dist =
  process.argv.slice(2).find((arg) => !arg.startsWith("--")) ?? "dist";
const moduleURL = (file: string) => pathToFileURL(resolve(dist, file)).href;
const { matchRoutes }: typeof import("@smolter/core/match") = await import(
  moduleURL("core/match.js")
);
const {
  createRouter,
  createDataRouter,
  Outlet,
}: typeof import("@smolter/preact") = await import(
  moduleURL("preact/index.js")
);
const {
  loadRouter,
  dispatchRoute,
  renderApplication,
}: typeof import("@kasperrt/smolter/preact/server") = await import(
  moduleURL("server/preact.js")
);
const { createNestedRouter }: typeof import("@kasperrt/smolter/preact/nested") =
  await import(moduleURL("preact/nested.js"));
const { resolveData }: typeof import("@smolter/core/responses") = await import(
  moduleURL("core/responses.js")
);

interface HydrationModule {
  resolveHydration(value: unknown): Promise<unknown>;
}
const { resolveHydration }: HydrationModule = await import(
  moduleURL("server/stream-document.js")
);

type Work = (iteration: number) => void | Promise<void>;

async function measure(name: string, work: Work, count = 16) {
  const batch = async (count: number) => {
    // Let completed request and stream resources drain between timed batches.
    await setImmediate();
    const start = performance.now();
    for (let i = 0; i < count; i++) {
      const task = work(i);
      if (task) await task;
    }
    return performance.now() - start;
  };
  await batch(count);
  while ((await batch(count)) < 20) count *= 2;
  const samples: number[] = [];
  for (let round = 0; round < 7; round++)
    samples.push(((await batch(count)) * 1000) / count);
  samples.sort((a, b) => a - b);
  console.log(name, samples[3].toFixed(3), "us/op", count, "ops/sample");
}

console.log(process.version, process.platform, process.arch);
const small = process.argv.includes("--small");
const sizes = small ? [5, 10, 16, 17, 20] : [4, 16, 256, 2048, 8192, 32768];
for (const count of sizes) {
  // Adjacent requests hit opposite halves, even for the shortest samples.
  const ids = Array.from({ length: count }, (_, i) => {
    if (count % 2 && i === count - 1) return Math.floor(count / 2);
    const id = (Math.floor(i / 2) * 1543) % Math.floor(count / 2);
    return i % 2 ? count - 1 - id : id;
  });
  const paths = ids.map((id) => `/products/group-${id}`);
  const requests = paths.map((path, i) => `${path}/${i}`);
  const fixed = paths.map((_, i) => ({ path: `/products/group-${i}` }));
  const routes = fixed.map(({ path }) => ({ path: `${path}/:id` }));
  const localized = routes.map(({ path }) => ({ path: `/:lang${path}/edit` }));
  const localizedRequests = requests.map((path) => `/en${path}/edit`);
  const data = routes.map((route, id) => ({
    ...route,
    id: String(id),
    loader: ({ params }: DataArgs) => params.id,
    action: ({ params }: DataArgs) => params.id,
    default: () => "Product",
  }));
  const navigation = createRouter(routes);
  const router = createDataRouter(data);
  const reads = createDataRouter(
    routes.map(({ path }) => ({
      path,
      loader: ({ request }: DataArgs) => request.url,
    })),
  );
  const request = (i: number) =>
    new Request(`http://localhost${requests[i % count]}`);
  if (small) {
    const mixed = fixed.map((_, i) => ({
      path: !i
        ? "/"
        : i === 1
          ? "/account/settings"
          : i % 3 === 2
            ? `/docs/${i}/:slug`
            : i % 3 === 1
              ? `/products/:lang/${i}/edit`
              : `/post-${i}`,
    }));
    const visits = ids.map((id) =>
      mixed[id].path.replace(":lang", "en").replace(":slug", `section-${id}`),
    );
    const escaped = localizedRequests.map((path) =>
      path.replace("/en/", "/n%C3%B8/"),
    );
    await measure(`${count} mixed`, (i) => {
      const at = i % count;
      assert.equal(matchRoutes(mixed, visits[at])?.route, mixed[ids[at]]);
    });
    await measure(`${count} escaped leading parameter`, (i) => {
      const at = i % count;
      const match = matchRoutes(localized, escaped[at]);
      assert.equal(match?.route, localized[ids[at]]);
      assert.equal(match.params.lang, "nø");
    });
    const queries = visits.map((path, i) => `${path}?page=${i}#content`);
    const app = createRouter(mixed);
    await measure(`${count} mixed navigation`, async (i) => {
      const at = i % count;
      await app.navigate(queries[at]);
      assert.equal(app.getSnapshot().path, mixed[ids[at]].path);
      assert.equal(app.getSnapshot().url, `http://localhost${queries[at]}`);
    });
    app.dispose();
  }
  await measure(`${count} shallow copy lookup`, (i) => {
    const index = i % count;
    assert.equal(
      matchRoutes(routes.slice(), requests[index])?.route,
      routes[ids[index]],
    );
  });
  await measure(`${count} leading parameter`, (i) => {
    const index = i % count;
    assert.equal(
      matchRoutes(localized, localizedRequests[index])?.route,
      localized[ids[index]],
    );
  });
  await measure(`${count} static`, (i) => {
    const index = i % count;
    assert.equal(matchRoutes(fixed, paths[index])?.route, fixed[ids[index]]);
  });
  await measure(`${count} parameter`, (i) => {
    const index = i % count;
    assert.equal(
      matchRoutes(routes, requests[index])?.params.id,
      String(index),
    );
  });
  await measure(`${count} miss`, () => {
    assert.equal(matchRoutes(routes, "/products/missing/42"), undefined);
  });
  await measure(`${count} navigation`, async (i) => {
    await navigation.navigate(requests[i % count]);
    assert.equal(navigation.getSnapshot().params.id, String(i % count));
  });
  await measure(`${count} loader navigation`, async (i) => {
    await router.navigate(requests[i % count]);
    assert.equal(router.getSnapshot().data, String(i % count));
  });
  await measure(`${count} request URL loader`, async (i) => {
    const path = requests[i % count];
    await reads.navigate(path);
    assert.equal(reads.getSnapshot().data, `http://localhost${path}`);
  });
  await measure(`${count} prefetch and navigate`, async (i) => {
    const url = requests[i % count];
    assert.equal((await router.prefetch(url)).data, String(i % count));
    await router.navigate(url);
    assert.equal(router.getSnapshot().data, String(i % count));
  });
  const fetcher = router.createFetcher();
  await measure(`${count} fetcher`, async (i) => {
    await fetcher.load(requests[i % count]);
    assert.equal(fetcher.getSnapshot().data, String(i % count));
  });
  fetcher.dispose();
  await measure(`${count} action and revalidate`, async (i) => {
    const result = await router.submit(requests[i % count], new FormData());
    assert.equal(result.data, String(i % count));
    assert.equal(router.getSnapshot().data, String(i % count));
  });
  await measure(`${count} dispatch`, async (i) => {
    const response = await dispatchRoute(request(i), data);
    assert.equal(await response.json(), String(i % count));
  });
  await measure(`${count} SSR router`, async (i) => {
    const server = await loadRouter(data, request(i));
    assert.equal(server.getSnapshot().data, String(i % count));
    server.dispose();
  });
  if (small) {
    await measure(`${count} SSR request URL`, async (i) => {
      const incoming = request(i);
      const server = await loadRouter(reads.routes, incoming);
      assert.equal(server.getSnapshot().data, incoming.url);
      server.dispose();
    });
  }
  await measure(`${count} SSR document`, async (i) => {
    const response = await renderApplication(
      request(i),
      data,
      { default: Outlet, Layout: ({ children }) => children },
      "/entry.js",
    );
    assert.ok((await response.text()).includes("Product"));
  });
  navigation.dispose();
  router.dispose();
  reads.dispose();
}

const rows = Array.from({ length: 1000 }, (_, id) => ({
  id,
  label: "Product",
  price: 45,
}));
await measure("1000 JSON rows", async () => {
  const result = await resolveData(rows);
  assert.ok(Array.isArray(result) && result[999].id === 999);
});

await measure("1000 hydration rows", async () => {
  const result = await resolveHydration(rows);
  assert.ok(Array.isArray(result) && result[999].id === 999);
});

// Nested routing enables a shared capability. Measure it after the flat routers.
for (const count of sizes) {
  const data = Array.from({ length: count }, (_, i) => ({
    path: `/products/group-${i}/:id`,
    id: String(i),
    default: () => "Product",
  }));
  await measure(
    `${count} nested setup`,
    () => {
      const nested = createNestedRouter(data);
      assert.equal(nested.routes.length, count);
      nested.dispose();
    },
    1,
  );
}
