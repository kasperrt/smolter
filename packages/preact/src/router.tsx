import { documentHydration } from "@smolter/core/capabilities";
import { namespace } from "@smolter/core/namespace";
import { rootView } from "@smolter/core/presentation";
import { createStore } from "@smolter/core/store";
import { Fragment } from "preact";
import type { ReactNode } from "preact/compat";
import { useLayoutEffect, useRef } from "preact/hooks";
import { RouterProvider, useSnapshot } from "./context.ts";
import {
  Application,
  type ApplicationContext,
  OutletContext,
} from "./root-context.ts";
import { Routes } from "./routes.ts";
import {
  createElement,
  useContext,
  useMemo,
  useSyncExternalStore,
} from "./runtime.ts";

/** Optional children and context shared with descendants through useOutletContext. */
export interface OutletProps {
  context?: unknown;
  children?: ReactNode;
}

/** Render supplied children or the active route, and provide outlet context to descendants. */
export function Outlet({
  context,
  children,
}: OutletProps): import("preact").JSX.Element {
  const current = useContext(OutletContext);
  const application = useContext(Application);
  const content =
    children ??
    createElement(Routes, {
      fallback: createElement("p", { role: "status" }, "Loading…"),
    });
  return createElement(
    OutletContext,
    { value: context ?? current },
    documentHydration && application && application.streaming !== false
      ? createElement(StreamOutlet, { children: content })
      : content,
  );
}

interface StreamOutletProps {
  children: ReactNode;
}
interface OutletMarkers {
  owner: unknown;
  markers: Comment[];
}

// Hydration claims only this outlet’s stream targets, retaining the comment
// structure Preact needs. Root boundaries remain outside its inert anchors.
function StreamOutlet({ children }: StreamOutletProps) {
  const { path, loaded, error } = useSnapshot();
  const application = useContext(Application)!;
  const start = useRef<HTMLTemplateElement>(null);
  const end = useRef<HTMLTemplateElement>(null);
  const initial = useRef<OutletMarkers | undefined>(undefined);
  useLayoutEffect(() => {
    if (!loaded && !error) return;
    const route = application.routes.find((route) => route.path === path);
    const owner = error
      ? route?.ErrorBoundary
      : (route?.resolveComponent?.() ?? route?.default);
    if (initial.current?.owner === owner) return;
    const markers: Comment[] = initial.current?.markers ?? [];
    const walker = document.createTreeWalker(start.current!.parentNode!, 129);
    walker.currentNode = start.current!;
    let node: Node | null;
    while ((node = walker.nextNode()) && node !== end.current) {
      if (node.nodeType === 8 && /^\/?\$s:/.test((node as Comment).data))
        markers.push(node as Comment);
    }
    const previous = initial.current;
    initial.current = { owner, markers };
    if (previous) {
      for (const marker of markers) marker.remove();
      markers.length = 0;
      return;
    }
    for (const marker of markers) marker.data += `:${namespace}`;
  });
  return createElement(
    Fragment,
    null,
    createElement("template", { ref: start }),
    children,
    createElement("template", { ref: end }),
  );
}

/** Root data, document components and request-scoped router for an application. */
export interface ApplicationProps extends ApplicationContext {
  document?: boolean;
  rootStore?: ReturnType<typeof createStore>;
}

/** Render a Preact root document and active route with shared root data and application context. */
export function RouterApplication({
  root: initialRoot,
  document: documentMode,
  ...props
}: ApplicationProps): import("preact").JSX.Element {
  const rootStore = useMemo(
    () => props.rootStore ?? createStore(initialRoot),
    [props.rootStore, initialRoot],
  );
  const root = useSyncExternalStore(rootStore.subscribe, rootStore.getSnapshot);
  // Only a streamed document needs ancestor updates for Preact's Suspense cleanup.
  const getRoot = () =>
    props.rootModule?.[
      rootView(props.router.getSnapshot(), props.routes, props.rootError)
    ] ?? Outlet;
  const selected = useSyncExternalStore(props.router.subscribe, () =>
    documentHydration && documentMode ? props.router.getSnapshot() : getRoot(),
  );
  const Root = typeof selected === "function" ? selected : getRoot();
  const Layout = props.rootModule?.Layout;
  const children = createElement(Root, null);
  return createElement(
    RouterProvider,
    { router: props.router },
    createElement(
      Application,
      { value: { ...props, root } },
      documentMode && Layout ? createElement(Layout, { children }) : children,
    ),
  );
}

export { prepareRoutes } from "@smolter/core/prepare-routes";
