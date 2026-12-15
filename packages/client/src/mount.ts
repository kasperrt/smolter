import {
  createDataRouter,
  matchRoutes,
  type Route,
  type RouteDiscovery,
  type Snapshot,
  safeWrapAsync,
} from "@smolter/core";
import { errorData } from "@smolter/core/errors";
import { connectNavigation } from "@smolter/core/navigation";
import { prepareRoutes } from "@smolter/core/prepare-routes";
import { retainRoute } from "@smolter/core/presentation";
import {
  type DeploymentOptions,
  recoverDeployment,
  watchDeployment,
} from "./deployment.ts";
import { connectHashHistory, hashURL } from "./hash-history.ts";
import { hydrationPayload, readHydration } from "./hydration.ts";
import { deploymentRecovery, hashHistory } from "./mount-capabilities.ts";
import { attachRootData } from "./root-data.ts";

/** Browser hydration settings for hash history, deployment recovery and deferred-data timeout. */
export interface MountApplicationOptions {
  hash?: boolean;
  deployment?: DeploymentOptions | null;
  /** Total initial deferred-data budget in integer milliseconds; not an inactivity timeout. Defaults to 8,000. */
  deferredTimeout?: number;
  /** Route discovery from virtual:smolter/routes; protected deep links are discovered before hydration. */
  discover?: RouteDiscovery;
}

interface BrowserRoute extends Route {
  routePath?: string;
  preload?: () => Promise<void>;
}

/** Serialized root data and route snapshot used to hydrate without repeating initial loaders. */
export interface Hydration {
  rootError?: boolean;
  root: unknown;
  snapshot: Snapshot;
}

export async function prepareApplication(
  definitions: BrowserRoute[],
  rootModule: Parameters<typeof attachRootData>[2],
  options: boolean | MountApplicationOptions,
  flushSync: Parameters<typeof retainRoute>[1],
) {
  const {
    hash = false,
    deployment = null,
    deferredTimeout,
    discover,
  } = typeof options === "boolean" ? { hash: options } : options;
  const initialURL =
    hashHistory && hash ? hashURL(location.hash) : new URL(location.href);
  const routes = prepareRoutes(definitions);
  const payload = hydrationPayload();
  const initial = payload ? readHydration(payload, deferredTimeout) : undefined;
  const hydration: Hydration | undefined = initial?.hydration;
  if (hydration?.snapshot.error)
    hydration.snapshot.error = Object.assign(
      new Error(hydration.snapshot.error.message),
      errorData(hydration.snapshot.error),
    );
  const router = createDataRouter(routes, {
    browser: !hash,
    url: initialURL.href,
    ...(hydration && { hydrationData: hydration.snapshot }),
    ...(discover && {
      discover: {
        attach: (table, host, cache) =>
          discover.attach(table, host, cache, (found) =>
            prepareRoutes([...found]),
          ),
      },
    }),
  });
  if (initial) {
    const dispose = router.dispose;
    router.dispose = () => {
      initial.dispose();
      dispose();
    };
  }
  // A protected deep link joins the route table before its module preloads.
  if (router.discover) await router.discover(initialURL.href);
  const initialRoute = matchRoutes(router.routes, initialURL.pathname)?.route as
    | BrowserRoute
    | undefined;
  if (initialRoute?.preload) {
    const { error: preloadError } = await safeWrapAsync(
      () => initialRoute.preload!(),
      true,
    );
    if (preloadError) {
      router.dispose();
      if (deploymentRecovery && deployment)
        await recoverDeployment(deployment, initialURL);
      throw preloadError.cause ?? preloadError;
    }
  }
  if (deploymentRecovery && deployment) watchDeployment(router, deployment);
  if (hashHistory && hash) connectHashHistory(router);
  retainRoute(router, flushSync);
  connectNavigation(router);
  const rootStore = attachRootData(router, hydration?.root, rootModule);
  return { router, rootStore, hydration, payload };
}
