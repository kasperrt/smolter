import { nestedCapability } from "./branch.ts";
import { indexedMatch } from "./route-index.ts";
import type {
  DataArgs,
  DataFunction,
  Match,
  Params,
  Route,
  RouteModule,
  Router,
} from "./types.ts";

type RouteSource = Pick<Router, "routes">;
type FindRoute = (path: string | undefined) => Route | undefined;

// A request can render its matched module without binding every other handler.
let scoped: WeakMap<RouteSource, FindRoute> | undefined;
export function scopeRoutes(router: Router, find: FindRoute) {
  (scoped ??= new WeakMap()).set(router, find);
}

export function routeFor(router: RouteSource, path: string | undefined) {
  const find = scoped?.get(router);
  return find ? find(path) : router.routes.find((route) => route.path === path);
}

/** Associate a URL pattern with a module while retaining its inferred handler types. */
export function defineRoute<const M extends RouteModule>(
  path: string,
  module: M,
): Route<M> {
  return { ...module, path };
}

// A cached scan avoids index construction on small tables. The Vite plugin
// uses the same cutoff to omit the index when the table size is known.
export const linearRouteLimit = 16;

// Bound the parsed patterns retained across short-lived tables.
const patterns = new Map<string, string[]>();

/** Static segments, :params and a terminal * wildcard; first match wins. */
export function matchRoutes(
  routes: readonly Route[],
  pathname: string,
): Match | undefined {
  const path = pathname.replace(/\/$/, "");
  const segments = path.split("/");
  function test(route: Route) {
    let parts = patterns.get(route.path);
    if (!parts) {
      if (patterns.size === 256) patterns.clear();
      parts = route.path.replace(/\/$/, "").split("/");
      patterns.set(route.path, parts);
    }
    if (parts.length !== segments.length && parts.at(-1) !== "*") return;
    const params: Params = {};
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const value = segments[i];
      if (part === "*") {
        params["*"] = segments.slice(i).join("/");
        continue;
      }
      if (part[0] === ":" && value) {
        params[part.slice(1)] = value.includes("%")
          ? new URLSearchParams(
              `=${value.replace(/[+&]/g, encodeURIComponent)}`,
            ).get("")!
          : value;
        continue;
      }
      if (part !== value) return;
    }
    return { route, params };
  }
  const result =
    indexedMatch &&
    routes.length > linearRouteLimit &&
    indexedMatch(routes, segments, test);
  if (result !== false) return result;
  for (const route of routes) {
    const match = test(route);
    if (match) return match;
  }
}

// Static segments outrank the end of a pattern, then parameters, then splats.
function segmentRank(part: string | undefined): number {
  if (part === "*") return 0;
  if (part?.startsWith(":")) return 1;
  return part === undefined ? 2 : 3;
}

/** Order route patterns so more specific patterns match first. */
export function compareRoutePaths(left: string, right: string): number {
  const a = left.replace(/\/$/, "").split("/");
  const b = right.replace(/\/$/, "").split("/");
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = segmentRank(b[index]) - segmentRank(a[index]);
    if (difference) return difference;
  }
  return 0;
}

// Page, fetcher and speculative reads share the same request contract.
export function callRoute(
  match: Match,
  url: URL,
  signal: AbortSignal,
  reason: DataArgs["reason"],
  body?: FormData,
  method = "POST",
): unknown {
  const fn =
    match.route[body ? "clientAction" : "clientLoader"] ||
    match.route[body ? "action" : "loader"];
  if (!fn) return body && Error("No action");
  return (fn as DataFunction)({
    reason,
    ...(nestedCapability && { revalidation: nestedCapability.get(signal) }),
    request: new Request(url, { signal, method: body && method, body }),
    params: match.params,
    signal,
  });
}
