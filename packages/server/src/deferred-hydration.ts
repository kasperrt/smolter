import { safeWrapAsync } from "@smolter/core";
import { namespace } from "@smolter/core/namespace";
import { serializeData } from "@smolter/core/serialize";

const encoder = new TextEncoder();
const hydrationSentinel = new RegExp(
  `^__${namespace}(?:Pending|Rejected|Undefined|Literal)$`,
);
const pendingTag = `__${namespace}Pending`;
const queue = `window.__${namespace}Deferred`;
// Named elements can shadow the global; only an array is a settlement queue.
const push = `(Array.isArray(${queue})?${queue}:${queue}=[]).push`;

/** Escape plain user objects whose single key matches an internal hydration sentinel. */
export function literalTag(key: string) {
  if (hydrationSentinel.test(key)) return `__${namespace}Literal`;
}
function escapeHydrationObject(entries: [string, unknown][]): unknown {
  const tag = entries.length === 1 && literalTag(entries[0][0]);
  if (tag) return { [tag]: entries[0] };
  return Object.fromEntries(entries);
}

/** Encode deferred values without delaying the initial document snapshot. */
export function deferredHydration(value: unknown, nonce?: string) {
  const promises = new Map<Promise<unknown>, number>();
  let pending = 0;
  let closed = false;
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const attribute = nonce
    ? ` nonce="${nonce.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")}"`
    : "";
  const stream = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
    },
    cancel() {
      closed = true;
    },
  });
  function encode(value: unknown): unknown {
    if (value instanceof Promise) {
      const existing = promises.get(value);
      if (existing !== undefined) return { [pendingTag]: existing };
      const id = promises.size;
      promises.set(value, id);
      pending++;
      const observe = async () => {
        const { error } = await safeWrapAsync(async () =>
          settle(id, encode(await value)),
        );
        if (error) {
          const cause = error.cause;
          settle(
            id,
            null,
            cause instanceof Error ? cause.message : String(cause),
          );
        }
      };
      void observe();
      return { [pendingTag]: id };
    }
    if (Array.isArray(value)) return value.map(encode);
    if (
      value &&
      typeof value === "object" &&
      Object.getPrototypeOf(value) === Object.prototype
    )
      return escapeHydrationObject(
        Object.entries(value).map(([key, field]) => [key, encode(field)]),
      );
    return value;
  }
  function settle(id: number, value: unknown, error?: string) {
    if (closed) return;
    const packet = serializeData(
      JSON.stringify([
        id,
        value === undefined ? { [`__${namespace}Undefined`]: true } : value,
        error,
      ]),
    );
    controller.enqueue(
      encoder.encode(
        `<script${attribute}>${push}(JSON.parse(${packet}));document.currentScript.remove()</script>`,
      ),
    );
    pending--;
    if (!pending) {
      closed = true;
      controller.enqueue(
        encoder.encode(
          `<script${attribute}>${push}([-1,null,null]);document.currentScript.remove()</script>`,
        ),
      );
      controller.close();
    }
  }
  const initial = serializeData(encode(value));
  if (!pending) {
    closed = true;
    controller.close();
  }
  return { initial, stream };
}
