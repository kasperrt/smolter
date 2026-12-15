type Memo = <T>(create: () => T, dependencies: readonly unknown[]) => T;

interface LinkRef {
  ref?: unknown;
}

export function useViewport(
  useMemo: Memo,
  load: () => void,
  router: unknown,
  href: string,
  data: boolean,
  mode: string,
  props: object,
) {
  const { ref } = props as LinkRef;
  return useMemo(
    () => (mode === "viewport" ? viewportPrefetch(load, ref) : undefined),
    [router, href, data, ref, mode],
  );
}

/** Opt into one viewport observation per mounted link, released on entry or unmount.
 * @smolter/prefetch:viewport
 */
export function viewportPrefetch(
  load: () => void,
  forwarded?: unknown,
): (element: HTMLAnchorElement | null) => void {
  let cleanup: (() => void) | undefined;
  return (element: HTMLAnchorElement | null) => {
    cleanup?.();
    cleanup = undefined;
    if (!element) return;
    const set = (node: HTMLAnchorElement | null) => {
      if (typeof forwarded === "function") return forwarded(node);
      if (forwarded && typeof forwarded === "object" && "current" in forwarded)
        forwarded.current = node;
    };
    const release = set(element);
    let active = true;
    const observer =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver((entries) => {
            if (!active || !entries.some((entry) => entry.isIntersecting))
              return;
            active = false;
            observer?.disconnect();
            load();
          })
        : undefined;
    observer?.observe(element);
    cleanup = () => {
      active = false;
      observer?.disconnect();
      if (typeof release === "function") return void release();
      set(null);
    };
  };
}
