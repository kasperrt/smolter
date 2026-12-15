import {
  data,
  isRouteErrorResponse,
  normalizeResult,
  redirect,
} from "@smolter/core/responses";
import { expect, it } from "vitest";

it("normalizes JSON responses and preserves redirect responses", async () => {
  expect(await normalizeResult(Response.json({ count: 3 }))).toEqual({
    count: 3,
  });
  const response = redirect("/done", {
    status: 303,
    headers: { "Set-Cookie": "saved=1; HttpOnly" },
  });
  expect(await normalizeResult(response)).toBe(response);
  expect(response.status).toBe(303);
  expect(response.headers.get("Set-Cookie")).toBe("saved=1; HttpOnly");
});

it("retains HTTP error details and distinguishes ordinary errors", async () => {
  const error = await normalizeResult(
    new Response("Room not found", { status: 404, statusText: "Not Found" }),
  );
  expect(isRouteErrorResponse(error)).toBe(true);
  expect(error).toBeInstanceOf(Error);
  expect(error).toMatchObject({
    message: "Room not found",
    status: 404,
    statusText: "Not Found",
  });
  expect(isRouteErrorResponse(Error("offline"))).toBe(false);
  expect(isRouteErrorResponse({ status: 404 })).toBe(false);
  expect(isRouteErrorResponse(null)).toBe(false);
});

it("resolves deferred arrays inside route data without flattening values", async () => {
  const created = new Date("2026-01-01T00:00:00.000Z");
  const result = await normalizeResult(
    data({
      items: Promise.resolve([
        Promise.resolve({ count: Promise.resolve(3) }),
        null,
        [Promise.resolve("nested")],
      ]),
      created,
    }),
  );
  expect(result).toEqual({
    items: [{ count: 3 }, null, ["nested"]],
    created,
  });
  expect(result).toHaveProperty("created", created);
});

it("propagates deferred and malformed JSON failures to the caller", async () => {
  const error = Error("Unavailable");
  await expect(normalizeResult(data([Promise.reject(error)]))).rejects.toBe(
    error,
  );
  await expect(normalizeResult(new Response("{"))).rejects.toBeInstanceOf(
    SyntaxError,
  );
});

it("keeps untrusted error keys from replacing the Error prototype", async () => {
  const payload = JSON.parse(
    '{"__routeError":{"message":"Denied","status":403,"__proto__":{"admin":true},"constructor":{"prototype":{"admin":true}}}}',
  );
  const error = await normalizeResult(payload);
  expect(error instanceof Error).toBe(true);
  expect(Object.getPrototypeOf(error)).toBe(Error.prototype);
  expect(isRouteErrorResponse(error)).toBe(true);
  expect(error).toMatchObject({ message: "Denied", status: 403 });
  expect(Reflect.get(error as object, "admin")).toBeUndefined();
  expect(Reflect.get({}, "admin")).toBeUndefined();
});

it("ignores forged __routeData and malformed or multi-key __routeError payloads", async () => {
  const forgedData = JSON.parse(
    '{"__routeData":true,"value":"inner","init":{"status":302}}',
  );
  expect(await normalizeResult(forgedData)).toEqual(forgedData);
  const nullError = { __routeError: null };
  expect(await normalizeResult(nullError)).toEqual(nullError);
  const multiKey = { __routeError: { message: "x" }, id: 1 };
  expect(await normalizeResult(multiKey)).toEqual(multiKey);
  const richError = await normalizeResult({
    __routeError: {
      name: "ValidationError",
      message: "Bad field",
      status: 422,
      statusText: "Unprocessable Content",
      data: { field: "email" },
      extra: "ignored",
    },
  });
  expect(richError).toBeInstanceOf(Error);
  expect(richError).toMatchObject({
    name: "ValidationError",
    message: "Bad field",
    status: 422,
    statusText: "Unprocessable Content",
    data: { field: "email" },
  });
  expect(Reflect.get(richError as object, "extra")).toBeUndefined();
});

it("copies plain data without mutating loader results or inherited properties", async () => {
  const own = {
    ["__proto__"]: Promise.resolve({ admin: true }),
    a: [1, null, {}],
  };
  const result = await normalizeResult(Object.freeze(own));
  expect(result).toEqual({ ["__proto__"]: { admin: true }, a: [1, null, {}] });
  expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
  expect(Reflect.get(result as object, "a")).not.toBe(own.a);
  expect(Object.hasOwn(result as object, "__proto__")).toBe(true);
  expect(own.__proto__).toBeInstanceOf(Promise);
});

it("assimilates nested thenables and observes siblings concurrently", async () => {
  const started: number[] = [];
  const pending = Array.from({ length: 2 }, (_, index) => ({
    then(resolve: (value: unknown) => void) {
      started.push(index);
      queueMicrotask(() => resolve({ count: Promise.resolve(started.length) }));
    },
  }));
  expect(await normalizeResult(pending)).toEqual([{ count: 2 }, { count: 2 }]);
});

it("reads a thenable accessor once and preserves ordinary then fields", async () => {
  let calls = 0;
  const item = {
    get then() {
      calls++;
      return (done: (value: string) => void) => done("resolved");
    },
  };
  expect(await normalizeResult([item, { then: "next" }])).toEqual([
    "resolved",
    { then: "next" },
  ]);
  expect(calls).toBe(1);
});

it("observes earlier deferred failures if a sibling getter throws", async () => {
  const item = {
    get value(): string {
      throw new Error("Invalid field");
    },
  };
  await expect(
    normalizeResult([Promise.reject(new Error("Deferred")), item]),
  ).rejects.toThrow("Invalid field");
});
