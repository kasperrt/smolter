// Copy ordinary JSON synchronously. Only deferred fields need promises, and
// siblings start resolving together before we wait for any of them.
export async function resolveTree(
  value: unknown,
  deferred: (value: Promise<unknown>) => Promise<unknown>,
  literal?: (key: string) => string | undefined,
): Promise<unknown> {
  const pending: Promise<void>[] = [];
  async function settle(target: Record<string, unknown>, key: string) {
    target[key] = await deferred(Promise.resolve(target[key]));
  }
  function copy(input: object): unknown {
    const array = Array.isArray(input);
    if (!array && Object.getPrototypeOf(input) !== Object.prototype)
      return input;
    // Spread creates own data properties even for "__proto__".
    const result = (array ? [...input] : { ...input }) as Record<
      string,
      unknown
    >;
    const keys = Object.keys(result);
    if (!array && literal && keys.length === 1) {
      const tag = literal(keys[0]);
      if (tag) return { [tag]: copy([keys[0], result[keys[0]]]) };
    }
    for (const key of keys) {
      const field = result[key];
      if (!field || (typeof field !== "object" && typeof field !== "function"))
        continue;
      // Promise resolution reads a thenable getter exactly once.
      if ("then" in field) {
        pending.push(settle(result, key));
        continue;
      }
      if (typeof field === "object") result[key] = copy(field);
    }
    return result;
  }
  if (!value || typeof value !== "object") return value;
  // A throwing getter must not strand rejections from earlier siblings.
  const root = (async () => copy(value))();
  if (!pending.length) return root;
  const [result] = await Promise.all([root, ...pending]);
  return result;
}
