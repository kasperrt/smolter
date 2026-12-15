import { expect, it } from "vitest";
import { matchRoutes } from "../src/match.ts";

const filler = Array.from({ length: 24 }, (_, i) =>
  Object.freeze({ path: `/static/${i}` }),
);

it("matches in declaration order across literal prefixes, params and splats", () => {
  const named = { path: "/:category/list/:item" };
  const fixed = { path: "/shop/list/1" };
  const routes = [...filler, named, fixed, { path: "/shop/*" }, { path: "*" }];
  expect(matchRoutes(routes, "/shop/list/1")).toEqual({
    route: named,
    params: { category: "shop", item: "1" },
  });
  expect(matchRoutes(routes, "/shop/list/a%26b+c%2Fd/")?.params).toEqual({
    category: "shop",
    item: "a&b+c/d",
  });
  expect(matchRoutes(routes, "/shop")?.params).toEqual({ "*": "" });
  expect(matchRoutes(routes, "/shop//files")?.params).toEqual({
    "*": "/files",
  });
  expect(matchRoutes(routes, "/other")?.params).toEqual({ "*": "/other" });
  routes.splice(filler.length, 2, fixed, named);
  expect(matchRoutes(routes, "/shop/list/1")?.route).toBe(fixed);
});

it("refreshes a previously skipped prefix and observes same-path replacements", () => {
  const first = { path: "/elsewhere" };
  const second = { path: "/orders/:id" };
  const routes = [first, ...filler, second];
  expect(matchRoutes(routes, "/orders/1")?.route).toBe(second);
  expect(matchRoutes(routes, "/orders/2")?.route).toBe(second);
  first.path = "/orders/:slug";
  expect(matchRoutes(routes, "/orders/2")).toEqual({
    route: first,
    params: { slug: "2" },
  });
  const replacement = Object.freeze({ path: first.path });
  routes[0] = replacement;
  const result = matchRoutes(routes, "/orders/3")!;
  expect(result.route).toBe(replacement);
  result.params.slug = "local";
  expect(matchRoutes(routes, "/orders/3")?.params).toEqual({ slug: "3" });
  routes.shift();
  expect(matchRoutes(routes, "/orders/4")?.route).toBe(second);
  second.path = "/later/:id";
  expect(matchRoutes(routes, "/orders/4")).toBeUndefined();
  expect(matchRoutes(routes, "/later/%E0%A4%A")?.params.id).toBe("�%A");
});

it("checks the complete literal beyond the index depth and handles deep misses", () => {
  const prefix = "/long".repeat(40);
  const hit = { path: `${prefix}/yes/:id` };
  const routes = Object.freeze([...filler, { path: `${prefix}/no/:id` }, hit]);
  expect(matchRoutes(routes, `${prefix}/yes/42`)?.route).toBe(hit);
  expect(matchRoutes(routes, `${prefix}/yes/`)).toBeUndefined();
  expect(matchRoutes(routes, "/x".repeat(10_000))).toBeUndefined();
});

it("agrees with a linear scan for mixed patterns and overlapping prefixes", () => {
  const patterns = [
    "/x/:id/:detail",
    "/a//b",
    "/a///",
    "/a/other/",
    "/a/:name",
    "x/:id",
    "/x/*",
    "/*literal",
    "/:id/fixed",
    "/:lang/:category/edit",
    "/a/:id/details",
    "/:id/",
    "/a/:name/v",
    "relative",
    ":id",
    "/",
    "/*",
  ];
  const paths = [
    "/",
    "/a///",
    "/a//b",
    "/a/other",
    "/a/",
    "/a//",
    "/a/other/v",
    "relative",
    "/x/1",
    "/x/",
    "/x/1/z",
    "/x/1//",
    "x/42",
    "/b/fixed",
    "/en/music/edit",
    "/a/123/details",
    "/%2F",
    "/*literal",
  ];
  const routes = patterns.map((path) => ({ path }));
  for (let i = 0; i < patterns.length; i++) {
    routes.push(routes.shift()!);
    for (const path of paths) {
      const expected = routes
        .map((route) => matchRoutes([route], path))
        .find(Boolean);
      expect(matchRoutes(routes, path), path).toEqual(expected);
    }
  }
});
