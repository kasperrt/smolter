/**
 * Optional browser transport for server loaders and actions.
 * @module
 */

import type {
  ClientActionArgs,
  ClientLoaderArgs,
  DataArgs,
  Route,
  RouteModule,
} from "@smolter/core";

import { namespace } from "@smolter/core/namespace";
import { dataURL } from "@smolter/core/transport";

export type { ClientActionArgs, ClientLoaderArgs } from "@smolter/core";
export { deserialize } from "./deserialize.ts";

/** Browser-safe route exports, excluding server implementation code. */
export interface ClientRouteModule {
  id?: string;
  default?: unknown;
  HydrateFallback?: unknown;
  ErrorBoundary?: unknown;
  clientLoader?(args: ClientLoaderArgs): unknown;
  clientAction?(args: ClientActionArgs): unknown;
  shouldRevalidate?: RouteModule["shouldRevalidate"];
}

/** Select the server loader and action proxies available on a browser route. */
export interface ServerHandlers {
  loader?: boolean;
  action?: boolean;
  /** Legacy application-scoped endpoint. Omit to use the route .__smolter suffix. */
  dataEndpoint?: string;
}

/** Read or submit a server route through the same-origin data transport. */
export async function requestRouteData(
  { request, signal }: DataArgs,
  dataEndpoint?: string,
): Promise<unknown> {
  const url = new URL(request.url);
  const response = await fetch(dataURL(url, dataEndpoint), {
    method: request.method,
    mode: "same-origin",
    signal,
    ...(request.method !== "GET" && { body: await request.formData() }),
  });
  const location = response.headers.get(`X-${namespace}-Redirect`);
  if (location)
    return new Response(null, {
      status: 303,
      headers: { Location: location },
    });
  const data = await response.json();
  if (!response.ok) return new Error(data.error ?? "Route request failed");
  return data;
}

/** Browser transport for server routes. File-router builds generate this call. */
export function serverRoute<M extends RouteModule = RouteModule>(
  path: string,
  module: ClientRouteModule,
  handlers: ServerHandlers = { loader: true, action: true },
): Route<M> {
  const endpoint = handlers.dataEndpoint;
  const remote = (args: DataArgs) => requestRouteData(args, endpoint);
  return {
    ...module,
    path,
    ...(handlers.loader && { loader: remote }),
    ...(handlers.action && { action: remote }),
    ...(module.clientLoader && {
      clientLoader: (args: DataArgs) =>
        module.clientLoader!({ ...args, serverLoader: () => remote(args) }),
    }),
    ...(module.clientAction && {
      clientAction: (args: DataArgs) => {
        const request = args.request.clone();
        return module.clientAction!({
          ...args,
          serverAction: () => remote({ ...args, request: request.clone() }),
        });
      },
    }),
  } as Route<M>;
}

export {
  type DeploymentOptions,
  recoverDeployment,
  watchDeployment,
} from "./deployment.ts";
