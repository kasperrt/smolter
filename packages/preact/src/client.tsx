/**
 * Preact document hydration, browser history and deployment recovery.
 *
 * @module
 */

import {
  type MountApplicationOptions,
  prepareApplication,
} from "@smolter/client/mount";
import { type Router, safeWrapAsync } from "@smolter/core";
import { documentHydration } from "@smolter/core/capabilities";
import { namespace } from "@smolter/core/namespace";
import { hydrate, render } from "preact";
import { flushSync } from "preact/compat";
import type { AppRoute, RootModule } from "./route-types.ts";
import { RouterApplication } from "./router.tsx";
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
  const { router, rootStore, hydration } = await prepareApplication(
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
  };
  if (documentHydration && hydration) {
    // Explicitly unmanaged head nodes must not participate in positional hydration.
    const preserved = Array.from(
      document.querySelectorAll(
        `head > [data-${namespace}-preserve], body > [data-${namespace}-stream]`,
      ),
      (node) => ({ node, next: node.nextSibling, parent: node.parentNode! }),
    );
    for (const { node } of preserved) node.remove();
    const { error } = await safeWrapAsync(
      () =>
        hydrate(
          createElement(RouterApplication, { ...props, document: true }),
          document,
        ),
      true,
    );
    for (const { node, next, parent } of preserved.reverse())
      parent.insertBefore(node, next?.parentNode === parent ? next : null);
    if (error) throw error.cause ?? error;
    return router;
  }
  const target = document.getElementById("root");
  if (target)
    render(
      createElement(RouterApplication, { ...props, streaming: false }),
      target,
    );
  return router;
}
