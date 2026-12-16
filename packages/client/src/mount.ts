import {
  createDataRouter,
  matchRoutes,
  type Route,
  type RouteDiscovery,
  type Snapshot,
  safeWrapAsync,
} from "@smolter/core";
import {
  deploymentRecovery,
  documentHydration,
  hashHistory,
  prepareHandlers,
  rootData,
} from "@smolter/core/capabilities";
import { restoreError } from "@smolter/core/errors";
import { connectNavigation } from "@smolter/core/navigation";
import { mapHandlers, prepareRoutes } from "@smolter/core/prepare-routes";
import { retainRoute } from "@smolter/core/presentation";
import { createStore } from "@smolter/core/store";
import { transportResult } from "@smolter/core/transport";
import {
  type DeploymentOptions,
  recoverDeployment,
  watchDeployment,
} from "./deployment.ts";
import { connectHashHistory, hashURL } from "./hash-history.ts";
import { hydrationPayload, readHydration } from "./hydration.ts";
import { attachRootData } from "./root-data.ts";

/** Browser hydration settings for hash history, deployment recovery and deferred-data timeout. */
export interface MountApplicationOptions {
  hash?: boolean;
  /** Set false to mount a client-only app in #root and skip reading a server document. */
  hydrate?: boolean;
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
    hydrate = true,
    deployment = null,
    deferredTimeout,
    discover,
  } = typeof options === "boolean" ? { hash: options } : options;
  const initialURL =
    hashHistory && hash ? hashURL(location.hash) : new URL(location.href);
  // Without client handlers the generated modules return only a view
  // import or transport JSON. Neither contains deferred fields.
  const routes = prepareHandlers
    ? prepareRoutes(definitions, false, prepareHandlers)
    : mapHandlers(definitions, (value) => transportResult(value) ?? value);
  const payload = documentHydration && hydrate ? hydrationPayload() : undefined;
  const initial =
    documentHydration && payload
      ? readHydration(payload, deferredTimeout)
      : undefined;
  const hydration: Hydration | undefined = initial?.hydration;
  if (documentHydration && hydration?.snapshot.error)
    hydration.snapshot.error =
      restoreError(hydration.snapshot.error) ?? Error();
  const router = createDataRouter(routes, {
    browser: !hash,
    url: initialURL.href,
    ...(hydration && { hydrationData: hydration.snapshot }),
    ...(prepareHandlers &&
      discover && {
        discover: {
          attach: (table, host, cache) =>
            discover.attach(table, host, cache, (found) =>
              prepareRoutes([...found]),
            ),
        },
      }),
  });
  if (documentHydration && initial) {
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
  const rootStore = rootData
    ? attachRootData(router, hydration?.root, rootModule)
    : createStore(hydration?.root);
  return { router, rootStore, hydration, payload };
}
