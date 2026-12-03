"use client";

/**
 * ENERGIAVIVA AI - Small pieces shared by the Dashboard sections (V8, task 2.1).
 *
 * `Badge`, `KpiCard` and `ConnectionIndicator` come from the V7 Dashboard with
 * the same behaviour. V8 only changes presentation: secondary texts use
 * `colors.textSecondary` (about 7.6:1 on the card surface, AA) instead of
 * `colors.textMuted` (under 4.5:1), and the cards stretch to the grid row.
 */

import type { ReactNode } from "react";
import Button from "@/components/Button";
import { PROVENANCE_STYLE } from "@/components/charts";
import type { Provenance } from "@/components/charts";
import { CountUp, SpotlightCard } from "@/components/effects";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons";
import type { ConnectionStatus } from "@/lib/api";
import { t } from "@/lib/i18n";
import { colors } from "@/lib/effects";
import type { Language } from "@/lib/types";

/** Badge colours of the labels that are not chart provenances (amber, >= 4.5:1 on the dark surface). */
export const SYNTHETIC_COLOR = "#fbbf24";
export const EXAMPLE_COLOR = "#fcd34d";

/** Fixed plot heights of the Dashboard charts, px: the empty state keeps the same height. */
export const TREND_CHART_HEIGHT = 280;
export const BREAKDOWN_CHART_HEIGHT = 280;

// ============================================================================
// Badge
// ============================================================================

export type BadgeKind = Provenance | "synthetic" | "example";

function badgeColor(kind: BadgeKind): string {
  if (kind === "synthetic") return SYNTHETIC_COLOR;
  if (kind === "example") return EXAMPLE_COLOR;
  return PROVENANCE_STYLE[kind].color;
}

/** Visible provenance or example label; text, never colour alone. */
export function Badge({ kind, children }: { kind: BadgeKind; children: ReactNode }) {
  const color = badgeColor(kind);
  const dashed = kind === "simulated" || kind === "projected";
  return (
    <span
      className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium"
      style={{ color, border: `1px ${dashed ? "dashed" : "solid"} ${color}`, background: "rgba(255, 255, 255, 0.03)" }}
    >
      {children}
    </span>
  );
}

// ============================================================================
// KPI card
// ============================================================================

export interface KpiCardProps {
  icon: IconName;
  label: string;
  value: number;
  decimals: number;
  unit: string;
  locale: string;
  badges: ReadonlyArray<{ kind: BadgeKind; text: string }>;
  note?: string;
}

export function KpiCard({ icon, label, value, decimals, unit, locale, badges, note }: KpiCardProps) {
  return (
    <SpotlightCard
      className="h-full rounded-xl p-5"
      style={{ background: colors.surface, border: "1px solid rgba(16, 185, 129, 0.15)" }}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-sm break-words" style={{ color: colors.textSecondary }}>
          {label}
        </p>
        <span className="shrink-0" style={{ color: colors.emeraldLight }} aria-hidden="true">
          <Icon name={icon} size={20} />
        </span>
      </div>
      <p className="mt-2 text-2xl font-bold break-words tabular-nums" style={{ color: colors.textPrimary }}>
        <CountUp to={value} decimals={decimals} locale={locale} suffix={unit ? `\u00a0${unit}` : ""} />
      </p>
      {badges.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {badges.map((badge) => (
            <Badge key={`${badge.kind}-${badge.text}`} kind={badge.kind}>
              {badge.text}
            </Badge>
          ))}
        </div>
      )}
      {note && (
        <p className="mt-2 text-xs" style={{ color: colors.textSecondary }}>
          {note}
        </p>
      )}
    </SpotlightCard>
  );
}

// ============================================================================
// Backend connection
// ============================================================================

export type ConnectionState = { status: ConnectionStatus | "checking"; latencyMs: number | null };

export function ConnectionIndicator({
  state,
  lang,
  onRetry,
}: {
  state: ConnectionState;
  lang: Language;
  onRetry: () => void;
}) {
  const tone =
    state.status === "connected"
      ? colors.success
      : state.status === "waking"
        ? colors.warning
        : state.status === "disconnected"
          ? colors.error
          : colors.textSecondary;
  const text =
    state.status === "connected"
      ? t("dashboard.conn.connected", lang, { ms: state.latencyMs ?? 0 })
      : t(`dashboard.conn.${state.status}`, lang);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm" role="status" aria-live="polite">
      <span style={{ color: tone }} aria-hidden="true">
        <Icon name="plug" size={18} />
      </span>
      <span aria-hidden="true" className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: tone }} />
      <span className="min-w-0 break-words" style={{ color: colors.textSecondary }}>
        {t("dashboard.conn.label", lang)}: {text}
      </span>
      {(state.status === "disconnected" || state.status === "waking") && (
        <Button type="button" variant="ghost" size="sm" onClick={onRetry}>
          <Icon name="refresh" size={16} />
          {t("dashboard.conn.retry", lang)}
        </Button>
      )}
    </div>
  );
}

// ============================================================================
// Card surface of the non-chart sections
// ============================================================================

/** Bounded card with the same surface and border as the chart cards. */
export function SectionCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`relative isolate min-w-0 rounded-xl p-4 sm:p-5 ${className}`.trim()}
      style={{ background: colors.surface, border: "1px solid rgba(16, 185, 129, 0.12)" }}
    >
      {children}
    </div>
  );
}
