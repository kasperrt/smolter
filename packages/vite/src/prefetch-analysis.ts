import { existsSync } from "node:fs";
import { glob } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { safeWrapAsync } from "@smolter/core";
import * as ts from "typescript/unstable/ast";
import {
  API,
  type Checker,
  SignatureKind,
  type Snapshot,
  SymbolFlags,
  type Type,
  TypeFlags,
} from "typescript/unstable/sync";
import {
  type RoutingCapabilities,
  routingCapabilities,
} from "./transition-analysis.ts";

export interface PrefetchCapabilities {
  intent: boolean;
  viewport: boolean;
  data: boolean;
}

const adapter =
  /^@(?:kasperrt\/smolter|smolter)\/(?:react|preact)(?:\/nested)?$/;
const linkNames = new Set(["Link", "NavLink"]);

function adapterImport(node: ts.Node): boolean {
  for (
    let current: ts.Node | undefined = node;
    current;
    current = current.parent
  ) {
    if (ts.isImportDeclaration(current))
      return (
        ts.isStringLiteral(current.moduleSpecifier) &&
        adapter.test(current.moduleSpecifier.text)
      );
  }
  return false;
}

function isLink(node: ts.Node, checker: Checker, direct = false): boolean {
  const symbol = checker.getSymbolAtLocation(node);
  const declarations =
    symbol?.declarations.flatMap((handle) => {
      const node = handle.resolve();
      return node ? [node] : [];
    }) ?? [];
  if (
    declarations.some(
      (declaration) =>
        ts.isImportSpecifier(declaration) &&
        linkNames.has((declaration.propertyName ?? declaration.name).text) &&
        adapterImport(declaration),
    )
  )
    return true;
  if (ts.isPropertyAccessExpression(node) && linkNames.has(node.name.text)) {
    const namespace = checker.getSymbolAtLocation(node.expression);
    if (
      namespace?.declarations.some((handle) => {
        const node = handle.resolve();
        return node ? adapterImport(node) : false;
      })
    )
      return true;
  }
  if (direct) return false;
  const type = checker.getTypeAtLocation(node);
  return Boolean(
    type &&
      checker
        .getSignaturesOfType(type, SignatureKind.Call)
        .some((signature) => {
          const declaration = signature.declaration?.resolve();
          return Boolean(
            declaration &&
              ts.isFunctionDeclaration(declaration) &&
              declaration.name &&
              linkNames.has(String(declaration.name.getText())) &&
              /\/(?:react|preact)\/(?:src\/)?navigation\.(?:d\.)?tsx?$/.test(
                declaration.getSourceFile().fileName,
              ),
          );
        }),
  );
}

function modes(type: Type | undefined): Set<string> {
  if (!type) return new Set(["intent", "viewport"]);
  if (type.isUnionType())
    return new Set(
      (type.getTypes() ?? []).flatMap((member) => [...modes(member)]),
    );
  if (type.isStringLiteralType()) return new Set([type.value]);
  if (type.flags & (TypeFlags.Undefined | TypeFlags.Null | TypeFlags.Void))
    return new Set(["intent"]);
  if (type.flags & TypeFlags.Never) return new Set();
  return new Set(["intent", "viewport"]);
}

function canBeTrue(type: Type | undefined): boolean {
  if (!type) return true;
  if (type.isUnionType()) return (type.getTypes() ?? []).some(canBeTrue);
  if (type.flags & (TypeFlags.Undefined | TypeFlags.Null | TypeFlags.Never))
    return false;
  return (
    !(type.flags & TypeFlags.BooleanLiteral) ||
    (type.isBooleanLiteralType() && type.value === true)
  );
}

// A dev server keeps the native compiler between edits. A changed file set
// or tsconfig creates a fresh project. Production builds always close theirs.
export interface PrefetchProject {
  api?: API;
  snapshot?: Snapshot;
  config?: string;
  changed: Set<string>;
}

export function closeProject(project: PrefetchProject) {
  project.api?.close();
  project.api = undefined;
  project.snapshot = undefined;
  project.changed.clear();
}

// Analyze source types, not transformed JSX. A union retains every possible mode;
// opaque types retain all capabilities instead of silently disabling behavior.
export async function analyzePrefetch(
  root: string,
  watch?: (file: string) => void,
  routing?: (capabilities: RoutingCapabilities) => void,
  routeDirectory?: string,
  project?: PrefetchProject,
): Promise<PrefetchCapabilities> {
  let directory = resolve(root);
  while (
    !existsSync(join(directory, "tsconfig.json")) &&
    dirname(directory) !== directory
  )
    directory = dirname(directory);
  const configPath = existsSync(join(directory, "tsconfig.json"))
    ? join(directory, "tsconfig.json")
    : undefined;
  if (configPath) watch?.(configPath);
  const roots: string[] = [];
  for await (const file of glob("**/*.{ts,tsx,js,jsx,mts,mjs}", {
    cwd: root,
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.generated/**",
      "**/*.test.*",
      "**/*.spec.*",
      "**/tests/**",
      "**/.git/**",
      "**/*.config.*",
    ],
  }))
    roots.push(resolve(root, file));
  if (!roots.length) {
    if (project) closeProject(project);
    return { intent: true, viewport: true, data: true };
  }
  const virtualConfig = join(resolve(root), ".smolter-prefetch.json");
  const config = JSON.stringify({
    extends: configPath,
    files: roots,
    include: [],
    compilerOptions: {
      allowJs: true,
      noEmit: true,
      strictNullChecks: true,
      jsx: "preserve",
      moduleResolution: "bundler",
      module: "esnext",
    },
  });
  if (project && project.config !== config) closeProject(project);
  const api =
    project?.api ??
    new API({
      cwd: root,
      fs: {
        readFile: (file) => (file === virtualConfig ? config : undefined),
        fileExists: (file) => (file === virtualConfig ? true : undefined),
      },
    });
  const changed = project ? [...project.changed] : [];
  if (project) {
    project.api = api;
    project.config = config;
    project.changed.clear();
  }
  const { data: result, error } = await safeWrapAsync(() => {
    const snapshot = api.updateSnapshot({
      openProjects: [virtualConfig],
      ...(changed.length > 0 && { fileChanges: { changed } }),
    });
    // The compiler derives changes from a live snapshot. Release its predecessor
    // only after updating, so imported source and type edits stay visible.
    if (project) {
      project.snapshot?.dispose();
      project.snapshot = snapshot;
    }
    const opened = snapshot.getProject(virtualConfig);
    if (!opened)
      return new Error("TypeScript did not open the prefetch analysis project");
    const { program, checker } = opened;
    const diagnostic = program.getConfigFileParsingDiagnostics()[0];
    if (diagnostic) return new Error(diagnostic.text);
    const result: PrefetchCapabilities = {
      intent: false,
      viewport: false,
      data: false,
    };
    const all = () => {
      result.intent = result.viewport = result.data = true;
    };
    const complete = () => result.intent && result.viewport && result.data;
    function props(node?: ts.Node, attributes?: ts.JsxAttributes) {
      if (!node) {
        result.intent = true;
        return;
      }
      let selected = new Set(["intent"]);
      let data = false;
      const spread = (expression: ts.Node) => {
        const type = checker.getTypeAtLocation(expression);
        const alternatives = type?.isUnionType()
          ? (type.getTypes() ?? [])
          : [type];
        const combined = new Set<string>();
        let combinedData = false;
        for (const alternative of alternatives) {
          let branch = selected;
          let branchData = data;
          if (
            !alternative ||
            alternative.flags & (TypeFlags.Any | TypeFlags.Unknown) ||
            checker.getIndexInfosOfType(alternative).length
          ) {
            combined.add("intent");
            combined.add("viewport");
            combinedData = true;
            continue;
          }
          for (const name of ["prefetch", "prefetchData"]) {
            const property = checker.getPropertyOfType(alternative, name);
            if (!property) continue;
            const value = checker.getTypeOfSymbolAtLocation(
              property,
              expression,
            );
            const optional = Boolean(property.flags & SymbolFlags.Optional);
            if (name === "prefetchData") {
              branchData = (optional && branchData) || canBeTrue(value);
              continue;
            }
            branch = new Set([...(optional ? branch : []), ...modes(value)]);
          }
          for (const mode of branch) combined.add(mode);
          combinedData ||= branchData;
        }
        selected = combined;
        data = combinedData;
      };
      if (!attributes) spread(node);
      for (const attribute of attributes?.properties ?? []) {
        if (ts.isJsxSpreadAttribute(attribute)) {
          spread(attribute.expression);
          continue;
        }
        const name = attribute.name.getText();
        if (name !== "prefetch" && name !== "prefetchData") continue;
        const initializer = attribute.initializer;
        const expression =
          initializer &&
          (ts.isJsxExpression(initializer)
            ? initializer.expression
            : initializer);
        if (name === "prefetchData") {
          data =
            !expression ||
            (expression.kind !== ts.SyntaxKind.FalseKeyword &&
              canBeTrue(checker.getTypeAtLocation(expression)));
          continue;
        }
        selected = expression
          ? ts.isStringLiteral(expression)
            ? new Set([expression.text])
            : modes(checker.getTypeAtLocation(expression))
          : new Set(["intent", "viewport"]);
      }
      result.intent ||= selected.has("intent");
      result.viewport ||= selected.has("viewport");
      result.data ||=
        data && (selected.has("intent") || selected.has("viewport"));
    }
    const sources = program.getSourceFileNames().flatMap((file) => {
      // Track type edits but avoid transferring library and dependency ASTs
      // from the compiler. Their types remain available to the checker.
      if (file.includes("/node_modules/")) return [];
      watch?.(file);
      if (
        /\.d\.[cm]?ts$|\/(?:\.generated|dist|packages)\/(?:core|react|preact|client|server|vite)\//.test(
          file,
        )
      )
        return [];
      const source = program.getSourceFile(file);
      return source && !source.isDeclarationFile ? [source] : [];
    });
    routing?.(routingCapabilities(sources, checker, routeDirectory));
    // Direct JSX imports often retain every capability without inferring unrelated
    // expressions. If they do not, the full pass still handles aliases and escapes.
    for (const direct of [true, false]) {
      if (complete()) break;
      const visit = (node: ts.Node) => {
        if (complete()) return;
        if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
          if (isLink(node.tagName, checker, direct))
            props(node, node.attributes);
        }
        if (direct) {
          node.forEachChild(visit);
          return;
        }
        if (
          ts.isPropertyAccessExpression(node) &&
          node.name.text === "prefetch"
        ) {
          const type = checker.getTypeAtLocation(node);
          if (
            !type ||
            checker.getSignaturesOfType(type, SignatureKind.Call).length ||
            type.flags & TypeFlags.Any
          )
            result.data = true;
        }
        if (
          ts.isBindingElement(node) &&
          (node.propertyName ?? node.name)?.getText() === "prefetch"
        )
          result.data = true;
        if (ts.isCallExpression(node)) {
          if (
            ts.isPropertyAccessExpression(node.expression) &&
            node.expression.name.text === "prefetch"
          )
            result.data = true;
          if (node.arguments[0] && isLink(node.arguments[0], checker)) {
            props(node.arguments[1]);
          }
        }
        // Passing Link as an uninspectable value (for example a component prop)
        // keeps all capabilities. Ordinary JSX tags and createElement are handled above.
        if (
          ts.isIdentifier(node) &&
          !ts.isPropertyAccessExpression(node.parent) &&
          !ts.isJsxOpeningElement(node.parent) &&
          !ts.isJsxClosingElement(node.parent) &&
          !ts.isJsxSelfClosingElement(node.parent) &&
          !(
            ts.isCallExpression(node.parent) &&
            node.parent.arguments[0] === node
          ) &&
          !adapterImport(node) &&
          isLink(node, checker)
        )
          all();
        node.forEachChild(visit);
      };
      for (const source of sources) {
        if (complete()) break;
        visit(source);
      }
    }
    return result;
  });
  if (!project) api.close();
  if (!result) {
    if (project) closeProject(project);
    throw error;
  }
  return result;
}
