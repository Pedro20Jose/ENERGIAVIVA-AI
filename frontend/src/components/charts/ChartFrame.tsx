"use client";

/**
 * ENERGIAVIVA AI - Building blocks shared by the chart components (task 2.5).
 *
 * - `ChartFrame`: card with title, provenance badges, legend and the empty
 *   state shown instead of the plot when there is no data (Req 14.3).
 * - `ChartCanvas`: the role="img" area with its aria-label around one
 *   Recharts `ResponsiveContainer`.
 * - `ChartTooltip`: tooltip content for `<Tooltip content={<ChartTooltip />} />`.
 *   It shows the `tooltip` text that each chart precomputes on its data rows,
 *   values already formatted with their units.
 *
 * Recharts 2.15 detects its children by component type and does not look
 * inside React 19 fragments, so the charts pass Recharts elements directly or
 * in arrays, never wrapped in fragments or custom components.
 */

import type { ReactElement, ReactNode } from "react";
import { ResponsiveContainer } from "recharts";
import { chartColors } from "./theme";

// ============================================================================
// Types
// ============================================================================

/** Swatch drawn next to a legend label. */
export type LegendShape = "line" | "box" | "dot" | "band";

/** One entry of the chart legend. */
export interface LegendItem {
  /** Visible text, already translated. */
  label: string;
  /** Swatch colour. */
  color: string;
  /** Swatch shape: line for series, box for bars, dot for markers, band for ranges. */
  shape: LegendShape;
  /** SVG stroke-dasharray of dashed (simulated or projected) styles. */
  dash?: string;
  /** Fill opacity of box and band swatches, 0-1. */
  fillOpacity?: number;
}

/** One line of a tooltip. */
export interface TooltipLine {
  /** Name of the value, already translated. */
  label: string;
  /** Value already formatted with its unit or currency. */
  value: string;
  /** Swatch colour of the series. */
  color?: string;
  /** SVG stroke-dasharray of the series swatch. */
  dash?: string;
}

/** Tooltip text precomputed for one data row. */
export interface TooltipInfo {
  /** Heading, e.g. the formatted date of the reading. */
  title: string;
  /** Values of the row. */
  lines: TooltipLine[];
  /** Extra notes, e.g. the provenance label or a finding description. */
  notes?: string[];
}

// ============================================================================
// Frame
// ============================================================================

interface ChartFrameProps {
  title?: string;
  subtitle?: string;
  /** Labels shown as dashed badges, e.g. the SIMULADO / PROYECTADO label. */
  badges?: readonly string[];
  /** True when there is nothing to plot: the empty state replaces the plot. */
  isEmpty: boolean;
  /** Message of the empty state. */
  emptyLabel: string;
  /** Height of the plot area, px; the empty state keeps it so the layout does not jump. */
  height: number;
  legend?: readonly LegendItem[];
  /** Content shown under the legend. */
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** Card around one chart: header, plot or empty state, legend and footer. */
export function ChartFrame({
  title,
  subtitle,
  badges = [],
  isEmpty,
  emptyLabel,
  height,
  legend = [],
  footer,
  className = "",
  children,
}: ChartFrameProps) {
  const uniqueBadges = Array.from(new Set(badges.filter((badge) => badge.length > 0)));
  const hasHeader = Boolean(title || subtitle) || uniqueBadges.length > 0;

  return (
    <div
      className={`relative w-full min-w-0 max-w-full rounded-xl p-4 sm:p-5 ${className}`}
      style={{ background: chartColors.surface, border: `1px solid ${chartColors.frameBorder}` }}
    >
      {hasHeader && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {title && (
              <h3 className="text-sm font-semibold break-words" style={{ color: chartColors.text }}>
                {title}
              </h3>
            )}
            {subtitle && (
              <p className="mt-0.5 text-xs" style={{ color: chartColors.textSecondary }}>
                {subtitle}
              </p>
            )}
          </div>
          {uniqueBadges.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {uniqueBadges.map((badge) => (
                <span
                  key={badge}
                  className="rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide"
                  style={{
                    color: chartColors.projectedBadge,
                    border: `1px dashed ${chartColors.projectedBadge}`,
                    background: "rgba(125, 211, 252, 0.08)",
                  }}
                >
                  {badge}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {isEmpty ? (
        <ChartEmptyState label={emptyLabel} height={height} />
      ) : (
        <>
          {children}
          {legend.length > 0 && <ChartLegend items={legend} />}
          {footer}
        </>
      )}
    </div>
  );
}

/** Empty state: a message, never placeholder values (Req 14.3). */
function ChartEmptyState({ label, height }: { label: string; height: number }) {
  return (
    <div
      className="flex w-full min-w-0 flex-col items-center justify-center gap-2 overflow-hidden rounded-lg px-4 py-4 text-center"
      // Same fixed height as the plot it replaces, so the card does not jump.
      style={{
        height,
        border: `1px dashed ${chartColors.emptyBorder}`,
        background: "rgba(255, 255, 255, 0.015)",
      }}
    >
      <svg
        aria-hidden="true"
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        stroke={chartColors.textMuted}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 3v18h18" />
        <path d="M7 15l3-3 3 2 4-5" strokeDasharray="2 2" />
      </svg>
      <p className="text-sm" style={{ color: chartColors.textSecondary }}>
        {label}
      </p>
    </div>
  );
}

// ============================================================================
// Plot area
// ============================================================================

interface ChartCanvasProps {
  /** Accessible description of the plot. */
  ariaLabel: string;
  /** Height of the plot, px. */
  height: number;
  /** One Recharts chart element. */
  children: ReactElement;
}

/**
 * role="img" area that sizes one Recharts chart to its width. Its content is
 * presentational for assistive technologies, which read the aria-label.
 */
export function ChartCanvas({ ariaLabel, height, children }: ChartCanvasProps) {
  return (
    // Fixed pixel height on both the wrapper and the ResponsiveContainer: the
    // chart never depends on a percentage of a parent without a stable height,
    // and only its width follows the card (min-w-0 lets it shrink in grids).
    <div role="img" aria-label={ariaLabel} className="relative w-full min-w-0 max-w-full" style={{ height }}>
      <ResponsiveContainer width="100%" height={height} minWidth={0}>
        {children}
      </ResponsiveContainer>
    </div>
  );
}

// ============================================================================
// Legend
// ============================================================================

function Swatch({ color, shape, dash, fillOpacity = 0.85 }: Omit<LegendItem, "label">) {
  return (
    <svg aria-hidden="true" width="22" height="12" viewBox="0 0 22 12" className="shrink-0">
      {shape === "line" && (
        <line
          x1="1"
          y1="6"
          x2="21"
          y2="6"
          stroke={color}
          strokeWidth="2.5"
          strokeDasharray={dash}
          strokeLinecap={dash ? "butt" : "round"}
        />
      )}
      {shape === "dot" && <circle cx="11" cy="6" r="4.5" fill={color} stroke={chartColors.surface} strokeWidth="1" />}
      {(shape === "box" || shape === "band") && (
        <rect
          x="2"
          y="1.5"
          width="18"
          height="9"
          rx="2"
          fill={color}
          fillOpacity={fillOpacity}
          stroke={dash || shape === "band" ? color : "none"}
          strokeDasharray={dash}
          strokeWidth="1.2"
        />
      )}
    </svg>
  );
}

function ChartLegend({ items }: { items: readonly LegendItem[] }) {
  return (
    <ul className="mt-3 flex min-w-0 flex-wrap gap-x-4 gap-y-1.5">
      {items.map((item, index) => (
        <li
          key={`${item.label}-${index}`}
          className="flex min-w-0 max-w-full items-center gap-1.5 text-xs"
          style={{ color: chartColors.textSecondary }}
        >
          <Swatch color={item.color} shape={item.shape} dash={item.dash} fillOpacity={item.fillOpacity} />
          {/* Long names wrap inside the card instead of widening it. */}
          <span className="min-w-0 break-words">{item.label}</span>
        </li>
      ))}
    </ul>
  );
}

// ============================================================================
// Tooltip
// ============================================================================

interface ChartTooltipProps {
  /** Set by Recharts. */
  active?: boolean;
  /** Set by Recharts: hovered items; `payload` of each item is the data row. */
  payload?: ReadonlyArray<{ payload?: unknown }>;
}

function readTooltip(row: unknown): TooltipInfo | null {
  if (typeof row !== "object" || row === null || !("tooltip" in row)) return null;
  const tooltip: unknown = (row as { tooltip?: unknown }).tooltip;
  if (typeof tooltip !== "object" || tooltip === null) return null;
  const candidate = tooltip as Partial<TooltipInfo>;
  if (typeof candidate.title !== "string" || !Array.isArray(candidate.lines)) return null;
  return candidate as TooltipInfo;
}

/** Tooltip content that renders the hovered row's precomputed `tooltip`. */
export function ChartTooltip({ active, payload }: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const info = readTooltip(payload[0]?.payload);
  if (!info) return null;

  return (
    <div
      // Never wider than a phone viewport, so Recharts can keep it inside the plot.
      className="w-max max-w-[min(20rem,calc(100vw-3rem))] rounded-lg px-3 py-2 text-xs break-words shadow-lg"
      style={{
        background: chartColors.tooltipBackground,
        border: `1px solid ${chartColors.tooltipBorder}`,
        color: chartColors.text,
      }}
    >
      <p className="mb-1 font-semibold">{info.title}</p>
      {info.lines.length > 0 && (
        <ul className="space-y-0.5">
          {info.lines.map((line, index) => (
            <li key={`${line.label}-${index}`} className="flex items-center justify-between gap-4">
              <span className="flex min-w-0 items-center gap-1.5" style={{ color: chartColors.textSecondary }}>
                {line.color && (
                  <svg aria-hidden="true" width="14" height="8" viewBox="0 0 14 8" className="shrink-0">
                    <line
                      x1="1"
                      y1="4"
                      x2="13"
                      y2="4"
                      stroke={line.color}
                      strokeWidth="2.5"
                      strokeDasharray={line.dash}
                    />
                  </svg>
                )}
                {line.label}
              </span>
              <span className="font-medium tabular-nums">{line.value}</span>
            </li>
          ))}
        </ul>
      )}
      {info.notes?.map((note, index) => (
        <p key={`${note}-${index}`} className="mt-1" style={{ color: chartColors.note }}>
          {note}
        </p>
      ))}
    </div>
  );
}
