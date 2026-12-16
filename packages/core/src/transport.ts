import { restoreError } from "./errors.ts";
import { dataSuffix } from "./namespace.ts";

/** Parse an origin-form Node request target without accepting absolute-form or malformed URLs. */
export function requestURL(target: string | undefined): URL | Error {
  const value = target ?? "/";
  const path = value.split(/[?#]/, 1)[0] ?? "";
  const href = `http://local${value}`;
  if (
    !value.startsWith("/") ||
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.includes("\\") ||
    !URL.canParse(href)
  )
    return new Error("Bad request");
  const url = new URL(href);
  if (url.pathname.startsWith("//") || url.username || url.password)
    return new Error("Bad request");
  return url;
}

/** Internal transport encoding preserves the complete route pathname and query. */
export function dataURL(url: URL, endpoint?: string): string {
  if (url.pathname.startsWith("//")) throw new TypeError("Invalid route URL");
  return endpoint
    ? `${endpoint}?url=${encodeURIComponent(url.pathname + url.search)}`
    : `${url.pathname}${dataSuffix()}${url.search}`;
}

/** Normalize before dispatch; legacy endpoints are accepted only when configured. */
export function dataTarget(
  url: URL,
  endpoint?: string,
  suffix: string = dataSuffix(),
): string | Error | undefined {
  const legacy = endpoint !== undefined && url.pathname === endpoint;
  if (!legacy && !url.pathname.endsWith(suffix)) return;
  if (legacy && url.searchParams.getAll("url").length !== 1)
    return new Error("Invalid route URL");
  const target = legacy
    ? url.searchParams.get("url")
    : url.pathname.slice(0, -suffix.length) + url.search;
  if (
    !target?.startsWith("/") ||
    target.startsWith("//") ||
    /[\\\u0000-\u0020]/.test(target)
  )
    return new Error("Invalid route URL");
  const normalized = new URL(target, url.origin);
  if (normalized.origin !== url.origin || normalized.hash)
    return new Error("Invalid route URL");
  return normalized.pathname + normalized.search;
}

// A serialized failure or a thrown Response needs normalizing even when a
// generated page has no browser loader and cannot return deferred data.
export function transportResult(value: unknown) {
  if (
    value &&
    typeof value === "object" &&
    Object.hasOwn(value, "__routeError") &&
    Object.keys(value).length === 1
  )
    return restoreError(Reflect.get(value, "__routeError"));
  if (value instanceof Response) return readResponse(value);
}

async function readResponse(value: Response) {
  if (value.headers.has("Location")) return value;
  if (!value.ok)
    return Object.assign(Error(await value.text()), {
      status: value.status,
      statusText: value.statusText,
    });
  return value.json();
}
