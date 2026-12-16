/**
 * React components and typed data hooks. Import from @kasperrt/smolter/react.
 * @module
 */

import type { NavigationRouter, Snapshot } from "@smolter/core";

import {
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useEffect,
  useSyncExternalStore,
} from "./runtime.ts";

const RouterContext = createContext<NavigationRouter | undefined>(undefined);

/** Router instance and children rendered within its context. */
export interface RouterProviderProps {
  router: NavigationRouter;
  children?: ReactNode;
}

/** Provide a router to descendant hooks and connect its browser lifecycle. */
export function RouterProvider({
  router,
  children,
}: RouterProviderProps): ReactNode {
  useEffect(router.start, [router]);
  return createElement(RouterContext.Provider, { value: router }, children);
}
/** Hooks require a RouterProvider. */
export function useRouter<T extends NavigationRouter = NavigationRouter>(): T {
  return useContext(RouterContext) as T;
}

export function useSnapshot(): Snapshot;

export function useSnapshot<T>(select: (snapshot: Snapshot) => T): T;

export function useSnapshot<T>(select?: (snapshot: Snapshot) => T) {
  const router = useRouter();
  const getSnapshot = select
    ? () => select(router.getSnapshot())
    : router.getSnapshot;
  return useSyncExternalStore<Snapshot | T>(
    router.subscribe,
    getSnapshot,
    getSnapshot,
  );
}
