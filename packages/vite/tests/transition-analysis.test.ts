import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { analyzePrefetch } from "../src/prefetch-analysis.ts";

it.for([
  ["start(routes)", false, true, false],
  ["start(routes, {}, { hydrate: false })", false, false, false],
  ["start(routes, undefined, { hydrate: false })", false, false, false],
  ["start(routes, void 0, { hydrate: false })", false, false, false],
  [
    "function run(undefined) { start(routes, undefined, { hydrate: false }) }",
    true,
    false,
    false,
  ],
  ["start(routes, root, { hydrate: false })", true, false, false],
  ["start(routes, { loaderPath }, { hydrate: value })", true, true, false],
  ["start(routes, { ...root }, { hydrate: false })", true, false, false],
  ["start(routes, {}, { get hydrate() {return false} })", false, true, false],
  ["start(routes, {}, { hydrate: false, hydrate: true })", false, true, true],
  [
    "start(routes, {}, { hydrate: false, __proto__: options })",
    false,
    true,
    true,
  ],
  ["start(routes, {}, { hydrate: false, ...options })", false, true, true],
  ["start(routes, {}, { discover })", false, true, true],
  ["start(routes, {}, { hydrate: false }); start(routes)", false, true, false],
  ["start(routes); routes.push(other)", false, true, true],
  ["const copy = routes.slice(); start(copy)", false, true, true],
  ["start(routes); export { routes }", false, true, true],
  [
    'start(routes); export { default } from "virtual:smolter/routes"',
    false,
    true,
    true,
  ],
  ['start(routes); import("virtual:smolter/routes")', false, true, true],
  [
    "start(routes, {}, { hydrate: false }); import(moduleName)",
    true,
    true,
    true,
  ],
  ["start(routes); const external = start", true, true, true],
  ["start(...args)", true, true, true],
] as const)(
  "preserves the required document and data paths for %s",
  async ([source, rootData, hydrate, dynamicRoutes], context) => {
    const root = await mkdtemp(join(tmpdir(), "smolter-document-analysis-"));
    context.onTestFinished(() => rm(root, { recursive: true, force: true }));
    await writeFile(
      join(root, "entry.ts"),
      `
      import {mountApplication as start} from "@kasperrt/smolter/react/client";
      import routes from "virtual:smolter/routes";
      ${source};`,
    );
    let selected: unknown;
    await analyzePrefetch(
      root,
      undefined,
      (value) => {
        selected = value;
      },
      join(root, "routes"),
    );
    expect(selected).toMatchObject({
      rootData,
      hydrate,
      dynamicRoutes,
      browser: true,
    });
  },
);

it.for([
  ["router([])", false, false],
  [
    'router([]); import { RouterApplication } from "@kasperrt/smolter/preact"',
    false,
    true,
  ],
  ["router([], { url })", false, false],
  ["router([], { browser: true })", true, false],
  ["router([], { hydrationData })", false, true],
  ["router([], { ...options })", true, true],
  ["router([], { [key]: true })", true, true],
  ["router([], { __proto__: options })", true, true],
  ["router([], options)", true, true],
  ["router([]); router([], { hydrationData, browser })", true, true],
  ["router([]); export { router }", true, true],
  ["router([]); export default { router }", true, true],
  ["router([]); const alias = router; alias([], options)", true, true],
  ['router([]); import("@kasperrt/smolter/preact")', true, true],
  ['router([]); import * as lib from "@kasperrt/smolter/react"', true, true],
  [
    'router([]); import { loadRouter } from "@kasperrt/smolter/react/server"',
    false,
    true,
  ],
] as const)(
  "selects browser and hydration code for %s",
  async ([source, browser, hydrate], context) => {
    const root = await mkdtemp(join(tmpdir(), "smolter-router-analysis-"));
    context.onTestFinished(() => rm(root, { recursive: true, force: true }));
    await writeFile(
      join(root, "entry.ts"),
      `
      import {createDataRouter as router} from "@kasperrt/smolter/preact";
      ${source};`,
    );
    let selected: unknown;
    await analyzePrefetch(root, undefined, (value) => {
      selected = value;
    });
    expect(selected).toMatchObject({ browser, hydrate, dynamicRoutes: true });
  },
);

it.for([
  ["export const routes = [];", false],
  ["export function viewTransition(commit) { commit(); }", true],
  ["const route = {}; route[globalThis.name] = globalThis.handler;", true],
  ["Object.assign(globalThis.route, globalThis.options);", true],
  [
    'import * as router from "@kasperrt/smolter/preact"; console.log(router);',
    true,
  ],
  [
    'import { createDataRouter as make } from "@kasperrt/smolter/react"; make(globalThis.routes);',
    true,
  ],
  [
    'import { mountApplication as mount } from "@kasperrt/smolter/preact/client"; globalThis.mount = mount;',
    true,
  ],
  [
    'import routes from "virtual:smolter/routes"; import { mountApplication } from "@kasperrt/smolter/preact/client"; mountApplication(routes, {});',
    false,
  ],
  [
    'import { mountApplication } from "@kasperrt/smolter/preact/client"; export function example(mountApplication) { mountApplication([]); }',
    false,
  ],
] as const)(
  "retains transitions conservatively for %s",
  async ([source, expected], context) => {
    const root = await mkdtemp(join(tmpdir(), "smolter-transition-analysis-"));
    context.onTestFinished(() => rm(root, { recursive: true, force: true }));
    await writeFile(join(root, "entry.ts"), source);
    let enabled = true;
    await analyzePrefetch(root, undefined, (value) => {
      enabled = value.transitions;
    });
    expect(enabled).toBe(expected);
  },
);

it.for([
  ["start([], {}, true)", true, false],
  ["start([], {}, { deployment })", false, true],
  ["start([], {}, { hash: enabled })", true, false],
  ["start([], {}, options)", true, true],
  ["start([], {}); export { start }", true, true, true],
  ["start([], {}); export { start as run }", true, true, true],
  ["start([], {}); console.log({ start })", true, true, true],
  ["start([], {}, { [key]: enabled })", true, true],
  ["start([], {}, { __proto__: options })", true, true],
  ["start([], {}, { ...options })", true, true],
  ["start([], {}); start([], {}, { hash, deployment })", true, true],
  ['start([], {}); import("@kasperrt/smolter/preact/client")', true, true],
  [
    'start([], {}); export * from "@kasperrt/smolter/preact/client"',
    true,
    true,
    true,
  ],
] as const)(
  "selects mount capabilities for %s",
  async ([source, hash, recovery, indexed = false], context) => {
    const root = await mkdtemp(join(tmpdir(), "smolter-mount-analysis-"));
    context.onTestFinished(() => rm(root, { recursive: true, force: true }));
    await writeFile(
      join(root, "entry.ts"),
      `import { mountApplication as start } from "@kasperrt/smolter/react/client"; ${source};`,
    );
    let selected: unknown;
    await analyzePrefetch(root, undefined, (value) => {
      selected = value;
    });
    expect(selected).toMatchObject({
      hash,
      recovery,
      indexed,
    });
  },
);
