/**
 * ENERGIAVIVA AI - Own visual effects (V7, task 10.2, Req 15.3, 15.4).
 *
 * In-house CSS/TSX effects (not copied from React Bits). Each component pairs
 * with the `.ev-*` classes and keyframes in `app/globals.css`, which also hosts
 * the `prefers-reduced-motion: reduce` fallbacks. Animations use only
 * `transform`, `opacity` and `filter`, so they stay off the layout path.
 *
 * Client Components (browser APIs / state): `SpotlightCard`, `CountUp`.
 * Server Components (CSS-only): `Aurora`, `ElectricBorder`, `AnimatedList`,
 * `BlurText`, `Glass`.
 *
 * Usage: `import { Aurora, SpotlightCard, CountUp } from "@/components/effects";`
 */

export { default as Aurora } from "./Aurora";
export type { AuroraProps } from "./Aurora";

export { default as SpotlightCard } from "./SpotlightCard";
export type { SpotlightCardProps } from "./SpotlightCard";

export { default as ElectricBorder } from "./ElectricBorder";
export type { ElectricBorderProps } from "./ElectricBorder";

export { default as AnimatedList } from "./AnimatedList";
export type { AnimatedListProps } from "./AnimatedList";

export { default as CountUp } from "./CountUp";
export type { CountUpProps } from "./CountUp";

export { default as BlurText } from "./BlurText";
export type { BlurTextProps } from "./BlurText";

export { default as Glass } from "./Glass";
export type { GlassProps } from "./Glass";

export { usePrefersReducedMotion } from "./useReducedMotion";
