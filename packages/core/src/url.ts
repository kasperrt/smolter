/** Resolve an internal URL; external links remain the browser's responsibility. */
export function internalURL(base: string, href = base): URL | undefined {
  if (!URL.canParse(href, base)) return;
  const url = new URL(href, base);
  if (sameOrigin(url, new URL(base))) return url;
}

export function sameOrigin(left: URL, right: URL) {
  return left.origin === right.origin && left.protocol === right.protocol;
}

/** Match a location against an anchor's origin and path, optionally including descendants. */
export function matchesLocation(
  location: URL | undefined,
  destination: URL,
  end?: boolean,
): boolean {
  const path = destination.pathname;
  return (
    !!location &&
    sameOrigin(location, destination) &&
    (location.pathname === path ||
      (!end && path !== "/" && location.pathname.startsWith(`${path}/`)))
  );
}

/** Browser and framework event fields used by navigation interception. */
type NavigationClickEvent = Pick<
  MouseEvent,
  "defaultPrevented" | "button" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
>;

/** Whether an anchor click should use router navigation. */
export function navigationClick(
  event: NavigationClickEvent,
  anchor: HTMLAnchorElement,
): boolean {
  return !(
    event.defaultPrevented ||
    event.button ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey ||
    anchor.hasAttribute("download") ||
    (anchor.target && anchor.target !== "_self")
  );
}
