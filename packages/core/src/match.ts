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
export const linearRouteLimit = 24;

function trim(path: string) {
  return path.endsWith("/") ? path.slice(0, -1) : path;
}

const patterns = new Map<string, string[] | null>();

/** Static segments, :params and a terminal * wildcard; first match wins. */
export function matchRoutes(
  routes: readonly Route[],
  pathname: string,
): Match | undefined {
  const target = trim(pathname);
  let segments: string[];
  let captured: string[] | null | undefined;
  function test(route: Route) {
    const path = trim(route.path);
    let parts = patterns.get(path);
    if (parts === undefined) {
      if (patterns.size === 256) patterns.clear();
      parts = /[:*]/.test(path) ? path.split("/") : null;
      patterns.set(path, parts);
    }
    if (parts) segments ??= target.split("/");
    // Reject failed candidates before allocating params or decoding any
    // leading parameters shared with the eventual match.
    const matches = !parts
      ? path === target
      : (parts.length === segments.length || parts.at(-1) === "*") &&
        parts.every(
          (part, i) =>
            part === segments[i] ||
            part === "*" ||
            (part.startsWith(":") && segments[i]),
        );
    if (matches) captured = parts;
    return matches;
  }
  const route =
    routes.length > linearRouteLimit && indexedMatch
      ? indexedMatch(routes, (segments = target.split("/")), test)
      : routes.find(test);
  if (!route) return;
  const params: Params = {};
  captured?.forEach((part, i) => {
    if (part === "*") params["*"] = segments.slice(i).join("/");
    if (!part.startsWith(":")) return;
    const value = segments[i];
    params[part.slice(1)] = value.includes("%")
      ? new URLSearchParams(
          `=${value.replace(/[+&]/g, encodeURIComponent)}`,
        ).get("")!
      : value;
  });
  return { route, params };
}

// Static segments outrank the end of a pattern, then parameters, then splats.
function segmentRank(part: string | undefined): number {
  if (part === "*") return 0;
  if (part?.startsWith(":")) return 1;
  return part === undefined ? 2 : 3;
}

/** Order route patterns so more specific patterns match first. */
export function compareRoutePaths(left: string, right: string): number {
  const a = trim(left).split("/");
  const b = trim(right).split("/");
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = segmentRank(b[index]) - segmentRank(a[index]);
    if (difference) return difference;
  }
  return 0;
}

// The server exposes bound handlers for direct calls through router.routes.
// Inside the router we can construct the scoped GET once, without cloning a
// second Request. Browser bundles never register any scoped loaders.
interface ScopedLoader {
  handler: DataFunction;
  input: Request;
}

let loaders: WeakMap<DataFunction, ScopedLoader> | undefined;
export function scopeLoader(bound: DataFunction, scope: ScopedLoader) {
  (loaders ??= new WeakMap()).set(bound, scope);
}

// Page, fetcher and speculative reads share the same request contract.
export function callRoute(
  match: Match,
  url: URL,
  getSignal: () => AbortSignal,
  reason: DataArgs["reason"],
  body?: FormData,
  method?: string,
): unknown {
  const { route, params } = match;
  const fn = body
    ? (route.clientAction ?? route.action)
    : (route.clientLoader ?? route.loader);
  if (!fn) return body && Error("No action");
  // A params-only loader never needs a Fetch request. Capture the URL now,
  // and keep FormData serialization and credential validation eager.
  const href = url.href;
  const scope = loaders && !body ? loaders.get(fn as DataFunction) : undefined;
  const headers = scope ? new Headers(scope.input.headers) : undefined;
  const parent = scope
    ? AbortSignal.any([scope.input.signal, getSignal()])
    : undefined;
  const makeRequest = () =>
    new Request(href, {
      signal: parent ?? getSignal(),
      method: body && method,
      body,
      ...(headers && { headers }),
    });
  let request =
    body || url.username || url.password ? makeRequest() : undefined;
  let signal = parent;
  return (scope?.handler ?? (fn as DataFunction))({
    reason,
    ...(nestedCapability && {
      revalidation: nestedCapability.get(getSignal()),
    }),
    get request() {
      return (request ??= makeRequest());
    },
    set request(value: Request) {
      request = value;
    },
    params,
    get signal() {
      return (signal ??= getSignal());
    },
    set signal(value: AbortSignal) {
      signal = value;
    },
  });
}
