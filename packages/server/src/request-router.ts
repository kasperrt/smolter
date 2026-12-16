import {
  type DataFunction,
  type Match,
  matchRoutes,
  type Route,
  type Router,
  type Snapshot,
} from "@smolter/core";
import { scopeLoader, scopeRoutes } from "@smolter/core/match";
import { createRouterEngine } from "@smolter/core/router";

interface DocumentMatch {
  match?: Match;
  module?: Route;
}

export async function requestRouter(
  routes: readonly Route[],
  input: string | Request,
  document?: DocumentMatch,
): Promise<Router> {
  const url = typeof input === "string" ? input : input.url;
  const wrap = (
    handler?: DataFunction,
    reading = false,
  ): DataFunction | undefined => {
    if (!handler || typeof input === "string") return handler;
    const bound: DataFunction = (args) => {
      const signal = AbortSignal.any([input.signal, args.signal]);
      const request = new Request(args.request, { signal });
      input.headers.forEach((value, name) => {
        if (!request.headers.has(name)) request.headers.set(name, value);
      });
      return handler({ ...args, request, signal });
    };
    if (reading) scopeLoader(bound, { handler, input });
    return bound;
  };
  // Share only the original route index. Bound handlers, signals and headers
  // belong to this request, including redirects, fetchers and later navigation.
  const bound = new Map<Route, Route>();
  function bind(route: Route): Route {
    const existing = bound.get(route);
    if (existing) return existing;
    const definition =
      document?.match?.route === route ? document.module! : route;
    const module = {
      ...definition,
      clientLoader: undefined,
      clientAction: undefined,
      loader: wrap(definition.loader, true),
      action: wrap(definition.action),
    };
    bound.set(route, module);
    return module;
  }
  let modules: Route[] | undefined;
  let initial = document;
  const lookup: typeof matchRoutes = (table, path) => {
    if (modules) return matchRoutes(modules, path);
    const match = initial ? initial.match : matchRoutes(table, path);
    initial = undefined;
    if (match) return { route: bind(match.route), params: match.params };
  };
  const find = (path: string | undefined) => {
    if (modules) return modules.find((route) => route.path === path);
    if (document?.match && document.match.route.path === path)
      return bind(document.match.route);
    const route = routes.find((route) => route.path === path);
    if (route) return bind(route);
  };
  function create(hydrationData?: Snapshot) {
    const router = createRouterEngine(routes, { url, hydrationData }, lookup);
    // Preserve the public request-specific array for consumers that enumerate it.
    Object.defineProperty(router, "routes", {
      get: () => (modules ??= routes.map(bind)),
    });
    scopeRoutes(router, find);
    return router;
  }
  const router = create();
  await router.navigate(url);
  const snapshot = router.getSnapshot();
  if (
    !snapshot.error &&
    snapshot.data === undefined &&
    routes.some(
      (route) =>
        route.path === snapshot.path && route.clientLoader && !route.loader,
    )
  ) {
    router.dispose();
    return create({ ...snapshot, loaded: false, state: "loading" });
  }
  return router;
}
