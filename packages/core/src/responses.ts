/**
 * HTTP response helpers and loader result normalization.
 *
 * @module
 */

import { namespace } from "./namespace.ts";
import { resolveTree } from "./resolve.ts";
import { transportResult } from "./transport.ts";

/** Normalized route failure with an HTTP status, status text and optional response data. */
export interface RouteError extends Error {
  status: number;
  statusText: string;
  data?: unknown;
}

/** Loader value paired with HTTP response metadata. */
export interface DataResponse<T> {
  value: T;
  init: ResponseInit;
  __routeData: true;
}

const routeDataMarker = Symbol.for(`${namespace}.routeData`);

function isRouteData(value: unknown): value is DataResponse<unknown> {
  return Boolean(
    value &&
      typeof value === "object" &&
      Reflect.get(value, routeDataMarker) === true,
  );
}

/** Wrap loader data with HTTP status and headers without creating a Response body. */
export function data<T>(value: T, init: ResponseInit = {}): DataResponse<T> {
  return Object.defineProperty(
    { value, init, __routeData: true } as DataResponse<T>,
    routeDataMarker,
    { value: true },
  );
}

/** Create an empty redirect Response with a Location header; defaults to HTTP 302. */
export function redirect(
  location: string,
  init: number | ResponseInit = 302,
): Response {
  const options = typeof init === "number" ? { status: init } : init;
  const headers = new Headers(options.headers);
  headers.set("Location", location);
  return new Response(null, {
    ...options,
    status: options.status ?? 302,
    headers,
  });
}

/** Identify normalized Error objects carrying an HTTP status. */
export function isRouteErrorResponse(value: unknown): value is RouteError {
  return value instanceof Error && "status" in value;
}

/** Normalize transport responses and wrapped data, optionally resolving nested deferred values. */
export async function normalizeResult(
  value: unknown,
  resolveDeferred = true,
): Promise<unknown> {
  const response = transportResult(value);
  if (response) return response;
  if (isRouteData(value)) value = value.value;
  return resolveDeferred ? resolveData(value) : value;
}

// Smolter transfers JSON snapshots. Resolve deferred fields before serialization.
/** Recursively resolve promises in arrays and plain objects before JSON serialization. */
export async function resolveData(value: unknown): Promise<unknown> {
  return resolveTree(await value, resolveData);
}
