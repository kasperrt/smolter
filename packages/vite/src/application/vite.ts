import { safeWrapAsync } from "@smolter/core";
import { dataSuffix } from "@smolter/core/namespace";
import { dataTarget, requestURL } from "@smolter/core/transport";
import { send, webRequest } from "@smolter/server/http";
import { routerPlugin } from "@smolter/vite";
import type { Plugin, UserConfig } from "vite";
import { configuredNamespace } from "../namespace.ts";
import { browserBoundary } from "./browser-boundary.ts";
import { lazyFiles, type RouteDiscoveryBuildOptions } from "./lazy-files.ts";

export interface ApplicationOptions {
  directory?: string;
  framework?: "react" | "preact";
  dataEndpoint?: string;
  /** Maximum development request-body bytes. Defaults to 1 MiB. */
  maxBodySize?: number;
  ssr?: boolean;
  splitRoutes?: boolean;
  resourceRequest?: (url: string) => boolean;
  /** Client-visible identifier prefix; see routerPlugin. Defaults to "smolter". */
  namespace?: string;
  /** Withhold protected routes from production browser output until the server authorizes them. Requires splitRoutes. */
  routeDiscovery?: RouteDiscoveryBuildOptions;
}
export const preactConfig: UserConfig = {
  resolve: {
    alias: [
      {
        find: /^react\/jsx-dev-runtime$/,
        replacement: "preact/jsx-dev-runtime",
      },
      { find: /^react\/jsx-runtime$/, replacement: "preact/jsx-runtime" },
      { find: /^react-dom\/client$/, replacement: "preact/compat/client" },
      { find: /^react-dom\/server$/, replacement: "preact-render-to-string" },
      { find: /^react-dom$/, replacement: "preact/compat" },
      { find: /^react$/, replacement: "preact/compat" },
    ],
    dedupe: ["preact", "@kasperrt/smolter"],
  },
  ssr: {
    noExternal: ["@kasperrt/smolter"],
  },
  optimizeDeps: {
    include: ["preact", "preact/hooks", "preact/compat", "preact/jsx-runtime"],
  },
};

export function applicationPlugins({
  directory = "src/routes",
  framework = "preact",
  dataEndpoint,
  maxBodySize,
  ssr = true,
  splitRoutes = true,
  resourceRequest,
  namespace,
  routeDiscovery,
}: ApplicationOptions = {}): Plugin[] {
  if (routeDiscovery && !splitRoutes)
    throw new TypeError("routeDiscovery requires splitRoutes");
  let suffix = dataSuffix();
  const application: Plugin = {
    name: "smolter-application",
    enforce: "pre",
    config: () =>
      framework === "preact"
        ? preactConfig
        : {
            resolve: { dedupe: ["react", "react-dom", "@kasperrt/smolter"] },
            ssr: { noExternal: ["@kasperrt/smolter"] },
          },
    configResolved(config) {
      suffix = dataSuffix(configuredNamespace(config));
    },
    transformIndexHtml: {
      order: "post",
      handler(html, context) {
        if (!context.server || !ssr) return html;
        // Vite prepends its client ahead of the SSR head. That shifts Preact's
        // hydration order and detaches loaded stylesheets while moving nodes.
        // Keep development-only scripts after the application document instead.
        const client = html.match(
          /\s*<script\b[^>]*src="[^"]*\/@vite\/client"[^>]*><\/script>\s*/,
        )?.[0];
        if (!client) return html;
        return html
          .replace(client, () => "")
          .replace("</body>", () => `${client.trim()}</body>`);
      },
    },
    configureServer(server) {
      // Own the HTTP adapter so redirects retain authentication cookies.
      server.middlewares.use(async (incoming, outgoing, next) => {
        const run = async () => {
          const url = requestURL(incoming.url);
          if (url instanceof Error)
            return send(
              new Response(url.message, {
                status: 400,
                headers: { Connection: "close" },
              }),
              outgoing,
            );
          const target = dataTarget(url, dataEndpoint, suffix);
          if (target === undefined) return next();
          outgoing.setHeader("Cache-Control", "private, no-store");
          if (target instanceof Error)
            return send(
              new Response(target.message, { status: 400 }),
              outgoing,
            );
          const request = await webRequest(
            incoming,
            outgoing,
            target,
            maxBodySize,
          );
          const [{ default: routes }, { dispatchRoute }] = await Promise.all([
            server.ssrLoadModule("virtual:smolter/routes"),
            server.ssrLoadModule(`@kasperrt/smolter/${framework}/server`),
          ]);
          await send(await dispatchRoute(request, routes), outgoing);
        };
        const { error } = await safeWrapAsync(run);
        if (error?.cause instanceof Response)
          return send(error.cause, outgoing);
        if (error) next(error);
      });
      if (!ssr) return;
      return () => {
        server.middlewares.use(async (incoming, outgoing, next) => {
          if (
            !incoming.headers.accept?.includes("text/html") &&
            !resourceRequest?.(incoming.originalUrl ?? incoming.url ?? "")
          )
            return next();
          outgoing.setHeader("Cache-Control", "private, no-store");
          const run = async () => {
            const request = await webRequest(
              incoming,
              outgoing,
              undefined,
              maxBodySize,
            );
            const entry = await server.ssrLoadModule("/src/entry.server.tsx");
            const response: Response = await entry.default(
              request,
              "/src/entry.client.tsx",
            );
            if (!response.headers.get("Content-Type")?.includes("text/html"))
              return send(response, outgoing);
            const html = await server.transformIndexHtml(
              incoming.url!,
              await response.text(),
            );
            await send(
              new Response(html, {
                status: response.status,
                headers: response.headers,
              }),
              outgoing,
            );
          };
          const { error } = await safeWrapAsync(run);
          if (error?.cause instanceof Response)
            return send(error.cause, outgoing);
          if (error) next(error);
        });
      };
    },
  };
  return [
    application,
    browserBoundary(framework),
    ...(splitRoutes
      ? [lazyFiles(directory, dataEndpoint, framework, routeDiscovery)]
      : []),
    routerPlugin({
      directory,
      framework,
      dataEndpoint,
      maxBodySize,
      namespace,
    }),
  ];
}
