import { linearRouteLimit } from "@smolter/core/match";
import * as ts from "typescript/unstable/ast";
import type { Checker } from "typescript/unstable/sync";
import { isRouteFile } from "./route-modules.ts";

const smolterModule = /^@(?:kasperrt\/smolter|smolter)\//;
const routeModule = /^virtual:smolter\/routes$/;
const factories = new Set([
  "mountApplication",
  "createRouter",
  "createDataRouter",
  "createNestedRouter",
]);

function importedFrom(node: ts.Node, module: RegExp): boolean {
  for (
    let current: ts.Node | undefined = node;
    current;
    current = current.parent
  ) {
    if (ts.isImportDeclaration(current))
      return (
        ts.isStringLiteral(current.moduleSpecifier) &&
        module.test(current.moduleSpecifier.text)
      );
  }
  return false;
}

// File route exports are statically known. Manual factories, escaping references
// and computed writes retain support rather than guessing about runtime routes.
export interface RoutingCapabilities {
  transitions: boolean;
  indexed: boolean;
  hash: boolean;
  recovery: boolean;
  browser: boolean;
  rootData: boolean;
  hydrate: boolean;
  /** The mounted table may include arbitrary handlers supplied by the application. */
  dynamicRoutes: boolean;
}

const routerOptions = { browser: true, hydrate: true };
const mountOptions = {
  hash: true,
  recovery: true,
  rootData: true,
  dynamicRoutes: true,
};

export const allRoutingCapabilities: RoutingCapabilities = {
  transitions: true,
  indexed: true,
  ...routerOptions,
  ...mountOptions,
};

// An unknown key can shadow a previous flag, including through the prototype.
function fields(options: ts.Node | undefined, checker: Checker) {
  const keys = new Map<string, ts.Node>();
  if (
    !options ||
    options.kind === ts.SyntaxKind.VoidExpression ||
    (ts.isIdentifier(options) &&
      options.text === "undefined" &&
      !checker.getSymbolAtLocation(options)?.declarations.length)
  )
    return keys;
  if (!ts.isObjectLiteralExpression(options)) return;
  for (const property of options.properties) {
    const key = "name" in property ? property.name : undefined;
    if (
      !key ||
      !(ts.isIdentifier(key) || ts.isStringLiteral(key)) ||
      key.text === "__proto__" ||
      keys.has(key.text)
    )
      return;
    keys.set(key.text, property);
  }
  return keys;
}

export function routingCapabilities(
  sources: readonly ts.SourceFile[],
  checker: Checker,
  directory?: string,
): RoutingCapabilities {
  const result = {
    transitions: false,
    indexed: false,
    hash: false,
    recovery: false,
    browser: false,
    rootData: false,
    hydrate: false,
    dynamicRoutes: !directory,
  };
  let mounted = false;
  let routed = false;
  function unknownMount() {
    Object.assign(result, routerOptions, mountOptions);
  }
  function inspectFactory(call: ts.Node, node: ts.Identifier, factory: string) {
    routed = true;
    const mount = factory === "mountApplication";
    if (
      !ts.isCallExpression(call) ||
      call.expression !== node ||
      call.arguments.some(ts.isSpreadElement)
    ) {
      Object.assign(result, routerOptions);
      if (mount) Object.assign(result, mountOptions);
      return;
    }
    if (!mount) {
      const keys = fields(call.arguments[1], checker);
      result.browser ||= !keys || keys.has("browser");
      result.hydrate ||= !keys || keys.has("hydrationData");
      return;
    }
    mounted = true;
    result.browser = true;
    const root = fields(call.arguments[1], checker);
    result.rootData ||= !root || root.has("loaderPath");
    const options = call.arguments[2];
    if (
      !options ||
      options.kind === ts.SyntaxKind.FalseKeyword ||
      options.kind === ts.SyntaxKind.TrueKeyword
    ) {
      result.hash ||= options?.kind === ts.SyntaxKind.TrueKeyword;
      result.hydrate = true;
      return;
    }
    const keys = fields(options, checker);
    if (!keys) {
      result.hash = true;
      result.recovery = true;
      result.hydrate = true;
      result.dynamicRoutes = true;
      return;
    }
    result.dynamicRoutes ||= keys.has("discover");
    result.hash ||= keys.has("hash");
    result.recovery ||= keys.has("deployment");
    const hydrate = keys.get("hydrate");
    // SSR middleware may be disabled while a separate server still renders
    // the document. Only an explicit client-only mount opts out of hydration.
    result.hydrate ||=
      !hydrate ||
      !ts.isPropertyAssignment(hydrate) ||
      hydrate.initializer.kind !== ts.SyntaxKind.FalseKeyword;
  }
  const largeFiles =
    !directory ||
    sources.filter((source) => isRouteFile(directory, source.fileName)).length >
      linearRouteLimit;
  const candidates = new Map<string, string>();
  // The table is mutable. Another reference could add a handler before
  // mounting, even when every route file only exports a view.
  const imports = new Set<string>();
  const direct = new Set<ts.Node>();
  const complete = () =>
    result.transitions &&
    result.indexed &&
    result.hash &&
    result.recovery &&
    result.browser &&
    result.hydrate &&
    result.rootData &&
    result.dynamicRoutes;
  const visit = (node: ts.Node) => {
    if (complete()) return;
    if (
      ts.isIdentifier(node) &&
      imports.has(node.text) &&
      !importedFrom(node, /./) &&
      !direct.has(node)
    )
      result.dynamicRoutes = true;
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      const specifier = node.arguments[0];
      if (!ts.isStringLiteral(specifier)) {
        Object.assign(result, allRoutingCapabilities);
        return;
      }
      const name = specifier.text;
      if (routeModule.test(name)) result.dynamicRoutes = true;
      if (smolterModule.test(name) || routeModule.test(name))
        Object.assign(result, routerOptions);
      if (name.endsWith("/client")) unknownMount();
    }
    if (
      ts.isBinaryExpression(node) &&
      ts.isElementAccessExpression(node.left) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    )
      result.transitions = true;
    if (
      ts.isCallExpression(node) &&
      /^(?:Object\.(?:assign|defineProperty|defineProperties)|Reflect\.set)$/.test(
        node.expression.getText(),
      )
    )
      result.transitions = true;
    if (
      ts.isIdentifier(node) &&
      candidates.has(node.text) &&
      !importedFrom(node, /./)
    ) {
      // A shorthand or local export resolves to the property/export symbol.
      // Its imported value can be called later with arbitrary arguments.
      if (
        ts.isExportSpecifier(node.parent) ||
        ts.isShorthandPropertyAssignment(node.parent)
      ) {
        Object.assign(result, routerOptions, {
          transitions: true,
          indexed: true,
        });
        if (candidates.get(node.text) === "mountApplication") unknownMount();
        return;
      }
      const declarations =
        checker.getSymbolAtLocation(node)?.declarations ?? [];
      for (const handle of declarations) {
        const declaration = handle.resolve();
        if (!declaration || !importedFrom(declaration, smolterModule)) continue;
        const call = node.parent;
        inspectFactory(call, node, candidates.get(node.text)!);
        const routes =
          ts.isCallExpression(call) && call.expression === node
            ? call.arguments[0]
            : undefined;
        const virtual =
          routes &&
          checker.getSymbolAtLocation(routes)?.declarations.some((item) => {
            const imported = item.resolve();
            return imported && importedFrom(imported, routeModule);
          });
        if (candidates.get(node.text) === "mountApplication") {
          if (
            !virtual ||
            !routes ||
            !ts.isIdentifier(routes) ||
            !imports.has(routes.text)
          )
            result.dynamicRoutes = true;
          if (routes) direct.add(routes);
        }
        if (virtual) {
          if (largeFiles) result.indexed = true;
          continue;
        }
        result.transitions = true;
        // Only omit the acceleration structure for known small route arrays.
        // A mutable or opaque source can still supply an arbitrarily large table.
        if (
          !routes ||
          !ts.isArrayLiteralExpression(routes) ||
          routes.elements.length > linearRouteLimit ||
          routes.elements.some(ts.isSpreadElement)
        )
          result.indexed = true;
      }
    }
    node.forEachChild(visit);
  };
  for (const source of sources) {
    if (source.text.includes("viewTransition")) result.transitions = true;
    imports.clear();
    direct.clear();
    candidates.clear();
    for (const statement of source.statements) {
      if (
        ts.isExportDeclaration(statement) &&
        statement.moduleSpecifier &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text === "virtual:smolter/routes"
      )
        Object.assign(result, routerOptions, { dynamicRoutes: true });
      if (
        ts.isExportDeclaration(statement) &&
        statement.moduleSpecifier &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        smolterModule.test(statement.moduleSpecifier.text)
      ) {
        Object.assign(result, routerOptions, { indexed: true });
        if (statement.moduleSpecifier.text.endsWith("/client")) unknownMount();
      }
      if (
        ts.isImportDeclaration(statement) &&
        importedFrom(statement, routeModule)
      ) {
        if (largeFiles) result.indexed = true;
        const clause = statement.importClause;
        if (clause?.name) imports.add(clause.name.text);
        if (clause?.namedBindings)
          Object.assign(result, routerOptions, { dynamicRoutes: true });
      }
      if (
        !ts.isImportDeclaration(statement) ||
        !importedFrom(statement, smolterModule)
      )
        continue;
      if (importedFrom(statement, /\/server$/)) result.hydrate = true;
      const bindings = statement.importClause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings))
        return allRoutingCapabilities;
      if (!bindings || !ts.isNamedImports(bindings)) continue;
      for (const specifier of bindings.elements) {
        const name = (specifier.propertyName ?? specifier.name).text;
        if (name === "RouterApplication") result.hydrate = true;
        if (factories.has(name)) candidates.set(specifier.name.text, name);
      }
    }
    visit(source);
    if (complete()) break;
  }
  if (!mounted) Object.assign(result, mountOptions);
  if (!routed) Object.assign(result, routerOptions);
  return result;
}
