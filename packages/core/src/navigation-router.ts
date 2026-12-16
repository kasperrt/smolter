import { browserHistory } from "./capabilities.ts";
import { matchRoutes } from "./match.ts";
import type {
  NavigateOptions,
  Route,
  Router,
  RouterOptions,
  Snapshot,
} from "./types.ts";
import { sameOrigin } from "./url.ts";

/** Navigation and subscriptions without the loader/action engine. */
export type NavigationRouter = Pick<
  Router,
  "routes" | "getSnapshot" | "subscribe" | "start" | "navigate" | "dispose"
>;

/** Route modules for navigation only; data handlers require createDataRouter. */
export type NavigationRoute = Route & {
  loader?: never;
  action?: never;
  clientLoader?: never;
  clientAction?: never;
  shouldRevalidate?: never;
};

/** Initial URL and optional browser history for navigation-only routing. */
export type NavigationRouterOptions = Pick<RouterOptions, "url" | "browser">;

/** Create a route matcher and history store without data requests or fetchers. */
export function createRouter(
  routes: readonly NavigationRoute[],
  { browser: historyEnabled, url }: NavigationRouterOptions = {},
): NavigationRouter {
  const browser =
    browserHistory && historyEnabled && typeof window !== "undefined";
  const listeners = new Set<() => void>();
  let users = 0;
  let snapshot: Snapshot;
  let current: URL;
  function update(url: URL) {
    if (url.href === current?.href) return;
    current = url;
    const match = matchRoutes(routes, url.pathname);
    snapshot = {
      url: url.href,
      path: match?.route.path,
      params: match?.params ?? {},
      state: "idle",
      loaded: true,
    };
    for (const listener of listeners) listener();
  }
  update(new URL(url ?? (browser ? location.href : "/"), "http://localhost"));
  const pop = () => update(new URL(location.href));
  function listen(on: boolean) {
    if (!browser) return;
    const change = on ? addEventListener : removeEventListener;
    change("popstate", pop);
    change("hashchange", pop);
    if (on) pop();
  }
  return {
    routes,
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start() {
      if (!users++) listen(true);
      return () => {
        if (!--users) listen(false);
      };
    },
    async navigate(href: string, operation?: NavigateOptions) {
      const url = URL.parse(href, current);
      if (!url || !sameOrigin(url, current)) return;
      if (browser)
        history[operation?.replace ? "replaceState" : "pushState"](
          operation?.state ?? null,
          "",
          url,
        );
      update(url);
    },
    dispose() {
      listeners.clear();
      listen(false);
    },
  };
}
