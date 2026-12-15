import { linearRouteLimit } from "@smolter/core/match";
import * as ts from "typescript/unstable/ast";
import type { Checker } from "typescript/unstable/sync";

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
  };
  const unknown = {
    transitions: true,
    indexed: true,
    hash: true,
    recovery: true,
  };
  let mounted = false;
  function inspectMount(call: ts.Node, node: ts.Identifier) {
    mounted = true;
    if (
      !ts.isCallExpression(call) ||
      call.expression !== node ||
      call.arguments.some(ts.isSpreadElement)
    ) {
      result.hash = result.recovery = true;
      return;
    }
    const options = call.arguments[2];
    if (!options || options.kind === ts.SyntaxKind.FalseKeyword) return;
    if (options.kind === ts.SyntaxKind.TrueKeyword) {
      result.hash = true;
      return;
    }
    if (!ts.isObjectLiteralExpression(options)) {
      result.hash = result.recovery = true;
      return;
    }
    for (const property of options.properties) {
      const key = "name" in property ? property.name : undefined;
      if (
        !key ||
        !(ts.isIdentifier(key) || ts.isStringLiteral(key)) ||
        key.text === "__proto__"
      ) {
        result.hash = result.recovery = true;
        return;
      }
      if (key.text === "hash") result.hash = true;
      if (key.text === "deployment") result.recovery = true;
    }
  }
  const largeFiles =
    !directory ||
    sources.filter((source) => source.fileName.startsWith(`${directory}/`))
      .length > linearRouteLimit;
  const candidates = new Map<string, string>();
  const visit = (node: ts.Node) => {
    if (result.transitions && result.indexed && result.hash && result.recovery)
      return;
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      const specifier = node.arguments[0];
      if (!ts.isStringLiteral(specifier) || specifier.text.endsWith("/client"))
        result.hash = result.recovery = true;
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
        result.transitions = result.indexed = true;
        if (candidates.get(node.text) === "mountApplication")
          result.hash = result.recovery = true;
        return;
      }
      const declarations =
        checker.getSymbolAtLocation(node)?.declarations ?? [];
      for (const handle of declarations) {
        const declaration = handle.resolve();
        if (
          !declaration ||
          !importedFrom(declaration, /^@(?:kasperrt\/smolter|smolter)\//)
        )
          continue;
        const call = node.parent;
        if (candidates.get(node.text) === "mountApplication")
          inspectMount(call, node);
        const routes =
          ts.isCallExpression(call) && call.expression === node
            ? call.arguments[0]
            : undefined;
        const virtual =
          routes &&
          checker.getSymbolAtLocation(routes)?.declarations.some((item) => {
            const imported = item.resolve();
            return (
              imported && importedFrom(imported, /^virtual:smolter\/routes$/)
            );
          });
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
    candidates.clear();
    for (const statement of source.statements) {
      if (
        ts.isExportDeclaration(statement) &&
        statement.moduleSpecifier &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        /^@(?:kasperrt\/smolter|smolter)\//.test(statement.moduleSpecifier.text)
      ) {
        result.indexed = true;
        if (statement.moduleSpecifier.text.endsWith("/client"))
          result.hash = result.recovery = true;
      }
      if (
        largeFiles &&
        ts.isImportDeclaration(statement) &&
        importedFrom(statement, /^virtual:smolter\/routes$/)
      )
        result.indexed = true;
      if (
        !ts.isImportDeclaration(statement) ||
        !importedFrom(statement, /^@(?:kasperrt\/smolter|smolter)\//)
      )
        continue;
      const bindings = statement.importClause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) return unknown;
      for (const specifier of bindings && ts.isNamedImports(bindings)
        ? bindings.elements
        : [])
        if (factories.has((specifier.propertyName ?? specifier.name).text))
          candidates.set(
            specifier.name.text,
            (specifier.propertyName ?? specifier.name).text,
          );
    }
    visit(source);
    if (result.transitions && result.indexed && result.hash && result.recovery)
      break;
  }
  if (!mounted) result.hash = result.recovery = true;
  return result;
}
