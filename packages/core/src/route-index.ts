import type { Match, Route } from "./types.ts";

interface RouteIndex {
  paths: string[];
  groups: Map<string, number[]>;
}

// Index definitions, never request URLs, parameters or handler results.
const indexes = new WeakMap<readonly Route[], RouteIndex | null>();
const depth = 8;

/** @smolter/route-index */
export function indexedMatch(
  routes: readonly Route[],
  segments: string[],
  test: (route: Route) => Match | undefined,
): Match | undefined | false {
  let index = indexes.get(routes);
  // One-off tables, such as a single SSR request, need no index.
  if (index === undefined) {
    indexes.set(routes, null);
    return false;
  }
  if (index?.paths.length !== routes.length) {
    const groups = new Map<string, number[]>();
    const paths = routes.map(({ path }, i) => {
      // Prefer a new literal, even if it follows one or more parameters.
      // A fully dynamic pattern always belongs to the fallback group.
      let key = "";
      for (const part of path.split("/", depth)) {
        if (!part || part[0] === ":" || part === "*") continue;
        key = part;
        if (!groups.has(key)) break;
      }
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(i);
      return path;
    });
    index = { paths, groups };
    indexes.set(routes, index);
  }
  let first = routes.length - 1;
  let match: Match | undefined;
  // A less specific pattern can precede a more specific route.
  for (const key of new Set(segments.slice(0, depth)).add("")) {
    for (const i of index.groups.get(key) ?? []) {
      if (i > first) break;
      const candidate = test(routes[i]);
      if (!candidate) continue;
      first = i;
      match = candidate;
      break;
    }
  }
  // Only paths up to the winner can change the result. Discovery can reorder
  // the table and manual routes can be edited in place, even at the same length.
  for (let i = 0; i <= first; i++) {
    if (routes[i].path === index.paths[i]) continue;
    indexes.set(routes, null);
    return false;
  }
  return match;
}
