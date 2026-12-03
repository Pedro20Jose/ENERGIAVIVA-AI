/**
 * ENERGIAVIVA AI - LoadingState (V8, task 1.2, Req 3.1, 5.2).
 *
 * Loading block of the design system: the announced `ScanlineLoader` label
 * plus a decorative `ShimmerSkeleton`. With `height` it reserves the same
 * space as the final content. Under reduced motion both effects are static
 * (see `effects/extra.module.css`).
 */

import ScanlineLoader from "@/components/effects/ScanlineLoader";
import ShimmerSkeleton from "@/components/effects/ShimmerSkeleton";

export interface LoadingStateProps {
  /** Visible and announced text, already translated. */
  label: string;
  /** Secondary line. */
  hint?: string;
  /** Skeleton imitating the content. Default "card"; "none" hides it. */
  variant?: "card" | "table" | "lines" | "none";
  /** Fixed height in px; default: natural height. */
  height?: number;
  className?: string;
}

export default function LoadingState({ label, hint, variant = "card", height, className = "" }: LoadingStateProps) {
  return (
    <div className={`flex w-full min-w-0 flex-col gap-3 overflow-hidden ${className}`.trim()} style={{ height }}>
      <ScanlineLoader label={label} hint={hint} />
      {variant !== "none" && <ShimmerSkeleton variant={variant} />}
    </div>
  );
}
