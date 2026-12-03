/**
 * ENERGIAVIVA AI - Animated list (V7, task 10.2, Req 15.3).
 *
 * Reveals its children one after another with a short upward fade. Each item
 * gets an incremental `animation-delay` through the `--ev-index` custom
 * property; only `transform` and `opacity` animate and the animation runs once
 * on mount from CSS, so there is no per-frame React re-render.
 *
 * Server Component. Under `prefers-reduced-motion: reduce` (and during
 * SSR/hydration) `globals.css` drops the animation and all items show at once.
 * List semantics are preserved: pass `as="ul"` (or `"ol"`) to render
 * `<ul>`/`<li>`; the default renders `<div>` wrappers.
 */

import { Children, isValidElement, type CSSProperties, type ElementType, type ReactNode } from "react";

export interface AnimatedListProps {
  children: ReactNode;
  className?: string;
  /** Delay added per item, in ms. Default 60. */
  staggerMs?: number;
  /** Container tag. "ul"/"ol" render list items; "div" renders div wrappers. Default "div". */
  as?: "div" | "ul" | "ol";
  /** Extra classes for each item wrapper. */
  itemClassName?: string;
}

export default function AnimatedList({
  children,
  className = "",
  staggerMs = 60,
  as = "div",
  itemClassName = "",
}: AnimatedListProps) {
  const Container: ElementType = as;
  const Item: ElementType = as === "div" ? "div" : "li";
  const items = Children.toArray(children);

  return (
    <Container className={`ev-animated-list ${className}`.trim()} style={{ ["--ev-stagger"]: `${staggerMs}ms` } as CSSProperties}>
      {items.map((child, index) => (
        <Item
          key={isValidElement(child) && child.key != null ? child.key : index}
          className={`ev-animated-list__item min-w-0 ${itemClassName}`.trim()}
          // `backwards` + `will-change: auto` override the global `both` fill and
          // permanent `will-change: transform`: once the entry ends, no transform
          // or compositor layer is left behind, so the item does not become the
          // containing block / stacking context of its descendants.
          style={{ ["--ev-index"]: index, animationFillMode: "backwards", willChange: "auto" } as CSSProperties}
        >
          {child}
        </Item>
      ))}
    </Container>
  );
}
