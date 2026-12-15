import { strict as assert } from "node:assert";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { build, createServer, type InlineConfig } from "vite";

const dist = resolve(process.argv[2] ?? "dist");
const { safeWrapAsync }: typeof import("@smolter/core") = await import(
  pathToFileURL(join(dist, "core/errors.js")).href
);
const react: typeof import("@kasperrt/smolter/react/vite") = await import(
  pathToFileURL(join(dist, "vite/react.js")).href
);
const preact: typeof import("@kasperrt/smolter/preact/vite") = await import(
  pathToFileURL(join(dist, "vite/preact.js")).href
);
const plugins = { react, preact };
type Framework = keyof typeof plugins;
const root = await realpath(
  await mkdtemp(join(tmpdir(), "smolter-benchmark-")),
);
const directory = join(root, "src/routes");
const entry = join(root, "src/entry.ts");
const count = 256;
const virtual = "virtual:smolter/routes";
const config = (framework: Framework = "react"): InlineConfig => ({
  root,
  configFile: false,
  logLevel: "silent",
  plugins: plugins[framework].applicationPlugins({ ssr: false }),
  resolve: {
    alias: ["lazy-route", "client", ""].map((name) => ({
      find: `@kasperrt/smolter/${framework}${name ? `/${name}` : ""}`,
      replacement: join(dist, framework, `${name || "index"}.js`),
    })),
  },
});
const sizes = (code: string) => [
  Buffer.byteLength(code),
  gzipSync(code, { level: 9 }).length,
  brotliCompressSync(code).length,
];
async function visit() {
  const edited = join(directory, "item-255.ts");
  const original = await readFile(edited, "utf8");
  const start = performance.now();
  const server = await createServer({
    ...config(),
    server: {
      middlewareMode: true,
      hmr: false,
      ws: false,
      watch: null,
      fs: { allow: [root, dist] },
    },
    optimizeDeps: { noDiscovery: true },
  });
  const { data, error } = await safeWrapAsync(async () => {
    const first = await server.transformRequest(virtual);
    const elapsed = performance.now() - start;
    assert.ok(first?.code.includes("/item-255"));
    await server.environments.client.waitForRequestsIdle();
    const ready = performance.now() - start;
    await writeFile(edited, original + "export const clientAction = () => 42;");
    const module = server.moduleGraph.getModuleById(`\0${virtual}`)!;
    server.moduleGraph.invalidateModule(module);
    const next = performance.now();
    const refresh = await server.transformRequest(virtual);
    const changed = performance.now() - next;
    assert.ok(refresh?.code.includes("clientAction"));
    return { elapsed, ready, changed };
  });
  await server.close();
  if (error) throw error.cause ?? error;
  await writeFile(edited, original);
  return data!;
}
async function compile(mount?: Framework) {
  const before = performance.now();
  const output = await build({
    ...config(mount),
    build: {
      write: false,
      minify: true,
      rolldownOptions: {
        input: entry,
        external: /^(?:react|react-dom|preact)(?:\/|$)/,
      },
    },
  });
  const built = performance.now() - before;
  const result = Array.isArray(output) ? output[0] : output;
  assert.ok("output" in result);
  const chunks = result.output.filter((item) => item.type === "chunk");
  const initial = chunks.find((chunk) => chunk.isEntry)!;
  const code = chunks.map((chunk) => chunk.code).join("\n");
  if (!mount) assert.ok(initial.code.includes("/item-255"));
  assert.ok(!code.includes("SERVER_ONLY"));
  assert.equal(
    chunks.filter((chunk) => chunk.isDynamicEntry).length,
    mount ? 1 : count,
  );
  return {
    built,
    initial: initial.code,
    total: chunks.reduce(
      (bytes, chunk) => bytes + Buffer.byteLength(chunk.code),
      0,
    ),
    code,
  };
}
const { error } = await safeWrapAsync(async () => {
  await mkdir(directory, { recursive: true });
  await writeFile(
    entry,
    'import routes, {createRouter} from "virtual:smolter/routes"; console.log(createRouter(routes));',
  );
  await writeFile(
    join(root, "tsconfig.json"),
    '{"compilerOptions":{"strict":true}}',
  );
  await writeFile(
    join(root, "src/server.ts"),
    'export const loader = () => "SERVER_ONLY";',
  );
  await Promise.all(
    Array.from({ length: count }, (_, i) =>
      writeFile(
        join(directory, `item-${i}.ts`),
        `export {loader} from "../server.ts"; export default function Item() { return "Product ${i}"; }`,
      ),
    ),
  );
  const visits = [];
  await visit();
  for (let i = 0; i < 7; i++) visits.push(await visit());
  for (const field of ["elapsed", "ready", "changed"] as const) {
    const values = visits.map((visit) => visit[field]).sort((a, b) => a - b);
    console.log(field, values[3].toFixed(1), "ms");
  }
  const builds = [];
  await compile();
  for (let i = 0; i < 7; i++) builds.push(await compile());
  builds.sort((a, b) => a.built - b.built);
  console.log("built", builds[3].built.toFixed(1), "ms");
  console.log(
    "entry [raw, gzip, brotli]",
    sizes(builds[3].initial),
    "total raw",
    builds[3].total,
  );
  await rm(directory, { recursive: true });
  await mkdir(directory);
  await writeFile(
    join(directory, "_index.ts"),
    'export default function Home() {return "Home"}',
  );
  for (const framework of ["react", "preact"] as const) {
    await writeFile(
      entry,
      `import routes from "virtual:smolter/routes";
       import { mountApplication as start } from "@kasperrt/smolter/${framework}/client";
       start(routes, {});`,
    );
    const mounted = await compile(framework);
    console.log(
      framework,
      "default mount [raw, gzip, brotli]",
      sizes(mounted.code),
    );
  }
});
await rm(root, { recursive: true, force: true });
if (error) throw error.cause ?? error;
