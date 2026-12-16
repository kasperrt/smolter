import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { linearRouteLimit } from "@smolter/core/match";
import { build } from "vite";
import { expect, it } from "vitest";

// Exercise the distributed plugin as well as the distributed app. In particular,
// the portable-source pass must not rewrite capability markers as package paths.
it.for(["react", "preact"] as const)(
  "%s specializes simple mount calls and keeps opaque options and explicit APIs",
  { timeout: 30_000 },
  async (framework, context) => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), "smolter-mount-")),
    );
    context.onTestFinished(() => rm(root, { recursive: true, force: true }));
    await mkdir(join(root, "src/routes"), { recursive: true });
    const entry = join(root, "src/entry.ts");
    const client = `@kasperrt/smolter/${framework}/client`;
    const {
      applicationPlugins,
    }: typeof import("@kasperrt/smolter/react/vite") = await import(
      pathToFileURL(resolve(`dist/vite/${framework}.js`)).href
    );
    await writeFile(
      join(root, "tsconfig.json"),
      '{"compilerOptions":{"strict":true}}',
    );
    await writeFile(
      join(root, "src/routes/_index.ts"),
      'export default function Home() {return "Home"}',
    );
    const cases: [string, boolean, boolean][] = [
      ["", false, false],
      [", true", true, false],
      [", {deployment: globalThis.deployment}", false, true],
      [", globalThis.options", true, true],
      [", {...globalThis.options}", true, true],
      [", { hash: true, deployment: globalThis.deployment }", true, true],
      [", { hydrate: false }", false, false],
      [", { hydrate: false, ...globalThis.options }", true, true],
      ["explicit", false, true],
      ["client", false, false],
      ["colocated", false, false],
      ["large", false, false],
    ];
    for (const [options, hash, recovery] of cases) {
      const explicit = options === "explicit";
      const clientOnly = options === ", { hydrate: false }";
      const rootModule = explicit
        ? "{loaderPath:'/root'}"
        : clientOnly
          ? "undefined"
          : "{}";
      const clientHandler = options === "client";
      const colocated = options === "colocated";
      if (colocated) {
        const folder = join(root, "src/routes/settings");
        await mkdir(folder);
        await writeFile(
          join(folder, "route.ts"),
          'export default function Settings() {return "Settings"}',
        );
        await Promise.all(
          Array.from({ length: linearRouteLimit }, (_, i) =>
            writeFile(
              join(folder, `helper-${i}.ts`),
              "export const label = 'helper';",
            ),
          ),
        );
      }
      const profile = join(root, "src/routes/profile.ts");
      if (clientHandler) {
        await writeFile(
          join(root, "src/client.ts"),
          'export const load = () => ({ later: Promise.resolve("hello") })',
        );
        await writeFile(
          profile,
          'export { load as clientLoader } from "../client.ts"; export default function Profile() {return "Profile"}',
        );
      }
      const large = options === "large";
      if (large)
        await Promise.all(
          Array.from({ length: linearRouteLimit }, (_, i) =>
            writeFile(
              join(root, `src/routes/extra-${i}.ts`),
              `export default function Extra() {return "Item ${i}"}`,
            ),
          ),
        );
      await writeFile(
        entry,
        `import routes from "virtual:smolter/routes";
        import { mountApplication as start } from "${client}";
        start(routes, ${rootModule}${explicit || large || clientHandler || colocated ? "" : options});
        ${explicit ? `import { watchDeployment } from "${client}"; console.log(watchDeployment);` : ""}`,
      );
      const result = await build({
        root,
        configFile: false,
        logLevel: "silent",
        plugins: applicationPlugins({ ssr: false }),
        resolve: {
          alias: ["client", "lazy-route", ""].map((name) => ({
            find: `@kasperrt/smolter/${framework}${name ? `/${name}` : ""}`,
            replacement: resolve(`dist/${framework}/${name || "index"}.js`),
          })),
        },
        build: {
          write: false,
          minify: true,
          rolldownOptions: {
            input: entry,
            external: /^(?:react|react-dom|preact)(?:\/|$)/,
          },
        },
      });
      const built = Array.isArray(result) ? result[0] : result;
      if (!("output" in built)) throw new Error("Missing browser bundle");
      const chunks = built.output.filter((item) => item.type === "chunk");
      const modules = chunks.flatMap((chunk) =>
        Object.entries(chunk.modules)
          .filter(([, module]) => module.renderedLength > 0)
          .map(([id]) => id),
      );
      const retained = (file: string) =>
        modules.some((id) => id.endsWith(`/${file}.js`));
      expect(retained("hash-history"), options).toBe(hash);
      expect(retained("deployment-check"), options).toBe(recovery);
      expect(retained("root-data"), options).toBe(explicit);
      expect(retained("hydration"), options).toBe(!clientOnly);
      expect(retained("resolve"), options).toBe(
        clientHandler || options.includes("globalThis.options"),
      );
      if (clientHandler) await rm(profile);
      expect(retained("route-index"), options).toBe(large);
      expect(retained("discovery-support"), options).toBe(false);
      expect(retained("view-transition"), options).toBe(false);
      if (clientOnly) {
        const code = chunks.map((chunk) => chunk.code).join("\n");
        expect(code).not.toContain("createTreeWalker");
        expect(code).not.toContain("hydrateRoot");
        expect(code).not.toContain("same-origin");
        expect(gzipSync(code, { level: 9 }).length).toBeLessThan(5600);
      }
      if (!options) {
        const code = chunks.map((chunk) => chunk.code).join("\n");
        console.info(
          framework,
          "default mount bytes",
          Buffer.byteLength(code),
          gzipSync(code, { level: 9 }).length,
          brotliCompressSync(code).length,
        );
        expect(gzipSync(code, { level: 9 }).length).toBeLessThan(7600);
      }
    }
  },
);
