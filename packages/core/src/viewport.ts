type Memo = <T>(create: () => T, dependencies: readonly unknown[]) => T;

type Ref =
  | ((node: HTMLAnchorElement | null) => unknown)
  | {
      current: HTMLAnchorElement | null;
    };

interface LinkRef {
  ref?: Ref | null;
}

export function useViewport<Props extends object>(
  useMemo: Memo,
  load: () => void,
  mode: string,
  { ref }: Props & LinkRef,
  ...dependencies: unknown[]
) {
  return useMemo(
    () => mode === "viewport" && viewportPrefetch(load, ref),
    [ref, mode, ...dependencies],
  );
}

/** Opt into one viewport observation per mounted link, released on entry or unmount.
 * @smolter/prefetch:viewport
 */
export function viewportPrefetch(
  load: () => void,
  forwarded?: Ref | null,
): (element: HTMLAnchorElement | null) => void {
  const set =
    typeof forwarded === "function"
      ? forwarded
      : (node: HTMLAnchorElement | null) => {
          if (forwarded) forwarded.current = node;
        };
  let cleanup: (() => void) | undefined;
  return (element: HTMLAnchorElement | null) => {
    cleanup?.();
    cleanup = undefined;
    if (!element) return;
    const release = set(element);
    let observer: IntersectionObserver | undefined =
      globalThis.IntersectionObserver &&
      new IntersectionObserver((entries) => {
        if (!observer || !entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        observer = undefined;
        load();
      });
    observer?.observe(element);
    cleanup = () => {
      observer?.disconnect();
      observer = undefined;
      typeof release === "function" ? release() : set(null);
    };
  };
}
