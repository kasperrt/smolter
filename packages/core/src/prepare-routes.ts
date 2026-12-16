import { safeWrapAsync } from "./errors.ts";
import { normalizeResult } from "./responses.ts";
import type { DataFunction, Route } from "./types.ts";

type AppRoute = Route & { routePath?: string; preload?: () => Promise<void> };

export function prepareRoutes(
  routes: AppRoute[],
  preserveDeferred = false,
  clientHandlers: true | readonly boolean[] = true,
): AppRoute[] {
  return mapHandlers(routes, async (value, clientLoader, index) => {
    const local = clientHandlers === true || clientHandlers[index] !== false;
    const data = await normalizeResult(
      value,
      local && !preserveDeferred && !clientLoader,
    );
    if (local && clientLoader) observeDeferred(data);
    return data;
  });
}

export function mapHandlers(
  routes: AppRoute[],
  normalize: (value: unknown, clientLoader: boolean, index: number) => unknown,
): AppRoute[] {
  return routes.map((route, index) => {
    const wrapped: AppRoute = {
      ...route,
      path: route.routePath ?? route.path,
    };
    for (const key of [
      "loader",
      "action",
      "clientLoader",
      "clientAction",
    ] as const) {
      const handler = route[key] as DataFunction | undefined;
      if (!handler) continue;
      wrapped[key] = async (args) => {
        let value: unknown;
        const { error } = await safeWrapAsync(async () => {
          value = await handler(args);
        });
        return normalize(
          error ? error.cause : value,
          key === "clientLoader",
          index,
        );
      };
    }
    return wrapped;
  });
}

// Observe abandoned/speculative rejections without replacing consumer promises.
function observeDeferred(value: unknown, seen = new WeakSet<object>()) {
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  if (value instanceof Promise) {
    const observe = async () => {
      const { data } = await safeWrapAsync(() => value);
      observeDeferred(data, seen);
    };
    void observe();
    return;
  }
  if (
    Array.isArray(value) ||
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    for (const field of Object.values(value)) observeDeferred(field, seen);
  }
}
