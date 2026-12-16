import type { NavigationRouter } from "./navigation-router.ts";
import type { Snapshot } from "./types.ts";
import { leaveTransition } from "./view-transition.ts";

/** Application base URLs, navigation handoff and document-transition settings shared by browser integrations. */
export interface ApplicationEnvironment {
  resolveURL?: (url: URL) => URL;
  isDocumentHandoff?: (from: URL, to: URL) => boolean;
  leaveDocument?: (destination: URL) => void;
  entryScript?: string;
}

// An absent configuration lets bundlers remove unused deployment callbacks.
export let applicationEnvironment: ApplicationEnvironment | undefined;

/** Configure deployment-specific navigation before rendering or mounting. */
export function configureApplication(
  environment: ApplicationEnvironment,
): void {
  applicationEnvironment = environment;
}

// A root-relative link only depends on the authority. Keep credentials,
// protocol and port, and let custom resolvers observe the full location.
export function linkBase(to: string) {
  return ({ url }: Snapshot) =>
    to[0] === "/" && !applicationEnvironment?.resolveURL
      ? url.split("/", 3).join("/")
      : url;
}

export function resolveApplicationURL(url: URL): URL {
  return navigationTarget(applicationEnvironment?.resolveURL?.(url) ?? url);
}

export function handoffDocument(
  event: MouseEvent,
  destination: URL,
  router?: NavigationRouter,
): void {
  if (
    !applicationEnvironment?.isDocumentHandoff?.(
      new URL(location.href),
      destination,
    )
  )
    return;
  event.preventDefault();
  leaveDocument(destination, router);
}

// With a router, the current route's viewTransition presents the departure.
export function leaveDocument(
  destination: URL,
  router?: NavigationRouter,
): void {
  navigationTarget(destination);
  const leave = () => {
    if (applicationEnvironment?.leaveDocument) {
      applicationEnvironment.leaveDocument(destination);
      return;
    }
    location.assign(destination.href);
  };
  if (router && leaveTransition?.(router, destination, leave)) return;
  leave();
}

export const unsafeProtocol = /^(?:javascript|vbscript|data):$/;

export function navigationTarget(url: URL): URL {
  if (unsafeProtocol.test(url.protocol))
    throw new TypeError("JavaScript navigation is not allowed");
  return url;
}
