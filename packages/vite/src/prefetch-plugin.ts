import { safeWrapAsync } from "@smolter/core";
import type { HandlerSelection } from "@smolter/core/capabilities";
import type { ViteDevServer } from "vite";
import {
  analyzePrefetch,
  closeProject,
  type PrefetchCapabilities,
  type PrefetchProject,
} from "./prefetch-analysis.ts";

import {
  allRoutingCapabilities,
  type RoutingCapabilities,
} from "./transition-analysis.ts";

type SelectedCapabilities = PrefetchCapabilities & RoutingCapabilities;

// Shared by file routing and application routing, including manual route arrays.
export function prefetchSelection() {
  let root: string;
  let routeDirectory: string | undefined;
  let project: PrefetchProject | undefined;
  let watcher: ViteDevServer["watcher"] | undefined;
  const analyze = async () => {
    let routing: RoutingCapabilities = allRoutingCapabilities;
    const capabilities = await analyzePrefetch(
      root,
      (file) => watcher?.add(file),
      (enabled) => {
        routing = enabled;
      },
      routeDirectory,
      project,
    );
    return { ...capabilities, ...routing };
  };
  let selected: SelectedCapabilities | undefined;
  let pending: ReturnType<typeof analyze> | undefined;
  const ids = new Set<string>();
  return {
    configure(directory: string, routes?: string) {
      root = directory;
      routeDirectory = routes;
    },
    async transform(
      code: string,
      id: string,
      clientHandlers?: () => Promise<HandlerSelection>,
    ): Promise<string | undefined> {
      const match =
        /\/(?:core|client)\/(?:src\/)?(intent|viewport|prefetch|view-transition|route-index|capabilities)\.[jt]s$/.exec(
          id,
        );
      if (!match) return;
      // Dev can accept arbitrarily many newly added routes. No build-time
      // analysis is needed on this early dependency in the import graph.
      const mount = match[1] === "capabilities";
      if ((mount || match[1] === "route-index") && watcher) return;
      const transition = match[1] === "view-transition";
      const name =
        match[1] === "prefetch" ? "data" : (match[1] as "intent" | "viewport");
      const marker = mount
        ? "@smolter/mount"
        : transition || match[1] === "route-index"
          ? `@smolter/${match[1]}`
          : `@smolter/prefetch:${name}`;
      if (!code.includes(marker)) return;
      ids.add(id);
      if (!selected) {
        const task = (pending ??= analyze());
        const { data, error } = await safeWrapAsync(() => task);
        pending = undefined;
        if (!data) throw error;
        selected ??= data;
      }
      if (mount) {
        const prepare =
          selected.dynamicRoutes || !clientHandlers || (await clientHandlers());
        return `export const browserHistory = ${selected.browser}, hashHistory = ${selected.hash}, deploymentRecovery = ${selected.recovery}, rootData = ${selected.rootData}, documentHydration = ${selected.hydrate}, prepareHandlers = ${JSON.stringify(prepare)}, linkData = ${selected.data};`;
      }
      if (match[1] === "route-index")
        return selected.indexed
          ? code.replace(marker, "")
          : "export const indexedMatch = false;";
      if (transition)
        return selected.transitions
          ? code.replace(marker, "")
          : "export const routeTransition = undefined; export const lazyTransition = undefined; export const leaveTransition = undefined;";
      if (selected[name]) return code.replace(marker, "");
      if (name === "viewport")
        return "export const viewportPrefetch = undefined; export const useViewport = undefined;";
      return `export const ${name}Prefetch = undefined;`;
    },
    watch(server: ViteDevServer) {
      watcher = server.watcher;
      if (server.httpServer) project = { changed: new Set() };
      const refresh = async (file: string) => {
        if (
          !selected ||
          !/\.[cm]?[jt]sx?$|(?:^|\/)tsconfig[^/]*\.json$/.test(file) ||
          file.includes("/node_modules/")
        )
          return;
        // Re-read project options and added/deleted files on structural edits.
        if (project) {
          if (file.endsWith(".json")) closeProject(project);
          project.changed.add(file);
        }
        const { data: next, error } = await safeWrapAsync(analyze);
        if (error) {
          server.ws.send({
            type: "error",
            err: { message: error.message, stack: "" },
          });
          return;
        }
        if (JSON.stringify(next) === JSON.stringify(selected)) return;
        selected = next;
        for (const environment of Object.values(server.environments)) {
          for (const id of ids) {
            const module = environment.moduleGraph.getModuleById(id);
            if (module) environment.moduleGraph.invalidateModule(module);
          }
        }
        // Newly required capabilities must also reach existing router instances.
        server.ws.send({ type: "full-reload" });
      };
      for (const event of ["add", "change", "unlink"] as const)
        server.watcher.on(event, refresh);
      server.httpServer?.once("close", () => {
        if (project) closeProject(project);
        for (const event of ["add", "change", "unlink"] as const)
          server.watcher.off(event, refresh);
      });
    },
  };
}
