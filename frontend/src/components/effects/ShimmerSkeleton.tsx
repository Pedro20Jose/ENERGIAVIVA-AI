/**
 * ENERGIAVIVA AI - ShimmerSkeleton (V7, task 15.3, Req 15.3, 15.4).
 *
 * Placeholder blocks for cards and tables while data loads, with a light sweep
 * (animated `transform`). Decorative (`aria-hidden`): pair it with a visible or
 * `role="status"` loading message such as `ScanlineLoader`. Server Component;
 * under reduced motion the sweep is removed (see `extra.module.css`).
 *
 * Usage:
 *   <ShimmerSkeleton variant="card" />
 *   <ShimmerSkeleton variant="table" rows={6} columns={4} />
 *   <ShimmerSkeleton variant="lines" rows={3} />
 */

import type { CSSProperties } from "react";
import styles from "./extra.module.css";

export interface ShimmerSkeletonProps {
  /** Layout to imitate. Default "card". */
  variant?: "card" | "table" | "lines";
  /** Body rows (table) or text lines (card/lines). Default 3 (card/lines), 5 (table). */
  rows?: number;
  /** Table columns. Default 4. Ignored for other variants. */
  columns?: number;
  /** Extra classes for the wrapper. */
  className?: string;
  /** Inline styles merged onto the wrapper. */
  style?: CSSProperties;
}

/** Deterministic line widths so SSR and hydration match. */
const LINE_WIDTHS = ["92%", "78%", "85%", "64%", "88%", "70%"];

function clampCount(value: number | undefined, fallback: number, max: number): number {
  const n = Math.floor(value ?? fallback);
  return Number.isFinite(n) ? Math.min(max, Math.max(1, n)) : fallback;
}

export default function ShimmerSkeleton({
  variant = "card",
  rows,
  columns,
  className = "",
  style,
}: ShimmerSkeletonProps) {
  const wrapper = `${styles.evSkeleton} ${variant === "lines" ? "" : styles.evSkeletonCard} ${className}`
    .replace(/\s+/g, " ")
    .trim();

  if (variant === "table") {
    const bodyRows = clampCount(rows, 5, 50);
    const cols = clampCount(columns, 4, 12);
    const gridStyle: CSSProperties = { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` };
    return (
      <div aria-hidden="true" className={wrapper} style={style}>
        <div className={styles.evSkeletonRow} style={gridStyle}>
          {Array.from({ length: cols }, (_, c) => (
            <span key={c} className={`${styles.evBone} ${styles.evBoneHeader}`} />
          ))}
        </div>
        {Array.from({ length: bodyRows }, (_, r) => (
          <div key={r} className={styles.evSkeletonRow} style={gridStyle}>
            {Array.from({ length: cols }, (_, c) => (
              <span
                key={c}
                className={styles.evBone}
                style={{ width: LINE_WIDTHS[(r + c) % LINE_WIDTHS.length] }}
              />
            ))}
          </div>
        ))}
      </div>
    );
  }

  const lines = clampCount(rows, 3, 30);
  return (
    <div aria-hidden="true" className={wrapper} style={style}>
      {variant === "card" ? (
        <>
          <span className={`${styles.evBone} ${styles.evBoneTitle}`} />
          <span className={`${styles.evBone} ${styles.evBoneValue}`} />
        </>
      ) : null}
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className={styles.evBone} style={{ width: LINE_WIDTHS[i % LINE_WIDTHS.length] }} />
      ))}
    </div>
  );
}
