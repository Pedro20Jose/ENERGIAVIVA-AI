/**
 * ENERGIAVIVA AI - prefers-reduced-motion preference (V7, task 10.2, Req 15.4).
 *
 * Client-only hook used by the effects that decide in JavaScript whether to
 * animate (currently `CountUp`). CSS-driven effects honour the preference
 * through the `@media (prefers-reduced-motion: reduce)` block in `globals.css`
 * and do not need this hook.
 *
 * It follows the media query live through `useSyncExternalStore`, so toggling
 * the OS setting applies without a reload. During server rendering and the
 * first client render it reports `true` (motion off); this keeps SSR and
 * hydration identical and makes the reduced-motion path the default until the
 * real preference is known on the client.
 */

import { useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

function getQuery(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  return window.matchMedia(QUERY);
}

function subscribe(onChange: () => void): () => void {
  const mq = getQuery();
  if (!mq) return () => undefined;
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

function getSnapshot(): boolean {
  return getQuery()?.matches ?? false;
}

/** Server render and the first client render keep motion off. */
function getServerSnapshot(): boolean {
  return true;
}

/**
 * True while non-essential motion must stay off: the OS asks for reduced
 * motion, or the component is being server-rendered / hydrated.
 */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
