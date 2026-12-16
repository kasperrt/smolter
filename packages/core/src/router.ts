import {
  type NestedRouterOptions,
  nestedCapability,
  resolveBranchURL,
} from "./branch.ts";
import { browserHistory, documentHydration } from "./capabilities.ts";
import { attachDiscovery } from "./discovery-support.ts";
import { safeWrapAsync } from "./errors.ts";
import { callRoute, matchRoutes } from "./match.ts";
import { dataPrefetch } from "./prefetch.ts";
import type {
  NavigateOptions,
  Result,
  RevalidationArgs,
  RevalidationContext,
  Route,
  Router,
  RouterOptions,
  Snapshot,
  SubmitOptions,
} from "./types.ts";
import { sameOrigin } from "./url.ts";

type ChannelSnapshot = Partial<Snapshot> & Pick<Snapshot, "state">;

interface OperationOptions extends SubmitOptions, NavigateOptions {
  revalidation?: RevalidationArgs;
}

interface RevalidationTask {
  revalidate: (
    args: RevalidationArgs,
    targets?: readonly string[],
  ) => Promise<unknown>;
  dispose?: () => void;
}

/** Create an isolated router. Use browser: true for browser history, or loadRouter for SSR. */
export function createDataRouter(
  routes: readonly Route[],
  options: RouterOptions = {},
): Router {
  return createRouterEngine(routes, options, matchRoutes);
}

// Server requests use the same engine, with request-local handler binding.
export function createRouterEngine(
  routes: readonly Route[],
  options: RouterOptions,
  lookup: typeof matchRoutes,
): Router {
  const browser =
    browserHistory && options.browser && typeof window !== "undefined";
  const hydration = documentHydration ? options.hydrationData : undefined;
  const hydrated = hydration?.state === "idle";
  const origin = new URL(
    hydration?.url ?? options.url ?? (browser ? location.href : "/"),
    "http://localhost",
  );
  const initial: Snapshot = {
    loaded: hydrated,
    ...(hydration ?? {
      url: origin.href,
      params: {},
      state: "idle",
    }),
  };
  const currentURL = () => main.getSnapshot().url;
  const resolve = (href: string) => {
    const url = URL.parse(href, currentURL());
    if (url && sameOrigin(url, origin)) return url;
  };
  const prefetched =
    typeof dataPrefetch === "function"
      ? dataPrefetch(routes, resolve, lookup)
      : undefined;
  // Discovery code arrives with the discover option and adds authorized routes to
  // this router's array. Vite builds without routeDiscovery fold this to undefined.
  const discovery =
    typeof attachDiscovery === "function" && options.discover
      ? attachDiscovery(
          options.discover,
          routes as Route[],
          { getSnapshot: () => main.getSnapshot() },
          prefetched,
        )
      : undefined;
  const revalidators = new Set<RevalidationTask>();
  const refresh = (
    reason: RevalidationArgs["reason"],
    details: RevalidationContext,
    targets?: readonly string[],
    exclude?: RevalidationTask,
  ) => {
    const url = new URL(currentURL());
    const args = {
      ...details,
      ...(nestedCapability && { targets }),
      url,
      currentUrl: url,
      nextUrl: url,
      defaultShouldRevalidate: true,
      reason,
    };
    return Promise.all(
      [...revalidators].map(
        (task) => task !== exclude && task.revalidate(args, targets),
      ),
    );
  };
  const channel = <S extends ChannelSnapshot>(initial: S, local?: boolean) => {
    let snapshot = initial;
    let loadedURL: string | undefined;
    let submission: FormData | undefined;
    // The active reader owns the channel. Only a consumer that reads
    // request or signal needs an AbortController.
    let active: (() => AbortSignal) | undefined;
    let controller: AbortController | undefined;
    function replace(next?: () => AbortSignal) {
      const previous = controller;
      controller = undefined;
      active = next;
      previous?.abort();
    }
    function begin() {
      let signal: AbortSignal | undefined;
      const read = () =>
        (signal ??=
          active === read
            ? (controller = new AbortController()).signal
            : AbortSignal.abort());
      replace(read);
      return read;
    }
    const listeners = new Set<() => void>();
    const emit = (state: Snapshot["state"], next?: Partial<Snapshot>) => {
      snapshot = {
        ...snapshot,
        ...next,
        state,
        ...(nestedCapability &&
          state === "idle" &&
          snapshot.formData && { formData: undefined }),
      };
      for (const listener of listeners) listener();
    };
    const run = async (
      href: string,
      body?: FormData,
      operation: OperationOptions = {},
      // Only loader navigations set this: true pushes history; false handles popstate.
      navigation?: boolean,
      redirects = 10,
    ): Promise<Result> => {
      const signal = begin();
      // Aborting a loader can synchronously start a newer navigation.
      if (signal !== active) return {};
      if (nestedCapability && operation.revalidation)
        nestedCapability.set(signal(), operation.revalidation);
      const { method = "POST" } = operation;
      revalidators.add(task);
      submission = body;
      const previous = snapshot;
      const url = resolve(href);
      if (nestedCapability && url)
        resolveBranchURL(url, (options as NestedRouterOptions).basename);
      if (url && discovery?.needs(url)) {
        emit(body ? "submitting" : "loading");
        await discovery.load(url, navigation === true);
        if (signal !== active) return {};
      }
      const match = url && lookup(routes, url.pathname);
      const commit = () => {
        if (local || !url) return;
        const changed = snapshot.url !== url.href;
        if (!changed && snapshot.path !== undefined) return;
        if (browser && (navigation || body) && changed)
          history[operation.replace ? "replaceState" : "pushState"](
            null,
            "",
            url,
          );
        const sameRoute = snapshot.path === match?.route.path;
        return {
          url: url.href,
          path: match?.route.path,
          params: match?.params ?? {},
          actionData: undefined,
          ...(!sameRoute && { data: undefined, loaded: false }),
        };
      };
      emit(body ? "submitting" : "loading", {
        ...(!body && commit()),
        error: undefined,
        ...(nestedCapability && body && { formData: body }),
      });
      const result = await safeWrapAsync(() => {
        if (!match) return Error(url ? "No route" : "External URL");
        if (
          navigation !== undefined &&
          previous.loaded &&
          !previous.error &&
          previous.path === match.route.path &&
          // A hash-only change keeps the loaded page data.
          ((url.href !== previous.url &&
            url.href.split("#", 1)[0] === previous.url!.split("#", 1)[0]) ||
            match.route.shouldRevalidate?.({
              url,
              currentUrl: new URL(previous.url!),
              nextUrl: url,
              defaultShouldRevalidate: true,
              reason: "navigation",
            }) === false)
        )
          return previous.data;
        const load = () =>
          callRoute(
            match,
            url,
            signal,
            body
              ? "action"
              : navigation !== undefined
                ? "navigation"
                : local
                  ? "fetcher"
                  : previous.loaded
                    ? "revalidation"
                    : "initial",
            body,
            method,
          );
        if (
          typeof dataPrefetch === "function" &&
          !body &&
          navigation !== undefined
        )
          return prefetched!.navigate(url, signal, load);
        return load();
      });
      if (signal !== active) return result;
      const redirectTo =
        result.data instanceof Response && result.data.headers.get("Location");
      if (redirectTo && !redirects) result.error = Error("Redirect loop");
      const redirect = redirectTo && redirects;
      const mutation = body && !result.error;
      if (!redirect) {
        if (!body && !result.error) loadedURL = url!.href;
        emit(mutation ? "loading" : "idle", {
          loaded: body ? snapshot.loaded : !result.error,
          ...(mutation && commit()),
          [body && !local ? "actionData" : "data"]: result.data,
          error: result.error,
        });
      }
      if (redirect || mutation) {
        const { error } = await safeWrapAsync(async () => {
          if (redirect) {
            if (signal !== active) return;
            await main.load(
              new URL(redirectTo, url!).href,
              undefined,
              { replace: true },
              true,
              redirects - 1,
            );
          }
          if (!body) return;
          const details = {
            formMethod: method,
            formAction: url!.href,
            formData: body,
            actionResult: result.data,
          };
          // After a redirect the destination loader just ran. Only refresh
          // root data and other fetchers, without replaying the mutation.
          if (redirect) return refresh("action", details, undefined, main);
          return router.revalidate("action", details);
        });
        if (signal === active) {
          submission = undefined;
          emit("idle");
        }
        if (error) throw error.cause ?? error;
        return result;
      }
      if (signal === active) submission = undefined;
      return result;
    };
    const task = {
      revalidate: async (
        args: RevalidationArgs,
        targets?: readonly string[],
      ) => {
        if (local && (!loadedURL || submission)) return;
        const url = new URL(local ? loadedURL! : currentURL());
        const route = lookup(routes, url.pathname)?.route;
        // Targets are strings, so an absent route ID cannot match one.
        if (
          !route ||
          (targets &&
            !targets.includes(route.id!) &&
            !targets.includes(route.path) &&
            (!nestedCapability ||
              local ||
              !route.revalidationIds?.some((id) => targets.includes(id))))
        )
          return;
        if (
          route.shouldRevalidate?.({
            ...args,
            url,
            currentUrl: url,
            nextUrl: url,
          }) === false
        )
          return;
        return nestedCapability
          ? run(url.href, undefined, { revalidation: args })
          : run(url.href);
      },
      getSnapshot: () => snapshot,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      load: run,
      submit(href: string, body: FormData, options?: SubmitOptions) {
        return typeof dataPrefetch === "function"
          ? prefetched!.submit(() => run(href, body, options))
          : run(href, body, options);
      },
      dispose() {
        replace();
        listeners.clear();
        revalidators.delete(task);
      },
    };
    revalidators.add(task);
    return task;
  };
  const main = channel(initial);
  let started = 0;
  const pop = () => main.load(location.href, undefined, undefined, false);
  const router: Router = {
    ...main,
    routes,
    start() {
      if (browser && !started++) addEventListener("popstate", pop);
      // A changed snapshot means a page operation has already started.
      if (!hydrated && main.getSnapshot() === initial)
        void main.load(initial.url);
      return () => {
        if (browser && !--started) removeEventListener("popstate", pop);
      };
    },
    async navigate(url, operation) {
      await main.load(url, undefined, operation, true);
    },
    async revalidate(options = {}, context) {
      if (typeof dataPrefetch === "function") prefetched!.clear();
      const {
        route,
        reason = "manual",
        ...details
      } = typeof options === "string"
        ? { reason: options, ...context }
        : options;
      const targets = typeof route === "string" ? [route] : route;
      await refresh(reason, details, targets);
    },
    registerRevalidator(id, refresh) {
      const task = {
        revalidate: async (
          args: RevalidationArgs,
          targets?: readonly string[],
        ) => {
          if (!targets || targets.includes(id)) return refresh(args);
        },
      };
      revalidators.add(task);
      return () => {
        revalidators.delete(task);
      };
    },
    prefetch:
      typeof dataPrefetch === "function"
        ? prefetched!.load
        : async () => ({ error: Error("Prefetch excluded from this build") }),
    createFetcher() {
      return channel({ state: "idle" }, true);
    },
    ...discovery?.methods,
    dispose() {
      discovery?.dispose();
      if (typeof dataPrefetch === "function") prefetched!.clear();
      for (const refresh of revalidators) refresh.dispose?.();
      revalidators.clear();
      if (browser) removeEventListener("popstate", pop);
    },
  };
  return router;
}
