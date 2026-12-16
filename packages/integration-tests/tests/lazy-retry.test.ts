import type { PageSource } from "@smolter/client/lazy-route";
import {
  type ClientLoaderArgs,
  createDataRouter,
  type DataArgs,
} from "@smolter/core";
import {
  type PageModule as PreactPage,
  lazyRoute as preactLazy,
  lazyPage as preactPage,
} from "@smolter/preact/lazy-route";
import {
  type PageModule as ReactPage,
  lazyRoute as reactLazy,
  lazyPage as reactPage,
} from "@smolter/react/lazy-route";
import { expect, it, vi } from "vitest";
import { deferred } from "../../../tooling/test/deferred.ts";

type SharedPage = (
  path: string,
  ...source: PageSource<ReactPage & PreactPage>
) => ReturnType<typeof reactPage | typeof preactPage>;

for (const [name, lazyRoute, createPage] of [
  ["react", reactLazy, reactPage],
  ["preact", preactLazy, preactPage],
] as const) {
  const lazyPage: SharedPage = createPage;
  it(`${name} lets an imported client loader decide when to read the server`, async () => {
    const clientLoader = vi.fn(({ params, serverLoader }: ClientLoaderArgs) =>
      params.id === "local" ? "cached" : serverLoader(),
    );
    const page = { default: () => null, clientLoader };
    const module = deferred<typeof page>();
    const started = deferred<void>();
    const serverLoader = vi.fn(async ({ request }: DataArgs) => request.url);
    const action = vi.fn(() => "saved");
    const route = lazyPage(
      "/items/:id",
      () => {
        started.resolve(undefined);
        return module.promise;
      },
      { serverLoader, action },
    );
    const router = createDataRouter([route, { path: "/other" }]);
    const abandoned = router.navigate("/items/old");
    await started.promise;
    await router.navigate("/other");
    module.resolve(page);
    await abandoned;
    expect(clientLoader).not.toHaveBeenCalled();
    await router.navigate("/items/local");
    expect(router.getSnapshot().data).toBe("cached");
    expect(serverLoader).not.toHaveBeenCalled();
    await router.navigate("/items/remote?q=1");
    expect(router.getSnapshot().data).toBe("http://localhost/items/remote?q=1");
    expect(serverLoader).toHaveBeenCalledOnce();
    await router.submit("/items/remote", new FormData());
    expect(router.getSnapshot().actionData).toBe("saved");
    expect(action).toHaveBeenCalledOnce();
    expect(serverLoader).toHaveBeenCalledTimes(2);
    router.dispose();
  });
  it(`${name} overlaps a page read with its first import and waits for both`, async () => {
    const page = { default: () => null };
    const module = deferred<typeof page>();
    const imported = deferred<void>();
    const read = deferred<DataArgs>();
    const loader = vi.fn((args: DataArgs) => {
      read.resolve(args);
      return args.params.id;
    });
    const route = lazyPage(
      "/items/:id",
      () => {
        imported.resolve(undefined);
        return module.promise;
      },
      { loader },
    );
    const router = createDataRouter([route, { path: "/other" }]);
    const first = router.navigate("/items/1");
    await imported.promise;
    expect(loader).toHaveBeenCalledOnce();
    expect(router.getSnapshot().state).toBe("loading");
    const args = await read.promise;
    await router.navigate("/other");
    expect(args.signal.aborted).toBe(true);
    module.resolve(page);
    await first;
    expect(router.getSnapshot().path).toBe("/other");
    await router.navigate("/items/2");
    expect(router.getSnapshot().data).toBe("2");
    expect(loader).toHaveBeenCalledTimes(2);
    router.dispose();
  });
  it(`${name} keeps intent preloading free of reads and never mutates after an import failure`, async () => {
    const failure = Error("Missing view");
    const loader = vi.fn();
    const action = vi.fn();
    const route = lazyPage(
      "/edit",
      async () => {
        throw failure;
      },
      { loader, action },
    );
    await expect(route.preload!()).rejects.toBe(failure);
    expect(loader).not.toHaveBeenCalled();
    const router = createDataRouter([route]);
    const result = await router.submit("/edit", new FormData());
    expect(result.error?.cause).toBe(failure);
    expect(action).not.toHaveBeenCalled();
    router.dispose();
  });
  it(`${name} shares page imports across retries and never sends an abandoned action`, async () => {
    const viewTransition = vi.fn();
    const page = { default: () => null, viewTransition };
    const module = deferred<typeof page>();
    const started = deferred<void>();
    const failure = Error("missing chunk");
    const action = vi.fn(() => "saved");
    const loader = vi.fn(() => "fresh");
    const importer = vi
      .fn()
      .mockRejectedValueOnce(failure)
      .mockImplementation(() => {
        started.resolve(undefined);
        return module.promise;
      });
    const route = lazyPage("/edit", importer, { action, loader });
    const router = createDataRouter([route, { path: "/other" }]);
    await expect(route.preload!()).rejects.toBe(failure);
    const submit = router.submit("/edit", new FormData());
    await started.promise;
    const shared = route.preload!();
    expect(route.preload!()).toBe(shared);
    expect(route.resolveComponent()).toBeUndefined();
    await router.navigate("/other");
    module.resolve(page);
    await Promise.all([shared, submit]);
    expect(action).not.toHaveBeenCalled();
    expect(router.getSnapshot().path).toBe("/other");
    expect(route.resolveComponent()).toBe(page.default);
    const previous = router.getSnapshot();
    await router.navigate("/edit");
    const commit = vi.fn();
    route.viewTransition!(commit, previous, router.getSnapshot());
    expect(viewTransition).toHaveBeenCalledWith(
      commit,
      previous,
      router.getSnapshot(),
    );
    await router.submit("/edit", new FormData());
    expect(router.getSnapshot()).toMatchObject({
      actionData: "saved",
      data: "fresh",
    });
    expect(importer).toHaveBeenCalledTimes(2);
    expect(action).toHaveBeenCalledTimes(1);
    expect(loader).toHaveBeenCalledTimes(2);
    router.dispose();
  });
  it(`${name} shares its pending import with reentrant preload`, async () => {
    const module = { default: () => null };
    const gate = deferred<typeof module>();
    const started = deferred<void>();
    let calls = 0;
    let reentered: Promise<void> | undefined;
    const route = lazyRoute({ path: "/lazy" }, () => {
      calls++;
      if (calls === 1) reentered = route.preload!();
      started.resolve(undefined);
      return gate.promise;
    });
    const first = route.preload!();
    await started.promise;
    expect(route.resolveComponent()).toBeUndefined();
    gate.resolve(module);
    await first;
    await reentered;
    expect(calls).toBe(1);
    expect(reentered).toBe(first);
    expect(route.resolveComponent()).toBe(module.default);
    await route.preload!();
    expect(calls).toBe(1);
  });
  it(`${name} retries after module preparation throws`, async () => {
    const failure = new Error("Module preparation failed");
    const importer = vi
      .fn()
      .mockResolvedValueOnce({
        get clientLoader() {
          throw failure;
        },
      })
      .mockResolvedValue({ clientLoader: () => "ready" });
    const route = lazyRoute({ path: "/" }, importer);
    await expect(route.preload!()).rejects.toBe(failure);
    await expect(route.preload!()).resolves.toBeUndefined();
    expect(importer).toHaveBeenCalledTimes(2);
  });
}
