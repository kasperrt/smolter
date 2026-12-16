import { expect, it } from "vitest";
import { linearRouteLimit, matchRoutes } from "../src/match.ts";

const filler = Array.from({ length: linearRouteLimit }, (_, i) =>
  Object.freeze({ path: `/static/${i}` }),
);

it("tracks edits, reordering and replacement on a small, live route table", () => {
  const item = { path: "/items/:id" };
  const routes = [...filler.slice(0, 8), item, { path: "/items/new/" }];
  expect(matchRoutes(routes, "/items/new")?.params).toEqual({ id: "new" });
  item.path = "/items/old";
  expect(matchRoutes(routes, "/items/new/")?.route).toBe(routes[9]);
  expect(matchRoutes(routes, "/items/old")?.params).toEqual({});
  item.path = "/items/:slug/";
  expect(matchRoutes(routes, "/items/%2B+%26")?.params).toEqual({
    slug: "++&",
  });
  routes.reverse();
  expect(matchRoutes(routes, "/items/new")?.params).toEqual({});
  const replacement = { path: item.path };
  routes[1] = replacement;
  expect(matchRoutes(routes, "/items/42")?.route).toBe(replacement);
  expect(matchRoutes(routes, "/items/")?.params).toBeUndefined();
});

it("does not share matches or handlers between copies with a common prefix", () => {
  const original = [...filler, { path: "/:lang/constructor/:lang" }];
  const copy = original.slice();
  copy[2] = { path: "/:lang/constructor/*" };
  copy[copy.length - 1] = { path: "/__proto__/edit" };
  expect(matchRoutes(original, "/en/constructor/fr")?.params).toEqual({
    lang: "fr",
  });
  expect(matchRoutes(copy, "/en/constructor/fr")?.route).toBe(copy[2]);
  expect(matchRoutes(copy, "/__proto__/edit")?.route).toBe(copy.at(-1));
  expect(matchRoutes(original, "/__proto__/edit")).toBeUndefined();
  const replacement = { path: original.at(-1)!.path };
  expect(
    matchRoutes([...filler, replacement], "/en/constructor/de")?.route,
  ).toBe(replacement);
});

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
  const routes = [...patterns.map((path) => ({ path })), ...filler];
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
