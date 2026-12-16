import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { dataSuffix } from "@smolter/core/namespace";
import { flatRoutes } from "@smolter/files";
import { type Plugin, type ViteDevServer } from "vite";
import { configuredNamespace, namespaceConfig } from "./namespace.ts";
import { prefetchSelection } from "./prefetch-plugin.ts";
import {
  isRouteFile,
  remoteHandlers,
  remoteImport,
  routeExports,
  routeModules,
} from "./route-modules.ts";
import { configureTransport } from "./transport.ts";

export interface FileRouterOptions {
  directory?: string;
  dataEndpoint?: string;
  /** Maximum development request-body bytes. Defaults to 1 MiB. */
  maxBodySize?: number;
  clientRoutes?: string;
  serverRoutes?: string;
  framework?: "react" | "preact";
  /**
   * Client-visible identifier prefix: optional leading underscores, then lowercase letters and digits (32 characters maximum), defaulting to "smolter".
   * It names the `.__${namespace}` data suffix, `X-${namespace}-Redirect` header,
   * `${namespace}-data` hydration script, deferred globals and stream attributes.
   */
  namespace?: string;
}

/** Inter-plugin state published by the lazy route plugin. */
export interface LazyRoutesAPI {
  routeDiscovery: boolean;
  sources: ReturnType<typeof routeModules>;
}

/** Build-time flat route discovery and the optional server data transport. */
export function routerPlugin({
  directory = "src/routes",
  dataEndpoint,
  maxBodySize,
  clientRoutes,
  serverRoutes,
  framework = "react",
  namespace,
}: FileRouterOptions = {}): Plugin {
  const prefetch = prefetchSelection();
  let root: string;
  let projectRoot: string;
  let devServer: ViteDevServer | undefined;
  let suffix = dataSuffix();
  let discoveryEnabled = false;
  let split = false;
  let sources: ReturnType<typeof routeModules>;
  const publicId = "virtual:smolter/routes";
  const virtualId = `\0${publicId}`;
  const clientQuery = "?smolter-client";
  return {
    name: "smolter-flat-routes",
    enforce: "pre",
    config() {
      return {
        ...namespaceConfig(namespace),
        // Keep capability implementations visible to this plugin instead of hiding it
        // inside a development dependency prebundle or an external SSR package.
        optimizeDeps: { exclude: ["@kasperrt/smolter"] },
        ssr: { noExternal: ["@kasperrt/smolter"] },
      };
    },
    transform(code, id, options) {
      if (
        /\/core\/(?:src\/)?discovery-support\.[jt]s$/.test(id) &&
        code.includes("@smolter/route-discovery")
      )
        return discoveryEnabled
          ? code
          : "export const attachDiscovery = undefined;";
      // Use the actual generated route exports, including re-exports. Load
      // the virtual module once through Vite even if analysis finishes first.
      return prefetch.transform(
        code,
        id,
        split && !options?.ssr
          ? async () => {
              const { smolterClientHandlers } = (
                await this.load({ id: virtualId })
              ).meta;
              return Array.isArray(smolterClientHandlers)
                ? smolterClientHandlers
                : smolterClientHandlers !== false;
            }
          : undefined,
      );
    },
    configResolved(config) {
      // applicationPlugins({ routeDiscovery }) keeps router discovery support; other builds drop it.
      const lazy = config.plugins.find(
        (plugin) => plugin.name === "smolter-lazy-routes",
      );
      const api = lazy?.api as LazyRoutesAPI | undefined;
      discoveryEnabled = Boolean(api?.routeDiscovery);
      split = Boolean(api && !discoveryEnabled);
      sources = api?.sources ?? routeModules();
      suffix = dataSuffix(configuredNamespace(config));
      projectRoot = config.root;
      root = resolve(config.root, directory);
      prefetch.configure(
        config.root,
        clientRoutes || serverRoutes || discoveryEnabled ? undefined : root,
      );
    },
    resolveId(id) {
      if (id === publicId) return virtualId;
    },
    async load(id, options) {
      if (id.endsWith(clientQuery)) {
        const file = id.slice(0, -clientQuery.length);
        if (!sources.files.has(file)) {
          const routes = await flatRoutes(root, true);
          if (routes instanceof Error) return this.error(routes.message);
          for (const route of routes) sources.files.add(route.file);
        }
        if (!sources.files.has(file))
          return this.error("Forbidden client route module");
        const transformed = await sources.read(
          file,
          await realpath(root),
          devServer,
        );
        const ast = this.parse(transformed);
        const edits: [number, number][] = [];
        for (const statement of ast.body) {
          if (statement.type === "ExportAllDeclaration") {
            return this.error(
              `Use explicit named exports in ${file}; export * cannot be safely split between server and browser.`,
            );
          }
          if (statement.type !== "ExportNamedDeclaration") continue;
          const server = statement.specifiers.filter((specifier) => {
            const name =
              specifier.exported.type === "Identifier"
                ? specifier.exported.name
                : specifier.exported.value;
            return name === "loader" || name === "action";
          });
          if (!server.length) {
            const declaration = statement.declaration;
            const name =
              declaration?.type === "FunctionDeclaration" ||
              declaration?.type === "ClassDeclaration"
                ? declaration.id?.name
                : undefined;
            const variables =
              declaration?.type === "VariableDeclaration"
                ? declaration.declarations
                : [];
            type Binding = NonNullable<
              Extract<
                (typeof variables)[number]["id"],
                { type: "ArrayPattern" }
              >["elements"][number]
            >;
            function serverBinding(node: Binding): boolean {
              if (node.type === "Identifier")
                return node.name === "loader" || node.name === "action";
              if (node.type === "AssignmentPattern")
                return serverBinding(node.left);
              if (node.type === "RestElement")
                return serverBinding(node.argument);
              if (node.type === "ArrayPattern")
                return node.elements.some(
                  (item) => item !== null && serverBinding(item),
                );
              return node.properties.some((item) =>
                serverBinding(
                  item.type === "RestElement" ? item.argument : item.value,
                ),
              );
            }
            if (
              name === "loader" ||
              name === "action" ||
              variables.some((item) => serverBinding(item.id))
            ) {
              return this.error(
                `Re-export loader/action from separate files in ${file}; inline server handlers cannot enter a browser module.`,
              );
            }
            continue;
          }
          if (
            !statement.source ||
            server.length !== statement.specifiers.length
          ) {
            return this.error(
              `Use separate export { loader } / export { action } statements in ${file}.`,
            );
          }
          edits.push([statement.start, statement.end]);
        }
        let code = transformed;
        for (const [start, end] of edits.reverse())
          code = code.slice(0, start) + code.slice(end);
        return { code, map: null };
      }
      if (id !== virtualId) return;
      if (clientRoutes || serverRoutes) {
        if (!clientRoutes || !serverRoutes)
          return this.error(
            "Specify both clientRoutes and serverRoutes for manual routing.",
          );
        const entry = resolve(
          projectRoot,
          options?.ssr ? serverRoutes : clientRoutes,
        ).replaceAll("\\", "/");
        return `export { routes as default } from ${JSON.stringify(entry)}; export const discover = undefined;`;
      }
      const routes = await flatRoutes(root);
      if (routes instanceof Error) return this.error(routes.message);
      if (routes.some((route) => route.path.endsWith(suffix)))
        return this.error(
          `The ${suffix} suffix is reserved for data transport.`,
        );
      const imports: string[] = [];
      const definitions: string[] = [];
      let remote = false;
      let serverRoute = false;
      const transformed = await sources.table(routes);
      for (const [index, route] of routes.entries()) {
        this.addWatchFile(route.file);
        const file = route.file.replaceAll("\\", "/");
        const ast = this.parse(transformed[index]);
        const { simple, fields } = routeExports(ast);
        if (fields.id || fields.routePath)
          return this.error(
            `File routes derive identity and paths from filenames: remove id/routePath exports from ${file}. Use [.] for a literal dot.`,
          );
        const binding = "route" + index;
        imports.push(
          `import * as ${binding} from ${JSON.stringify(file + (options?.ssr ? "" : clientQuery))};`,
        );
        // A namespace spread forces bundlers to materialize every export as
        // a getter. Read each known browser binding once at table creation.
        const browser = !options?.ssr && !devServer && simple;
        let members = "..." + binding;
        if (browser) {
          members = Object.keys(fields)
            .filter((name) => name !== "loader" && name !== "action")
            .sort()
            .map((name) => {
              const key = JSON.stringify(name);
              return `[${key}]:${binding}[${key}]`;
            })
            .join(", ");
        }
        const path = JSON.stringify(route.path);
        const handlers = options?.ssr ? "" : remoteHandlers(fields);
        if (
          handlers &&
          (!browser || fields.clientLoader || fields.clientAction)
        ) {
          serverRoute = true;
          const module = browser ? `{ ${members} }` : binding;
          definitions.push(
            `serverRoute(${path}, ${module}, ${JSON.stringify({ loader: fields.loader, action: fields.action, dataEndpoint })})`,
          );
          continue;
        }
        remote ||= !!handlers;
        definitions.push(
          `{ ${[members, "path: " + path, handlers].filter(Boolean).join(", ")} }`,
        );
      }
      if (remote) imports.unshift(remoteImport(framework, dataEndpoint));
      if (serverRoute)
        imports.unshift(
          `import { serverRoute } from "@kasperrt/smolter/${framework}/client";`,
        );
      return `${imports.join("\n")}\nexport const discover = undefined;\nexport default [${definitions.join(",\n")}];\n`;
    },
    configureServer(server) {
      devServer = server;
      prefetch.watch(server);
      server.watcher.add(root);
      const refresh = (file: string) => {
        if (clientRoutes || serverRoutes || !isRouteFile(root, file)) return;
        sources.files.clear();
        for (const environment of Object.values(server.environments)) {
          const module = environment.moduleGraph.getModuleById(virtualId);
          if (module) environment.moduleGraph.invalidateModule(module);
        }
        server.ws.send({ type: "full-reload" });
      };
      server.watcher.on("add", refresh);
      server.watcher.on("change", refresh);
      server.watcher.on("unlink", refresh);
      server.httpServer?.once("close", () => {
        server.watcher.off("add", refresh);
        server.watcher.off("change", refresh);
        server.watcher.off("unlink", refresh);
      });
      configureTransport(
        server,
        publicId,
        framework,
        dataEndpoint,
        maxBodySize,
        suffix,
      );
    },
  };
}

/** File routing is the default; this alias keeps configuration explicit. */
export const fileRouter = routerPlugin;
