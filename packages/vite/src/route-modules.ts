import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import type { RouteFile } from "@smolter/files";
import {
  isFileServingAllowed,
  transformWithOxc,
  type ViteDevServer,
} from "vite";

interface Source {
  input: string;
  code: string;
}

// Restricted to one Vite configuration. Recheck the canonical file and contents
// on every read, including cache hits following edits or symlink changes.
export function routeModules() {
  const cache = new Map<string, Source>();
  const files = new Set<string>();
  async function read(
    file: string,
    directory?: string,
    server?: ViteDevServer,
  ) {
    let canonical = file;
    if (directory) {
      canonical = await realpath(file);
      const path = relative(directory, canonical);
      if (
        path.startsWith("..") ||
        isAbsolute(path) ||
        resolve(directory, path) !== canonical ||
        (server && !isFileServingAllowed(canonical, server))
      )
        throw new Error("Forbidden client route module");
    }
    const input = await readFile(canonical, "utf8");
    const previous = cache.get(file);
    if (previous?.input === input) return previous.code;
    const { code } = await transformWithOxc(input, file);
    cache.set(file, { input, code });
    return code;
  }
  async function table(routes: RouteFile[], directory?: string) {
    files.clear();
    for (const route of routes) files.add(route.file);
    for (const file of cache.keys()) if (!files.has(file)) cache.delete(file);
    // Bound parallel reads and preserve the match order from flatRoutes.
    const result: string[] = [];
    for (let i = 0; i < routes.length; i += 32)
      result.push(
        ...(await Promise.all(
          routes.slice(i, i + 32).map((route) => read(route.file, directory)),
        )),
      );
    return result;
  }
  return { files, read, table };
}
