/**
 * React document hydration, browser history and deployment recovery.
 *
 * @module
 */

import {
  type MountApplicationOptions,
  prepareApplication,
} from "@smolter/client/mount";
import type { Router } from "@smolter/core";
import { documentHydration } from "@smolter/core/capabilities";
import { flushSync } from "react-dom";
import { createRoot, hydrateRoot } from "react-dom/client";
import type { AppRoute, RootModule } from "./route-types.ts";
import { RouterApplication } from "./router.ts";
import { createElement } from "./runtime.ts";

export * from "@smolter/client";
export type { MountApplicationOptions } from "@smolter/client/mount";
export { configureApplication } from "@smolter/core/environment";

/** Create the browser application router and hydrate the document, installing recovery before initial lazy loading. */
export async function mountApplication(
  routes: AppRoute[],
  rootModule?: RootModule,
  options: boolean | MountApplicationOptions = false,
): Promise<Router> {
  const { router, rootStore, hydration, payload } = await prepareApplication(
    routes,
    rootModule,
    options,
    flushSync,
  );
  const props = {
    // The router's table also receives routes discovered after mounting.
    routes: router.routes as AppRoute[],
    router,
    root: hydration?.root,
    rootModule,
    rootStore,
    rootError: hydration?.rootError,
    initialData: payload,
  };
  const target = document.getElementById("root");
  const mounted =
    documentHydration && hydration
      ? hydrateRoot(
          document,
          createElement(RouterApplication, { ...props, document: true }),
        )
      : target && createRoot(target);
  if (mounted) {
    if (!documentHydration || !hydration)
      mounted.render(createElement(RouterApplication, props));
    const cleanup = router.dispose;
    router.dispose = () => {
      mounted.unmount();
      cleanup();
    };
  }
  return router;
}
