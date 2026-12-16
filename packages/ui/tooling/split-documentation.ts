import { safeWrapAsync } from "@smolter/core";
import type { DocPage } from "@smolter/ui/docs";
import { createServer, type Plugin } from "vite";

/** Ship the navigation catalogue eagerly, and each article only when requested. */
export function splitDocumentation(): Plugin {
  const entry = new URL("../src/docs/index.ts", import.meta.url).pathname;
  const prefix = "\0smolter-doc:";
  let pages: DocPage[] = [];
  return {
    name: "smolter-split-documentation",
    apply: "build",
    applyToEnvironment: (environment) => environment.name === "client",
    enforce: "pre",
    async buildStart() {
      const server = await createServer({
        configFile: false,
        server: { middlewareMode: true, hmr: false, ws: false },
        appType: "custom",
        optimizeDeps: { noDiscovery: true, include: [] },
      });
      const { error } = await safeWrapAsync(async () => {
        const module = await server.ssrLoadModule(entry);
        pages = module.docs;
      });
      await server.close();
      if (error) throw error.cause ?? error;
    },
    resolveId(id) {
      if (id.startsWith(prefix)) return id;
    },
    load(id) {
      if (!id.startsWith(prefix)) return;
      const page = pages.find((page) => page.slug === id.slice(prefix.length));
      if (!page) this.error(`Unknown documentation page: ${id}`);
      return `export default ${JSON.stringify(page)};`;
    },
    transform(_code, id, options) {
      if (id !== entry || options?.ssr) return;
      // Reference titles match their slugs. Many pages share the same set
      // of renderer entrypoints. Store that metadata once in the initial JS.
      const groups = new Map<string, number>();
      const catalogue = pages.map(({ slug, title, kind, entries }) => {
        const key = JSON.stringify({ kind, entries });
        const group = groups.get(key) ?? groups.size;
        groups.set(key, group);
        return { slug, ...(title !== slug && { title }), group };
      });
      const imports = pages.map(
        (page) =>
          `${JSON.stringify(page.slug)}: () => import(${JSON.stringify(prefix + page.slug)})`,
      );
      return {
        code: `const groups = [${[...groups.keys()].join(",")}];
export const docs = ${JSON.stringify(catalogue)}.map(
  ({ slug, title = slug, group }) => ({ slug, title, ...groups[group] })
);
const articles = { ${imports.join(",")} };
export async function readDoc(slug = "getting-started") {
  const load = Object.hasOwn(articles, slug) && articles[slug];
  return load ? (await load()).default : new Error("Documentation page not found");
}`,
        map: null,
      };
    },
  };
}
