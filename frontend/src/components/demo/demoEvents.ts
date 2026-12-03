/**
 * ENERGIAVIVA AI - Demo mode signals (Req 16.4-16.6, 23)
 *
 * Same-tab notifications between the Dashboard, the Layout and the guided
 * tour. localStorage only fires "storage" in OTHER tabs, so whoever changes the
 * demo mode, the demo dataset or the tour state calls `notifyDemoChange`:
 * - "mode": demo mode switched on or off (`SettingsStorage.setDemoMode`).
 * - "dataset": a new demo dataset was stored (the tour progress is cleared with it).
 * - "reset": `resetDemo()` removed the demo scope; the Layout remounts the page.
 * - "tour": the tour panel was opened or its progress changed.
 */

import { useSyncExternalStore } from "react";
import { DemoStorage, DemoTourStorage, SettingsStorage } from "@/lib/storage";

export const DEMO_CHANGE_EVENT = "energiaviva:demo-change";

export type DemoChangeKind = "mode" | "dataset" | "reset" | "tour";

export function notifyDemoChange(kind: DemoChangeKind): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<DemoChangeKind>(DEMO_CHANGE_EVENT, { detail: kind }));
}

function subscribe(callback: () => void): () => void {
  window.addEventListener(DEMO_CHANGE_EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(DEMO_CHANGE_EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}

const getDemoModeSnapshot = (): boolean => SettingsStorage.getDemoMode();
const getServerSnapshot = (): boolean => false;

/** Whether demo mode is on; false on the server and during hydration. */
export function useDemoMode(): boolean {
  return useSyncExternalStore(subscribe, getDemoModeSnapshot, getServerSnapshot);
}

/** Opens the guided tour panel (its progress is kept in the demo scope). */
export function openGuidedTour(): void {
  DemoTourStorage.setProgress({ ...DemoTourStorage.getProgress(), open: true });
  notifyDemoChange("tour");
}

/**
 * Resets the demo (Req 16.5): removes every demo key (dataset, analyses,
 * simulations, tour progress) and goes back to the real data. The real keys
 * and the other settings are never touched. Confirm with the user first.
 */
export function resetDemo(): void {
  DemoStorage.reset();
  SettingsStorage.setDemoMode(false);
  notifyDemoChange("reset");
}
