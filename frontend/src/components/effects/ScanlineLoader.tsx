/**
 * ENERGIAVIVA AI - ScanlineLoader (V7, task 15.3, Req 15.3, 15.4).
 *
 * Loading indicator for long analyses (EHDE, optimizer): a small screen with a
 * scan beam sweeping down (animated `transform`) next to a visible label. The
 * wrapper is `role="status"` with `aria-live="polite"`, so screen readers
 * announce the label; the visual part is `aria-hidden`. Server Component; the
 * reduced-motion fallback (static beam and dots) lives in `extra.module.css`.
 *
 * Usage: {loading && <ScanlineLoader label="Analizando huella energética" hint="Puede tardar unos segundos" />}
 */

import type { CSSProperties } from "react";
import styles from "./extra.module.css";

export interface ScanlineLoaderProps {
  /** Visible and announced text. Default "Analizando…". */
  label?: string;
  /** Optional secondary line (e.g. expected duration). */
  hint?: string;
  /** Extra classes for the wrapper. */
  className?: string;
  /** Inline styles merged onto the wrapper. */
  style?: CSSProperties;
}

export default function ScanlineLoader({
  label = "Analizando…",
  hint,
  className = "",
  style,
}: ScanlineLoaderProps) {
  return (
    <div role="status" aria-live="polite" className={`${styles.evLoader} ${className}`.trim()} style={style}>
      <span aria-hidden="true" className={styles.evLoaderVisual}>
        <span className={styles.evLoaderBeam} />
      </span>
      <span className={styles.evLoaderText}>
        <span className={styles.evLoaderLabel}>
          {label}
          <span aria-hidden="true" className={styles.evLoaderDots}>
            <span className={styles.evLoaderDot} />
            <span className={styles.evLoaderDot} />
            <span className={styles.evLoaderDot} />
          </span>
        </span>
        {hint ? <span className={styles.evLoaderHint}>{hint}</span> : null}
      </span>
    </div>
  );
}
