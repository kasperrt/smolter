import type { Route } from "./types.ts";

interface RouteIndex {
  paths: string[];
  groups: Record<string, number[]>;
}

// Shallow copies can share the index. Keep only patterns and positions, never
// handler references or request values. Validate every potentially earlier path.
const indexes = new WeakMap<Route, RouteIndex>();

/** @smolter/route-index */
export function indexedMatch(
  routes: readonly Route[],
  segments: string[],
  test: (route: Route) => boolean,
): Route | undefined {
  const head = routes[0];
  let index = indexes.get(head);
  if (index?.paths.length !== routes.length) {
    const groups: RouteIndex["groups"] = Object.create(null);
    const paths = routes.map(({ path }, i) => {
      const key =
        path
          .split("/", 8)
          .find(
            (part) => part && part[0] !== ":" && part !== "*" && !groups[part],
          ) ?? "";
      (groups[key] ??= []).push(i);
      return path;
    });
    index = { paths, groups };
    indexes.set(head, index);
  }
  let first = routes.length;
  for (const key of segments.slice(0, 8).concat("")) {
    first =
      index.groups[key]?.find((i) => i < first && test(routes[i])) ?? first;
  }
  const paths = index.paths;
  for (let i = 0; i < first; i++) {
    if (routes[i].path === paths[i]) continue;
    indexes.delete(head);
    return routes.find(test);
  }
  return routes[first];
}
