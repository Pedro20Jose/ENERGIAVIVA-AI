/**
 * ENERGIAVIVA AI - Extra effects barrel (V7, task 15.3, Req 15.3, 15.4).
 *
 * Own CSS-module effects, all Server Components (no hooks, no `window`).
 * Kept separate from `index.ts` so parallel work on that barrel is untouched.
 *
 * Usage: `import { EnergyPulse, ScanlineLoader } from "@/components/effects/extra";`
 */

export { default as EnergyPulse } from "./EnergyPulse";
export type { EnergyPulseProps } from "./EnergyPulse";

export { default as ScanlineLoader } from "./ScanlineLoader";
export type { ScanlineLoaderProps } from "./ScanlineLoader";

export { default as GridBackdrop } from "./GridBackdrop";
export type { GridBackdropProps } from "./GridBackdrop";

export { default as ShimmerSkeleton } from "./ShimmerSkeleton";
export type { ShimmerSkeletonProps } from "./ShimmerSkeleton";
