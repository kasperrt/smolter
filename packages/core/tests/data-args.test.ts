import { createDataRouter, type DataArgs } from "@smolter/core";
import { expect, it, vi } from "vitest";
import { deferred } from "../../../tooling/test/deferred.ts";
import { callRoute } from "../src/match.ts";

it("creates a request only when read and captures the requested URL at dispatch", (context) => {
  context.onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const controller = new AbortController();
  const url = new URL("https://example.test/items/7?q=one");
  const route = { path: "/items/:id", loader: (args: DataArgs) => args };
  const construct = vi.fn();
  vi.stubGlobal(
    "Request",
    class extends Request {
      constructor(...args: ConstructorParameters<typeof Request>) {
        construct();
        super(...args);
      }
    },
  );
  const args = callRoute(
    { route, params: { id: "7" } },
    url,
    () => controller.signal,
    "navigation",
  ) as DataArgs;
  expect(args.params.id).toBe("7");
  expect(args.signal).toBe(controller.signal);
  expect(construct).not.toHaveBeenCalled();
  url.search = "?q=two";
  expect(args.request.url).toBe("https://example.test/items/7?q=one");
  expect(args.request).toBe(args.request);
  expect(construct).toHaveBeenCalledTimes(1);
  const replacement = new Request("https://example.test/other");
  args.request = replacement;
  args.signal = replacement.signal;
  expect({ ...args }).toMatchObject({
    request: replacement,
    signal: replacement.signal,
  });
});

it("keeps cancellation observable when the first read follows replacement or disposal", async () => {
  const started = deferred<DataArgs>();
  const gate = deferred<void>();
  const seen: DataArgs[] = [];
  const router = createDataRouter([
    {
      path: "/:id",
      loader(args) {
        seen.push(args);
        if (args.params.id !== "first") return args.params.id;
        started.resolve(args);
        return gate.promise;
      },
    },
  ]);
  const first = router.navigate("/first");
  const args = await started.promise;
  await router.navigate("/second");
  expect(args.request.signal.aborted).toBe(true);
  expect(args.signal.aborted).toBe(true);
  expect(args.signal.reason).toBe(args.request.signal.reason);
  expect(args.signal).toBe(args.signal);
  gate.resolve(undefined);
  await first;
  expect(router.getSnapshot().data).toBe("second");
  router.dispose();
  expect(seen[1].signal.aborted).toBe(true);
  expect(seen[1].request.signal.reason).toBe(seen[1].signal.reason);
  expect(args.signal).not.toBe(seen[1].signal);
});

it("validates credentialed URLs and snapshots form bodies before the handler runs", async () => {
  const loader = vi.fn(() => "loaded");
  const form = new FormData();
  form.set("value", "submitted");
  const router = createDataRouter([
    {
      path: "/save",
      loader,
      async action(args) {
        form.set("value", "changed");
        const sent = await args.request.formData();
        return [args.request.method, sent.get("value")];
      },
    },
  ]);
  await router.navigate("http://user:password@localhost/save");
  expect(router.getSnapshot().error?.cause).toBeInstanceOf(TypeError);
  expect(loader).not.toHaveBeenCalled();
  await router.navigate("http://localhost/save");
  await router.submit("/save", form, { method: "PATCH" });
  expect(router.getSnapshot().actionData).toEqual(["PATCH", "submitted"]);
  expect(loader).toHaveBeenCalledTimes(2);
  router.dispose();
});

it("lets a navigation started by an abort listener supersede the canceling navigation", async () => {
  let latest: Promise<void> | undefined;
  const router = createDataRouter([
    {
      path: "/:id",
      loader({ params, signal }) {
        if (params.id === "first")
          signal.addEventListener("abort", () => {
            latest = router.navigate("/last");
          });
        return params.id;
      },
    },
  ]);
  await router.navigate("/first");
  await router.navigate("/middle");
  await latest;
  expect(router.getSnapshot()).toMatchObject({
    url: "http://localhost/last",
    data: "last",
    state: "idle",
  });
  router.dispose();
});
