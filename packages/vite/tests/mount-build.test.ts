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
      ["explicit", false, true],
      ["large", false, false],
    ];
    for (const [options, hash, recovery] of cases) {
      const explicit = options === "explicit";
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
        start(routes, {}${explicit || large ? "" : options});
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
      expect(retained("route-index"), options).toBe(large);
      expect(retained("discovery-support"), options).toBe(false);
      expect(retained("view-transition"), options).toBe(false);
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
