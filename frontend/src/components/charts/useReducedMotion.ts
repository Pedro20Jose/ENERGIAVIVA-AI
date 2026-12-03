/**
 * ENERGIAVIVA AI - Reduced-motion preference for the charts (Req 15.4).
 *
 * Client-only hook, imported only by the "use client" chart components. It
 * follows `prefers-reduced-motion: reduce` live through `useSyncExternalStore`,
 * so a change in the OS setting applies without reloading the page.
 */

import { useSyncExternalStore } from "react";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function getMediaQuery(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  return window.matchMedia(REDUCED_MOTION_QUERY);
}

function subscribe(onChange: () => void): () => void {
  const query = getMediaQuery();
  if (!query) return () => undefined;
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function getSnapshot(): boolean {
  return getMediaQuery()?.matches ?? false;
}

/** Server render and hydration keep animations off; the real preference applies right after. */
function getServerSnapshot(): boolean {
  return true;
}

/**
 * True while animations must stay off: the OS asks for reduced motion, or the
 * component is being server-rendered or hydrated.
 */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
