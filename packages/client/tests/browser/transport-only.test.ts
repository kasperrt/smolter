import { prepareApplication } from "@smolter/client/mount";
import { expect, it, vi } from "vitest";

// Match a production file table with no client handlers or document payload.
vi.mock("@smolter/core/capabilities", () => ({
  browserHistory: true,
  documentHydration: false,
  hashHistory: false,
  deploymentRecovery: false,
  linkData: false,
  rootData: false,
  prepareHandlers: false,
}));

it("keeps ordinary server JSON intact and normalizes errors on the transport-only path", async (context) => {
  const original = location.href;
  const state = history.state;
  const rows = [{ id: 1, title: "First" }];
  const { router, rootStore } = await prepareApplication(
    [
      { path: location.pathname, clientLoader: () => rows },
      {
        path: "/failure",
        clientLoader: () => ({
          __routeError: {
            message: "Invalid",
            status: 422,
            data: { field: "title" },
            private: true,
          },
        }),
      },
      {
        path: "/thrown",
        clientLoader() {
          throw new Response("No access", { status: 403 });
        },
      },
    ],
    undefined,
    { hydrate: false },
    (commit) => commit(),
  );
  context.onTestFinished(() => {
    router.dispose();
    history.replaceState(state, "", original);
  });
  expect(rootStore.getSnapshot()).toBeUndefined();
  await router.navigate(original);
  expect(router.getSnapshot().data).toBe(rows);
  await router.navigate("/failure");
  const error = router.getSnapshot().error;
  expect(error).toBeInstanceOf(Error);
  expect(error).toMatchObject({
    message: "Invalid",
    status: 422,
    data: { field: "title" },
  });
  expect(error).not.toHaveProperty("private");
  await router.navigate("/thrown");
  expect(router.getSnapshot().error).toMatchObject({
    message: "No access",
    status: 403,
  });
});
