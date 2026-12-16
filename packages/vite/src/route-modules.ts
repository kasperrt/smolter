import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import type { RouteFile } from "@smolter/files";
import {
  isFileServingAllowed,
  type Rolldown,
  transformWithOxc,
  type ViteDevServer,
} from "vite";

interface Source {
  input: string;
  code: string;
}

type RouteFields = Record<string, string | boolean>;

// Keep the build-time route count and the HMR watcher in step with flatRoutes.
// Colocated views, server handlers and declarations do not add routes.
export function isRouteFile(directory: string, file: string) {
  const path = relative(directory, file).replaceAll("\\", "/");
  return (
    !path.endsWith(".d.ts") &&
    /^(?:[^/]+\.[jt]sx?|[^/]+\/route\.[jt]sx?)$/.test(path)
  );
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

// Use the same export discovery for eager tables and split pages. When a
// binding cannot be enumerated statically, keep the module namespace.
export function routeExports(ast: ReturnType<Rolldown.PluginContext["parse"]>) {
  let simple = true;
  const fields: RouteFields = Object.create(null);
  for (const statement of ast.body) {
    if (statement.type === "ExportDefaultDeclaration") {
      fields.default = true;
      continue;
    }
    if (statement.type !== "ExportNamedDeclaration") continue;
    if (statement.declaration?.type === "FunctionDeclaration") {
      const name = statement.declaration.id?.name;
      if (name) fields[name] = true;
    }
    for (const specifier of statement.specifiers) {
      const name =
        specifier.exported.type === "Identifier"
          ? specifier.exported.name
          : specifier.exported.value;
      fields[name] = true;
    }
    if (statement.declaration?.type === "ClassDeclaration") simple = false;
    if (statement.declaration?.type !== "VariableDeclaration") continue;
    for (const declaration of statement.declaration.declarations) {
      if (declaration.id.type !== "Identifier") {
        simple = false;
        continue;
      }
      fields[declaration.id.name] = true;
    }
  }
  return { fields, simple };
}

// A plain server operation needs just the shared transport function. Only
// modules with client handlers need to bind serverLoader or serverAction.
export function remoteHandlers(fields: RouteFields) {
  return ["loader", "action"]
    .filter((key) => fields[key])
    .map((key) => key + ": remote")
    .join(", ");
}

export function remoteImport(framework: string, endpoint?: string) {
  const client = `"@kasperrt/smolter/${framework}/client"`;
  return endpoint
    ? `import { requestRouteData } from ${client}; const remote = args => requestRouteData(args, ${JSON.stringify(endpoint)});`
    : `import { requestRouteData as remote } from ${client};`;
}
