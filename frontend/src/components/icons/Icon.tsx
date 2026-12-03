/**
 * ENERGIAVIVA AI - Own SVG icon set (V7, task 10.1, Req 15.2).
 *
 * A single presentational `Icon` component that replaces the emoji glyphs used
 * across the app. Every path here is drawn in-house (no traced paths from
 * Lucide, Heroicons or any other library) in one coherent style:
 *   - 24x24 `viewBox`, so every glyph shares the same optical grid;
 *   - `fill="none"` with `stroke="currentColor"`, so an icon takes the colour
 *     of the surrounding text and can be themed with CSS alone;
 *   - round line caps and joins for a minimalist, technical look.
 *
 * The component uses no hooks and no browser APIs, so it needs no "use client"
 * directive and renders inside both Server and Client Components (the chart
 * library and `Layout` are Client Components and may import it freely).
 *
 * Accessibility (Req 15.5): decorative by default (`aria-hidden`). When a
 * `title` is provided the SVG becomes `role="img"` with a `<title>` child and
 * an `aria-label`, so screen readers announce it.
 *
 * Usage:
 *   import { Icon } from "@/components/icons";
 *   <Icon name="dashboard" />                        // 20px, decorative
 *   <Icon name="warning" size={24} title={t("...")}/> // labelled for a11y
 *   <span style={{ color: colors.emerald }}><Icon name="bolt" /></span>
 */

import type { ReactNode, SVGProps } from "react";

// ============================================================================
// Icon registry
// ============================================================================

/**
 * Inner SVG markup for each icon, keyed by name. Keeping the registry as the
 * single source of truth lets `IconName` be derived from it with `keyof`, so a
 * new icon automatically widens the accepted `name` union and a missing one is
 * a type error at the call site.
 */
const ICON_PATHS = {
  // --- Navigation ---------------------------------------------------------
  /** Dashboard: a 2x2 grid of panels. */
  dashboard: (
    <>
      <rect x="3.5" y="3.5" width="7.5" height="7.5" rx="1.5" />
      <rect x="13" y="3.5" width="7.5" height="7.5" rx="1.5" />
      <rect x="3.5" y="13" width="7.5" height="7.5" rx="1.5" />
      <rect x="13" y="13" width="7.5" height="7.5" rx="1.5" />
    </>
  ),
  /** Installations: an industrial plant with a sawtooth roof and a chimney. */
  installations: (
    <>
      <path d="M3 21V13.5l5 3V13.5l5 3V10h8v11Z" />
      <path d="M17 10V6h2v4" />
      <path d="M15.5 14.5h2M15.5 17.5h2" />
    </>
  ),
  /** Equipment: an electric motor with cooling fins, a shaft and feet. */
  equipment: (
    <>
      <rect x="3.5" y="8" width="12" height="9" rx="2" />
      <rect x="7" y="4.5" width="4.5" height="3.5" rx="0.6" />
      <path d="M6 10.5v4M9 10.5v4M12 10.5v4" />
      <path d="M15.5 12.5H20" />
      <path d="M18 11v3" />
      <path d="M6 17v2M13 17v2" />
    </>
  ),
  /** Readings: an analogue meter with a needle. */
  readings: (
    <>
      <path d="M4 16a8 8 0 0 1 16 0" />
      <path d="M12 16l3.5-5" />
      <circle cx="12" cy="16" r="1.1" />
      <path d="M5 19h14" />
      <path d="M6 14l1.4 1M18 14l-1.4 1" />
    </>
  ),
  /** Discovery: a radar sweep with a blip (the hybrid discovery engine). */
  discovery: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="4" />
      <path d="M12 12l5.5-3.5" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="15.6" cy="9.4" r="1" />
    </>
  ),
  /** Simulation: an Erlenmeyer flask with a fluid level. */
  simulation: (
    <>
      <path d="M8.5 3.5H15.5" />
      <path d="M10 3.5V9L5 18.3A1.6 1.6 0 0 0 6.4 21H17.6A1.6 1.6 0 0 0 19 18.3L14 9V3.5" />
      <path d="M7.5 14.5H16.5" />
    </>
  ),
  /** Optimizer: a target with crosshair ticks. */
  optimizer: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="12" cy="12" r="1" />
      <path d="M12 1.5v2.5M12 20v2.5M1.5 12h2.5M20 12h2.5" />
    </>
  ),
  /** Recommendations: a lightbulb. */
  recommendations: (
    <>
      <path d="M12 3A6 6 0 0 1 16 13.5 2.6 2.6 0 0 0 15 15.5H9A2.6 2.6 0 0 0 8 13.5 6 6 0 0 1 12 3Z" />
      <path d="M9.5 18.5h5" />
      <path d="M10.5 21h3" />
      <path d="M12 15.5V11M10.3 11h3.4" />
    </>
  ),
  /** Reports: a document with a folded corner and text lines. */
  reports: (
    <>
      <path d="M7 3H14L19 8V19A2 2 0 0 1 17 21H7A2 2 0 0 1 5 19V5A2 2 0 0 1 7 3Z" />
      <path d="M14 3V8H19" />
      <path d="M9 12.5H15M9 15.5H15M9 18.5H13" />
    </>
  ),
  /** Settings: a cog with eight teeth around a hub. */
  settings: (
    <>
      <circle cx="12" cy="12" r="6" />
      <circle cx="12" cy="12" r="2.8" />
      <path d="M18 12h2M6 12H4M12 6V4M12 18v2M16.2 7.8l1.4-1.4M7.8 7.8 6.4 6.4M7.8 16.2l-1.4 1.4M16.2 16.2l1.4 1.4" />
    </>
  ),
  /** Demo: a play triangle inside a circle. */
  demo: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M10 8.5l6 3.5-6 3.5Z" />
    </>
  ),

  // --- Actions and state --------------------------------------------------
  /** Add: a plus sign. */
  add: <path d="M12 5v14M5 12h14" />,
  /** Edit: a pencil. */
  edit: (
    <>
      <path d="M4 20l0.9-3.6L16 6.2l2.6 2.6L7.6 19.1 4 20Z" />
      <path d="M14 8.2l2.6 2.6" />
    </>
  ),
  /** Delete: a trash can. */
  delete: (
    <>
      <path d="M4 7h16" />
      <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
      <path d="M6.5 7l1 12.2A2 2 0 0 0 9.5 21h5a2 2 0 0 0 2-1.8L17.5 7" />
      <path d="M10 11v6M14 11v6" />
    </>
  ),
  /** Save: a floppy disk. */
  save: (
    <>
      <path d="M6 4H16L20 8V18A2 2 0 0 1 18 20H6A2 2 0 0 1 4 18V6A2 2 0 0 1 6 4Z" />
      <path d="M8.5 4V8H15" />
      <path d="M8 20V14.5A1 1 0 0 1 9 13.5H15A1 1 0 0 1 16 14.5V20" />
    </>
  ),
  /** Close: an X. */
  close: <path d="M6 6l12 12M18 6L6 18" />,
  /** Menu: three stacked lines. */
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  /** Chevron pointing left. */
  "chevron-left": <path d="M15 6l-6 6 6 6" />,
  /** Chevron pointing right. */
  "chevron-right": <path d="M9 6l6 6-6 6" />,
  /** Chevron pointing down. */
  "chevron-down": <path d="M6 9l6 6 6-6" />,
  /** Check: a tick mark. */
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  /** Warning: a triangle with an exclamation mark. */
  warning: (
    <>
      <path d="M10.9 4.6a1.3 1.3 0 0 1 2.2 0l7.7 13.8a1.3 1.3 0 0 1-1.1 1.9H4.3a1.3 1.3 0 0 1-1.1-1.9Z" />
      <path d="M12 9.5v4.2" />
      <path d="M12 17.2h.01" />
    </>
  ),
  /** Info: a circle with an "i". */
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <path d="M12 8h.01" />
    </>
  ),
  /** Error: a circle with an X. */
  error: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9 9l6 6M15 9l-6 6" />
    </>
  ),
  /** Refresh: two curved arrows forming a cycle. */
  refresh: (
    <>
      <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
      <path d="M3 21v-5h5" />
    </>
  ),
  /** Download: an arrow pointing down into a tray. */
  download: (
    <>
      <path d="M12 3v10" />
      <path d="M8 9.5l4 4 4-4" />
      <path d="M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
    </>
  ),
  /** Print: a printer with paper feed and output. */
  print: (
    <>
      <path d="M7 9V5h10v4" />
      <path d="M6 17H5a1 1 0 0 1-1-1v-5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v5a1 1 0 0 1-1 1h-1" />
      <path d="M7 14h10v6H7Z" />
      <path d="M16.5 12h.01" />
    </>
  ),
  /** Upload: an arrow pointing up out of a tray. */
  upload: (
    <>
      <path d="M12 13V3" />
      <path d="M8 7l4-4 4 4" />
      <path d="M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
    </>
  ),
  /** Language: a globe with a meridian and the equator. */
  language: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3c2.5 2.6 2.5 15.4 0 18M12 3c-2.5 2.6-2.5 15.4 0 18" />
    </>
  ),
  /** Filter: a funnel. */
  filter: <path d="M4 6h16l-6 7v5l-4 2v-7Z" />,
  /** Search: a magnifying glass. */
  search: (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="M20 20l-4.3-4.3" />
    </>
  ),
  /** External link: a box with an arrow leaving its corner. */
  external: (
    <>
      <path d="M18 13v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h6" />
      <path d="M15 4h5v5" />
      <path d="M20 4l-9 9" />
    </>
  ),
  /** Plug: a power plug with prongs and a cord (backend connection). */
  plug: (
    <>
      <path d="M9 2v3.5M15 2v3.5" />
      <path d="M7 6h10v3a5 5 0 0 1-10 0Z" />
      <path d="M12 14v6" />
    </>
  ),
  /** Bolt: a lightning bolt. */
  bolt: <path d="M13 2L5 14h6l-1 8 9-12h-6l2-8Z" />,
  /** Leaf: a leaf with a midrib (emissions / eco). */
  leaf: (
    <>
      <path d="M5 19C5 10 11 4 20 4 20 13 14 19 5 19Z" />
      <path d="M6 18C10 14 14 9.5 18.5 7" />
    </>
  ),
  /** Coin: a coin bearing a currency mark (cost). */
  coin: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 6.8v10.4" />
      <path d="M15 9.5h-4.2a2.3 2.3 0 0 0 0 4.6h2.4a2.3 2.3 0 0 1 0 4.6H9" />
    </>
  ),
  /** Clock: a clock face with hands. */
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3.5 2" />
    </>
  ),
  /** Calendar: a calendar with binding rings and day marks. */
  calendar: (
    <>
      <rect x="4" y="5" width="16" height="16" rx="2" />
      <path d="M8 2.5V6M16 2.5V6" />
      <path d="M4 9.5h16" />
      <path d="M8 13h.01M12 13h.01M16 13h.01M8 16.5h.01M12 16.5h.01" />
    </>
  ),
  /** Sparkles: a large four-point spark with a small companion. */
  sparkles: (
    <>
      <path d="M12 3C12.6 7.8 14.2 9.4 19 10 14.2 10.6 12.6 12.2 12 17 11.4 12.2 9.8 10.6 5 10 9.8 9.4 11.4 7.8 12 3Z" />
      <path d="M18.5 14C18.7 15.3 19.2 15.8 20.5 16 19.2 16.2 18.7 16.7 18.5 18 18.3 16.7 17.8 16.2 16.5 16 17.8 15.8 18.3 15.3 18.5 14Z" />
    </>
  ),
} satisfies Record<string, ReactNode>;

// ============================================================================
// Public API
// ============================================================================

/** Every icon name the set exposes. Derived from the registry keys. */
export type IconName = keyof typeof ICON_PATHS;

/** Sorted list of the available icon names, handy for pickers and tests. */
export const ICON_NAMES = Object.keys(ICON_PATHS) as IconName[];

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "title"> {
  /** Which glyph to draw. */
  name: IconName;
  /** Square edge length in px, applied to both width and height. Default 20. */
  size?: number;
  /** Stroke width in viewBox units. Default 1.75. */
  strokeWidth?: number;
  /**
   * Accessible label. When present the icon is exposed to assistive tech as
   * `role="img"` with a matching `<title>`; when absent the icon is decorative
   * and hidden with `aria-hidden`.
   */
  title?: string;
}

/**
 * Renders one icon from the set. Colour comes from the current text colour
 * (`currentColor`), so wrap it in an element with the desired `color` to tint.
 */
export function Icon({
  name,
  size = 20,
  strokeWidth = 1.75,
  title,
  className,
  ...rest
}: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      {...rest}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      {title ? <title>{title}</title> : null}
      {ICON_PATHS[name]}
    </svg>
  );
}

export default Icon;
