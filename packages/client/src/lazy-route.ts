import {
  type DataArgs,
  type DataFunction,
  type RevalidationArgs,
  type RouteModule,
  safeWrapAsync,
} from "@smolter/core";
import { lazyTransition } from "@smolter/core/view-transition";
import { type ServerHandlers, serverRoute } from "./index.ts";

/** Lazy route path, server transport endpoint and available handler capabilities. */
export interface LazyRouteOptions extends ServerHandlers {
  path: string;
  id?: string;
  clientAction?: boolean;
  meta?: boolean;
  shouldRevalidate?: boolean;
  ErrorBoundary?: boolean;
}

/** Component-only pages take data handlers separately, never from the import. */
export interface PageExports extends Pick<RouteModule, "viewTransition"> {
  loader?: never;
  action?: never;
  clientLoader?: never;
  clientAction?: never;
  meta?: never;
  shouldRevalidate?: never;
  ErrorBoundary?: never;
}

// A module-defined clientLoader needs the transport callback and must run
// after import. Independent reads can start immediately.
interface ClientPageHandlers extends Pick<RouteModule, "loader" | "action"> {
  serverLoader: (args: DataArgs) => Promise<unknown>;
}

type LoaderPage<Page> = Omit<Page, "clientLoader"> &
  Required<Pick<RouteModule, "clientLoader">>;

export type PageSource<Page> =
  | [
      importer: () => Promise<Page>,
      handlers?: Pick<RouteModule, "loader" | "action">,
    ]
  | [importer: () => Promise<LoaderPage<Page>>, handlers: ClientPageHandlers];

interface LazyModule<MetaArgs, Metadata> extends RouteModule {
  meta?: (args: MetaArgs) => Metadata[];
}

interface ErrorProps {
  error: Error;
}

// Both renderers use a stable component across route changes. The import
// starts after pending is assigned, so even reentrant preloads share one task.
export function createLazyPage<View>(
  path: string,
  importer: () => Promise<RouteModule>,
  view: View,
  handlers?: Partial<ClientPageHandlers>,
  moduleHandlers = false,
) {
  let module: RouteModule | undefined;
  let pending: Promise<void> | undefined;
  async function load() {
    const { data, error } = await safeWrapAsync(importer);
    if (error) {
      pending = undefined;
      throw error.cause ?? error;
    }
    module = data;
  }
  const preload = () => (pending ??= load());
  const serverLoader = handlers?.serverLoader;
  async function run(args: DataArgs, action = false) {
    // A separate read can start alongside the first chunk download. Never
    // start a mutation until its view imports successfully and still owns it.
    if (action || moduleHandlers || serverLoader) await preload();
    if (args.signal.aborted) return new Error("Navigation cancelled");
    if (!action && serverLoader && module?.clientLoader)
      return module.clientLoader({
        ...args,
        serverLoader: () => serverLoader(args),
      });
    const data = handlers?.[action ? "action" : "loader"]?.(args);
    if (module) return data;
    const [result] = await Promise.all([data, preload()]);
    return result;
  }
  return {
    path,
    preload,
    ...(lazyTransition && { viewTransition: lazyTransition(() => module) }),
    default: view,
    resolveComponent: () => module?.default as View | undefined,
    // There is no handler to cancel on a view-only load. The router already
    // discards the import result if a newer operation took ownership.
    clientLoader:
      handlers?.loader || serverLoader
        ? (args: DataArgs) => run(args)
        : preload,
    ...(handlers?.action && {
      clientAction: (args: DataArgs) => run(args, true),
    }),
  };
}

export function createLazyRoute<View, MetaArgs, Metadata, Output>(
  options: LazyRouteOptions,
  importer: () => Promise<LazyModule<MetaArgs, Metadata>>,
  view: View,
  renderError: (component: unknown, error: Error) => Output,
) {
  let module: LazyModule<MetaArgs, Metadata> | undefined;
  const page = createLazyPage(
    options.path,
    async () => {
      module = serverRoute<LazyModule<MetaArgs, Metadata>>(
        options.path,
        await importer(),
        options,
      );
      return module;
    },
    view,
    {
      // serverRoute supplies serverLoader/serverAction to client handlers.
      loader: (args) =>
        (
          (module!.clientLoader ?? module!.loader) as DataFunction | undefined
        )?.(args),
      ...((options.action || options.clientAction) && {
        action: (args: DataArgs) =>
          (
            (module!.clientAction ?? module!.action) as DataFunction | undefined
          )?.(args),
      }),
    },
    true,
  );
  return {
    ...page,
    id: options.id,
    ...(options.meta && {
      meta: (args: MetaArgs) => module?.meta?.(args) ?? [],
    }),
    ...(options.shouldRevalidate && {
      shouldRevalidate: (args: RevalidationArgs) =>
        module?.shouldRevalidate?.(args) ?? true,
    }),
    ...(options.ErrorBoundary && {
      ErrorBoundary: ({ error }: ErrorProps) =>
        module?.ErrorBoundary
          ? renderError(module.ErrorBoundary, error)
          : error.message,
    }),
  };
}
