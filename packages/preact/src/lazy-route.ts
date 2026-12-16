/**
 * On-demand Preact route modules with shared intent prefetching.
 *
 * @module
 */

import {
  createLazyPage,
  createLazyRoute,
  type LazyRouteOptions,
  type PageExports,
  type PageSource,
} from "@smolter/client/lazy-route";
import type { RouteModule } from "@smolter/core";
import { routeFor } from "@smolter/core/match";
import { useRouter, useSnapshot } from "./context.ts";
import type { AppRoute } from "./route-types.ts";
import type { ErrorProps } from "./routes.ts";
import { type ComponentType, createElement } from "./runtime.ts";

export type { LazyRouteOptions } from "@smolter/client/lazy-route";

/** Browser exports for a component-only page. */
export interface PageModule extends PageExports {
  default: ComponentType;
}

/** Browser exports of a loaded route module. */
export type LoadedRoute = RouteModule & Pick<AppRoute, "meta">;

/** A lazily imported application route. */
export interface LazyAppRoute extends AppRoute {
  resolveComponent: () => ComponentType | undefined;
}

// A shared wrapper preserves component identity across routes using the same view.
function LazyView() {
  const route = routeFor(
    useRouter(),
    useSnapshot((state) => state.path),
  ) as LazyAppRoute | undefined;
  const Component = route?.resolveComponent();
  return Component && createElement(Component, {});
}

/** Import a view on demand, optionally calling a separately supplied loader or action. */
export function lazyPage(
  path: string,
  ...[importer, handlers]: PageSource<PageModule>
): LazyAppRoute {
  return createLazyPage<ComponentType>(path, importer, LazyView, handlers);
}

/** Create a route that imports its module on demand and shares the import with intent prefetching. */
export function lazyRoute(
  options: LazyRouteOptions,
  importer: () => Promise<LoadedRoute>,
): LazyAppRoute {
  return createLazyRoute(options, importer, LazyView, (component, error) =>
    createElement(component as ComponentType<ErrorProps>, { error }),
  );
}
