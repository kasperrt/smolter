import type { DataArgs, Route } from "@smolter/core";
import { loadRouter } from "@smolter/server";
import { expect, it, vi } from "vitest";
import { deferred } from "../../../tooling/test/deferred.ts";

it("keeps headers and cancellation scoped even when SSR first reads its request after loading", async (context) => {
  const controller = new AbortController();
  const input = new Request("https://app.example/items/1", {
    signal: controller.signal,
    headers: { "X-Session": "first" },
  });
  const args = deferred<DataArgs>();
  const construct = vi.fn();
  vi.stubGlobal(
    "Request",
    class extends Request {
      constructor(...values: ConstructorParameters<typeof Request>) {
        construct();
        super(...values);
      }
    },
  );
  context.onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const router = await loadRouter(
    [
      {
        path: "/items/:id",
        loader(value) {
          args.resolve(value);
          return value.params.id;
        },
      },
    ],
    input,
  );
  context.onTestFinished(() => router.dispose());
  expect(router.getSnapshot().data).toBe("1");
  expect(construct).not.toHaveBeenCalled();
  input.headers.set("X-Session", "second");
  controller.abort(Error("closed"));
  const captured = await args.promise;
  expect(captured.request.headers.get("X-Session")).toBe("first");
  expect(captured.request).toBe(captured.request);
  expect(construct).toHaveBeenCalledTimes(1);
  expect(captured.request.signal.reason).toBe(controller.signal.reason);
  expect(captured.signal.reason).toBe(controller.signal.reason);
  captured.request = input;
  expect(captured.request).toBe(input);
});

it("preserves explicit request headers and cancellation on a directly invoked bound loader", async () => {
  const controller = new AbortController();
  const input = new Request("https://app.example/", {
    headers: { "X-Session": "session", "X-Source": "original" },
    signal: controller.signal,
  });
  const router = await loadRouter(
    [{ path: "/", loader: ({ request }) => request }],
    input,
  );
  const original = new Request("https://app.example/other", {
    headers: { "X-Source": "caller" },
  });
  const scoped = await router.routes[0].loader!({
    request: original,
    params: {},
    signal: original.signal,
  });
  expect(scoped).toBeInstanceOf(Request);
  if (!(scoped instanceof Request)) throw Error("Missing bound request");
  expect(scoped.headers.get("X-Source")).toBe("caller");
  expect(scoped.headers.get("X-Session")).toBe("session");
  expect(original.headers.has("X-Session")).toBe(false);
  controller.abort();
  expect(scoped.signal.reason).toBe(input.signal.reason);
  router.dispose();
});

it("isolates credential-bearing SSR requests using the same route definitions", async () => {
  const started = deferred<void>();
  const release = deferred<void>();
  const routes: Route[] = [
    {
      path: "/account",
      loader: async ({ request }) => {
        const authorization = request.headers.get("Authorization");
        if (authorization === "Bearer SYNTHETIC_A") {
          started.resolve();
          await release.promise;
        }
        return { authorization, cookie: request.headers.get("Cookie") };
      },
    },
  ];
  const first = loadRouter(
    routes,
    new Request("https://app.example/account", {
      headers: { Authorization: "Bearer SYNTHETIC_A", Cookie: "session=A" },
    }),
  );
  await started.promise;
  const second = await loadRouter(
    routes,
    new Request("https://app.example/account", {
      headers: { Authorization: "Bearer SYNTHETIC_B", Cookie: "session=B" },
    }),
  );
  expect(second.getSnapshot().data).toEqual({
    authorization: "Bearer SYNTHETIC_B",
    cookie: "session=B",
  });
  release.resolve();
  const completed = await first;
  expect(completed.getSnapshot().data).toEqual({
    authorization: "Bearer SYNTHETIC_A",
    cookie: "session=A",
  });
  expect(second.getSnapshot().data).toEqual({
    authorization: "Bearer SYNTHETIC_B",
    cookie: "session=B",
  });
  completed.dispose();
  second.dispose();
});

it("does not forward SSR credentials into an external redirect's matching route", async () => {
  const destination = vi.fn(() => "unexpected");
  const router = await loadRouter(
    [
      {
        path: "/",
        loader: () => Response.redirect("https://attacker.example/account"),
      },
      { path: "/account", loader: destination },
    ],
    new Request("https://app.example/", {
      headers: {
        Authorization: "Bearer SYNTHETIC_PRIVATE",
        Cookie: "session=private",
      },
    }),
  );
  expect(destination).not.toHaveBeenCalled();
  expect(router.getSnapshot().error?.message).toBe("External URL");
  router.dispose();
});

it("binds handlers on demand for redirects, fetchers, prefetch and enumeration", async () => {
  const client = vi.fn();
  const routes: Route[] = Array.from({ length: 64 }, (_, i) =>
    Object.freeze({
      path: `/item/${i}`,
      clientLoader: client,
      clientAction: client,
      loader: ({ request }: DataArgs) =>
        i === 0
          ? Response.redirect("https://app.example/item/1")
          : `${request.headers.get("X-Session")}${i}`,
      action: ({ request }: DataArgs) => request.headers.get("X-Session"),
    }),
  );
  const open = (id: string) =>
    loadRouter(
      routes,
      new Request("https://app.example/item/0", {
        headers: { "X-Session": id },
      }),
    );
  const [first, second] = await Promise.all([open("a"), open("b")]);
  expect(first.getSnapshot().data).toBe("a1");
  expect(second.getSnapshot().data).toBe("b1");
  const fetcher = second.createFetcher();
  await fetcher.load("/item/2");
  expect(fetcher.getSnapshot().data).toBe("b2");
  expect((await first.prefetch("/item/2")).data).toBe("a2");
  await first.navigate("/item/2");
  expect(first.getSnapshot().data).toBe("a2");
  expect(first.routes).toHaveLength(64);
  expect(first.routes).toBe(first.routes);
  expect(first.routes[1]).not.toBe(second.routes[1]);
  expect(first.routes[1].clientLoader).toBeUndefined();
  expect(first.routes[2].clientAction).toBeUndefined();
  expect((await first.submit("/item/3", new FormData())).data).toBe("a");
  expect(first.getSnapshot().data).toBe("a3");
  expect(client).not.toHaveBeenCalled();
  expect(routes[2].clientLoader).toBe(client);
  first.dispose();
  second.dispose();
});
