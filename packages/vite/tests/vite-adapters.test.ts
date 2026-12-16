import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createDataRouter, type Route } from "@smolter/core";
import { build } from "vite";
import { expect, it, vi } from "vitest";
import { routerPlugin as preactRouter } from "../src/preact.ts";
import { routerPlugin as reactRouter } from "../src/react.ts";
import { viteFixture } from "./helpers/vite.ts";

interface EagerRoutes {
  default: Route[];
}

for (const [framework, plugin] of [
  ["react", reactRouter],
  ["preact", preactRouter],
] as const) {
  it(`builds an eager ${framework} table with direct server reads and preserved client exports`, async (context) => {
    const { root } = await viteFixture(
      context,
      'export { loader, action } from "../../handlers.ts"; export { label as "help-text" } from "../label.ts"; export default function Home() { return "home" }',
      { framework },
      plugin,
      {
        "src/label.ts": 'export const label = "Help";',
        "src/routes/item.ts":
          'export { loader } from "../../handlers.ts"; export async function clientLoader({ serverLoader }) { return (await serverLoader()).title; }',
        "src/routes/other.ts":
          'export const { name } = { name: "Other" }; export class View {}',
        "src/routes/read.ts": 'export { loader } from "../../handlers.ts";',
        "src/entry.ts": 'export {default} from "virtual:smolter/routes";',
      },
    );
    const endpoint = framework === "preact" ? "/app/data" : undefined;
    const built = await build({
      configFile: false,
      root,
      logLevel: "silent",
      plugins: [plugin({ dataEndpoint: endpoint })],
      resolve: {
        alias: {
          [`@kasperrt/smolter/${framework}/client`]: resolve(
            "dist/client/index.js",
          ),
        },
      },
      build: {
        write: false,
        lib: { entry: join(root, "src/entry.ts"), formats: ["es"] },
      },
    });
    const result = Array.isArray(built) ? built[0] : built;
    if (!("output" in result)) throw Error("Missing production route table");
    const entry = result.output.find(
      (output) => output.type === "chunk" && output.isEntry,
    );
    if (entry?.type !== "chunk") throw Error("Missing browser entry");
    const file = join(root, "output.mjs");
    await writeFile(file, entry.code);
    const { default: routes }: EagerRoutes = await import(
      pathToFileURL(file).href
    );
    const home = routes.find((route) => route.path === "/");
    expect(home).toMatchObject({
      "help-text": "Help",
      default: expect.any(Function),
    });
    expect(home?.loader).toBe(
      routes.find((route) => route.path === "/read")?.loader,
    );
    expect(routes.find((route) => route.path === "/other")).toMatchObject({
      name: "Other",
      View: expect.any(Function),
    });
    const router = createDataRouter(routes);
    const fetch = vi.fn(async () => Response.json({ title: "From server" }));
    vi.stubGlobal("fetch", fetch);
    context.onTestFinished(() => {
      router.dispose();
      vi.unstubAllGlobals();
    });
    await router.navigate("/?q=1");
    expect(router.getSnapshot().data).toEqual({ title: "From server" });
    expect(fetch).toHaveBeenCalledWith(
      endpoint ? "/app/data?url=%2F%3Fq%3D1" : "/.__smolter?q=1",
      expect.objectContaining({ mode: "same-origin", method: "GET" }),
    );
    await router.navigate("/item");
    expect(router.getSnapshot().data).toBe("From server");
    await router.submit("/", new FormData(), { method: "PATCH" });
    expect(fetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ method: "PATCH", body: expect.any(FormData) }),
    );
  });
  it(`uses the ${framework} adapter for browser transport and server routes`, async (context) => {
    const { server } = await viteFixture(
      context,
      'export { loader } from "../../handlers.ts"; export const clientLoader = () => "client";',
      { framework: framework === "react" ? "preact" : "react" },
      plugin,
    );
    const resolved = await server.pluginContainer.resolveId(
      "virtual:smolter/routes",
    );
    const loaded = await server.pluginContainer.load(resolved!.id);
    const code = typeof loaded === "string" ? loaded : loaded?.code;
    expect(code).toContain(`@kasperrt/smolter/${framework}/client`);
    const rendered = await server.ssrLoadModule("virtual:smolter/routes");
    expect(rendered.default[0].path).toBe("/");
    expect(await rendered.default[0].loader()).toBe(1);
    expect(await rendered.default[0].clientLoader()).toBe("client");
  });
}
