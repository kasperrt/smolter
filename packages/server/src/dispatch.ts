import {
  type Match,
  matchRoutes,
  type Route,
  safeWrapAsync,
} from "@smolter/core";
import { errorData } from "@smolter/core/errors";
import { namespace } from "@smolter/core/namespace";
import {
  type DataResponse,
  normalizeResult,
  resolveData,
} from "@smolter/core/responses";
import { privateResponse } from "./private-response.ts";
import { requestPolicy } from "./request-policy.ts";

const routeDataMarker = Symbol.for(`${namespace}.routeData`);

function isRouteData(value: unknown): value is DataResponse<unknown> {
  return Boolean(
    value &&
      typeof value === "object" &&
      Reflect.get(value, routeDataMarker) === true,
  );
}

export interface ServerRoute extends Route {
  routePath?: string;
}

// Generated routes already have their canonical paths. Only manual overrides
// require a separate table, and only the overridden entries need copying.
export function serverPaths(routes: readonly ServerRoute[]) {
  for (const route of routes) {
    if (route.routePath != null)
      return routes.map((item) =>
        item.routePath == null ? item : { ...item, path: item.routePath },
      );
  }
  return routes;
}

export async function dispatchMatched(
  request: Request,
  match: Match | undefined,
  document: boolean,
): Promise<Response> {
  if (!match) return Response.json({ error: "No route" }, { status: 404 });
  const handler =
    request.method === "GET" || request.method === "HEAD"
      ? match.route.loader
      : match.route.action;
  if (!handler) return Response.json({ error: "No handler" }, { status: 405 });
  const { data, error } = await safeWrapAsync(async () => ({
    value: await handler({
      request,
      params: match.params,
      signal: request.signal,
    }),
  }));
  const cause = error?.cause;
  const value = error
    ? cause instanceof Error || cause instanceof Response
      ? cause
      : error
    : data!.value;
  if (value instanceof Response) {
    const location = value.headers.get("Location");
    if (document) return value;
    if (!location) {
      if (value.ok) return value;
      return Response.json({
        __routeError: {
          message: await value.text(),
          status: value.status,
          statusText: value.statusText,
        },
      });
    }
    const headers = new Headers(value.headers);
    headers.delete("Location");
    headers.set(`X-${namespace}-Redirect`, location);
    return new Response(null, { headers });
  }
  if (value instanceof Error)
    return Response.json({
      __routeError: errorData(value),
    });
  if (isRouteData(value)) {
    return Response.json(
      await resolveData(value.value),
      document ? value.init : { headers: value.init.headers },
    );
  }
  return Response.json((await normalizeResult(value)) ?? null);
}

/** Dispatch a normalized application URL to its route loader or action and return an HTTP response. */
export async function dispatchRoute(
  request: Request,
  routes: readonly ServerRoute[],
  document = false,
): Promise<Response> {
  const response =
    requestPolicy(request) ??
    (await dispatchMatched(
      request,
      matchRoutes(serverPaths(routes), new URL(request.url).pathname),
      document,
    ));
  return document ? response : privateResponse(response);
}
