"use client";

import { CSSProperties, ReactNode } from "react";
import { colors } from "@/lib/effects";
import { Icon, resolveIconName, type IconName } from "@/components/icons";

interface CardProps {
  children: ReactNode;
  title?: string;
  subtitle?: string;
  /** Icon name from `components/icons`, or a legacy emoji (mapped to its SVG when known). */
  icon?: string;
  className?: string;
  glow?: boolean;
  variant?: "default" | "glass" | "spotlight";
}

/** Secondary text for card subtitles: AA contrast (>= 4.5:1) on the card surface. */
const SUBTITLE_COLOR = "#9aa4af";

/**
 * Icon tile shared by the cards: the SVG when the string resolves to one,
 * otherwise the original text so no page loses its glyph.
 */
function CardIcon({ icon, size = 20 }: { icon: string; size?: number }) {
  const name: IconName | null = resolveIconName(icon);
  return (
    <span className="ev-card__icon" aria-hidden="true">
      {name ? <Icon name={name} size={size} /> : <span className="text-lg leading-none">{icon}</span>}
    </span>
  );
}

export default function Card({
  children,
  title,
  subtitle,
  icon,
  className = "",
  glow = false,
  variant = "default",
}: CardProps) {
  // Border colours go through `--ev-card-border` so the `.ev-card:hover` rule
  // in globals.css can brighten them (an inline `border` would always win).
  const baseStyle: Record<NonNullable<CardProps["variant"]>, CSSProperties> = {
    default: {
      background: "linear-gradient(180deg, #15181a 0%, #111314 100%)",
      border: "1px solid var(--ev-card-border, rgba(255, 255, 255, 0.07))",
      boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.03)",
    },
    glass: {
      background: "rgba(10, 12, 13, 0.7)",
      backdropFilter: "blur(10px)",
      WebkitBackdropFilter: "blur(10px)",
      border: "1px solid var(--ev-card-border, rgba(255, 255, 255, 0.07))",
    },
    spotlight: {
      background: "linear-gradient(180deg, #15181a 0%, #111314 100%)",
      border: "1px solid var(--ev-card-border, rgba(16, 185, 129, 0.2))",
      boxShadow: glow
        ? "0 0 30px rgba(16, 185, 129, 0.1), inset 0 1px 0 rgba(255, 255, 255, 0.03)"
        : "inset 0 1px 0 rgba(255, 255, 255, 0.03)",
    },
  };

  return (
    // `relative isolate`: any absolute decoration inside a card (glow, aurora,
    // badges) is positioned against the card and its z-index stays local.
    <div className={`ev-card relative isolate min-w-0 rounded-xl p-6 ${className}`} style={baseStyle[variant]}>
      {(title || icon) && (
        <div className="mb-4 flex items-center gap-3">
          {icon && <CardIcon icon={icon} />}
          <div className="min-w-0">
            {title && (
              <h3 className="text-base font-semibold tracking-tight break-words" style={{ color: colors.textPrimary }}>
                {title}
              </h3>
            )}
            {subtitle && (
              <p className="mt-0.5 text-sm" style={{ color: SUBTITLE_COLOR }}>
                {subtitle}
              </p>
            )}
          </div>
        </div>
      )}
      {children}
    </div>
  );
}

/** Stat card with animated count */
interface StatCardProps {
  value: number;
  label: string;
  unit?: string;
  /** Icon name from `components/icons`, or a legacy emoji (mapped to its SVG when known). */
  icon: string;
  trend?: "up" | "down" | "neutral";
  /** One-off entrance animation (off under `prefers-reduced-motion`). */
  animate?: boolean;
}

export function StatCard({ value, label, unit, icon, trend, animate = true }: StatCardProps) {
  return (
    <Card variant="spotlight" className="relative overflow-hidden">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="mb-1 text-sm font-medium" style={{ color: SUBTITLE_COLOR }}>
            {label}
          </p>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span
              className={`min-w-0 break-words text-3xl font-semibold tracking-tight tabular-nums ${animate ? "slide-in" : ""}`}
              style={{ color: colors.emeraldLight }}
            >
              {typeof value === "number" ? value.toLocaleString() : value}
            </span>
            {unit && (
              <span className="text-sm" style={{ color: colors.textSecondary }}>
                {unit}
              </span>
            )}
          </div>
        </div>
        {/* The trend badge sits in flow under the icon; it used to be
            `absolute right-2 top-2`, drawn on top of the icon tile. */}
        <div className="flex shrink-0 flex-col items-end gap-2">
          <CardIcon icon={icon} size={22} />
          {trend && (
            <span
              className="rounded-full px-2 py-1 text-xs leading-none"
              style={{
                background:
                  trend === "up"
                    ? "rgba(34, 197, 94, 0.1)"
                    : trend === "down"
                    ? "rgba(239, 68, 68, 0.1)"
                    : "rgba(168, 162, 158, 0.1)",
                color:
                  trend === "up"
                    ? colors.success
                    : trend === "down"
                    ? colors.error
                    : colors.textSecondary,
              }}
            >
              {trend === "up" ? "↑" : trend === "down" ? "↓" : "—"}
            </span>
          )}
        </div>
      </div>
    </Card>
  );
}

/** Alert/Warning card */
interface AlertCardProps {
  type: "warning" | "error" | "info" | "success";
  message: string;
  details?: string;
}

export function AlertCard({ type, message, details }: AlertCardProps) {
  const colors_map = {
    warning: { bg: "rgba(245, 158, 11, 0.08)", border: "#f59e0b", text: "#fbbf24" },
    error: { bg: "rgba(239, 68, 68, 0.08)", border: "#ef4444", text: "#f87171" },
    info: { bg: "rgba(14, 165, 233, 0.08)", border: "#0ea5e9", text: "#38bdf8" },
    success: { bg: "rgba(34, 197, 94, 0.08)", border: "#22c55e", text: "#4ade80" },
  };

  const icons: Record<AlertCardProps["type"], IconName> = {
    warning: "warning",
    error: "error",
    info: "info",
    success: "check",
  };

  return (
    <div
      className="flex items-start gap-3 rounded-lg p-4"
      style={{
        background: colors_map[type].bg,
        border: `1px solid ${colors_map[type].border}26`,
        borderLeft: `3px solid ${colors_map[type].border}`,
      }}
    >
      <span className="mt-0.5 shrink-0" style={{ color: colors_map[type].text }}>
        <Icon name={icons[type]} size={20} />
      </span>
      <div className="min-w-0">
        <p className="font-medium" style={{ color: colors_map[type].text }}>
          {message}
        </p>
        {details && (
          <p className="mt-1 text-sm" style={{ color: colors.textSecondary }}>
            {details}
          </p>
        )}
      </div>
    </div>
  );
}
