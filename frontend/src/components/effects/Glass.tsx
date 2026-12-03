/**
 * ENERGIAVIVA AI - Glass (V7, task 10.2, Req 15.3).
 *
 * A glassmorphism panel: translucent near-black fill, backdrop blur and a
 * hairline border. Purely presentational Server Component with no animation, so
 * it is unaffected by reduced motion. Content is passed as children and keeps
 * its normal semantics.
 */

import type { CSSProperties, ElementType, ReactNode } from "react";

export interface GlassProps {
  children: ReactNode;
  /** Element tag to render. Default "div". */
  as?: ElementType;
  className?: string;
  style?: CSSProperties;
  /** Backdrop blur radius in px. Default 12. */
  blur?: number;
  /** Fill opacity over near-black, in [0, 1]. Default 0.6. */
  opacity?: number;
}

export default function Glass({
  children,
  as,
  className = "",
  style,
  blur = 12,
  opacity = 0.6,
}: GlassProps) {
  const Tag: ElementType = as ?? "div";
  return (
    <Tag
      className={`ev-glass ${className}`.trim()}
      style={{ ["--ev-glass-blur"]: `${blur}px`, ["--ev-glass-opacity"]: opacity, ...style } as CSSProperties}
    >
      {children}
    </Tag>
  );
}
