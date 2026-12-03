"use client";

/**
 * ENERGIAVIVA AI - ScenarioComparison (task 2.5; Req 11.4, 11.6, 14.2, 14.4).
 *
 * Base scenario against the projected scenario of a Simulator result
 * (`ScenarioResult`), as small bar charts: energy (kWh), cost (in the
 * configured currency) and emissions (kg CO₂), each with its own axis and the
 * saving under it. The base is drawn solid (calculated) and the projection
 * translucent with a dotted outline; the whole chart carries the SIMULADO /
 * PROYECTADO label received in `labels.projected`, because every figure of a
 * `ScenarioResult` is Projected_Data (Req 11.6). Money keeps the amounts the
 * backend returns (the `_usd` fields hold the configured currency); nothing is
 * converted.
 */

import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Tooltip, XAxis, YAxis } from "recharts";
import type { ScenarioResult } from "@/lib/types";
import { ChartCanvas, ChartFrame, ChartTooltip, type LegendItem, type TooltipInfo } from "./ChartFrame";
import {
  AXIS_LINE,
  AXIS_TICK,
  BAR_RADIUS,
  CHART_MARGIN,
  DEFAULT_CHART_LOCALE,
  PROVENANCE_STYLE,
  TOOLTIP_WRAPPER_STYLE,
  UNITS,
  axisTitle,
  chartColors,
  formatCompact,
  formatCurrency,
  formatPercent,
  formatQuantity,
  isFiniteNumber,
  resolveHeight,
  truncateLabel,
  type ChartBaseProps,
} from "./theme";
import { usePrefersReducedMotion } from "./useReducedMotion";

/** Default height of each small chart, px. */
const PANEL_HEIGHT = 200;
/** Longest bar label drawn on the axis; the tooltip shows the full text. */
const MAX_AXIS_LABEL = 16;
const ALL_METRICS: readonly ScenarioMetric[] = ["energy", "cost", "emissions"];
const BASE_STYLE = PROVENANCE_STYLE.calculated;
const PROJECTED_STYLE = PROVENANCE_STYLE.projected;

/** Magnitude compared in one small chart. */
export type ScenarioMetric = "energy" | "cost" | "emissions";

/** Visible texts of `ScenarioComparison` (i18n). */
export interface ScenarioComparisonLabels {
  /** Base scenario, e.g. "Escenario base". */
  base: string;
  /** Projected scenario: the explicit SIMULADO / PROYECTADO label, e.g. "PROYECTADO". */
  projected: string;
  /** Title of the energy chart, e.g. "Energía". */
  energy: string;
  /** Title of the cost chart, e.g. "Costo". */
  cost: string;
  /** Title of the emissions chart, e.g. "Emisiones". */
  emissions: string;
  /** Prefix of the saving under each chart, e.g. "Ahorro". */
  savings: string;
}

/** Props of `ScenarioComparison`. */
export interface ScenarioComparisonProps extends ChartBaseProps {
  /** Simulator result; null before a simulation runs (empty state). */
  result: ScenarioResult | null;
  /** ISO 4217 code of the money fields, e.g. "USD" (Req 18.2). */
  currency: string;
  labels: ScenarioComparisonLabels;
  /** Charts to show, in order; default energy, cost and emissions. */
  metrics?: readonly ScenarioMetric[];
}

interface PanelRow {
  key: "base" | "projected";
  value: number;
  tooltip: TooltipInfo;
}

interface Panel {
  metric: ScenarioMetric;
  title: string;
  axisText: string;
  rows: PanelRow[];
  savingsText: string;
  ariaLabel: string;
}

interface MetricValues {
  base: number;
  projected: number;
  savings: number;
}

function metricValues(result: ScenarioResult, metric: ScenarioMetric): MetricValues {
  if (metric === "energy") {
    return { base: result.base_energy_kwh, projected: result.simulated_energy_kwh, savings: result.savings_kwh };
  }
  if (metric === "cost") {
    return { base: result.base_cost_usd, projected: result.simulated_cost_usd, savings: result.savings_usd };
  }
  return { base: result.base_co2_kg, projected: result.simulated_co2_kg, savings: result.savings_co2_kg };
}

/** Base against projected energy, cost and emissions of one simulation. */
export default function ScenarioComparison({
  result,
  currency,
  labels,
  metrics = ALL_METRICS,
  ariaLabel,
  emptyLabel,
  title,
  subtitle,
  locale = DEFAULT_CHART_LOCALE,
  height,
  className,
}: ScenarioComparisonProps) {
  const animate = !usePrefersReducedMotion();
  const plotHeight = resolveHeight(height, PANEL_HEIGHT);

  const panels = useMemo((): Panel[] => {
    if (!result) return [];
    const scenario: ScenarioResult = result;
    const uniqueMetrics = Array.from(new Set(metrics)).filter((metric) => ALL_METRICS.includes(metric));
    return uniqueMetrics.flatMap((metric): Panel[] => {
      const { base, projected, savings } = metricValues(scenario, metric);
      if (!isFiniteNumber(base) || !isFiniteNumber(projected)) return [];
      const format = (value: number | null) =>
        metric === "cost"
          ? formatCurrency(value, currency, locale)
          : formatQuantity(value, metric === "energy" ? UNITS.energy : UNITS.emissions, locale);
      const metricTitle = labels[metric];
      const percent =
        metric === "energy" && isFiniteNumber(scenario.savings_pct)
          ? ` (${formatPercent(scenario.savings_pct / 100, locale)})`
          : "";
      const savingsText = `${labels.savings}: ${format(isFiniteNumber(savings) ? savings : null)}${percent}`;
      return [
        {
          metric,
          title: metricTitle,
          axisText: metric === "cost" ? currency : metric === "energy" ? UNITS.energy : UNITS.emissions,
          savingsText,
          ariaLabel: `${metricTitle}: ${labels.base} ${format(base)}; ${labels.projected} ${format(projected)}. ${savingsText}`,
          rows: [
            {
              key: "base",
              value: base,
              tooltip: {
                title: metricTitle,
                lines: [{ label: labels.base, value: format(base), color: BASE_STYLE.color }],
              },
            },
            {
              key: "projected",
              value: projected,
              tooltip: {
                title: metricTitle,
                lines: [
                  {
                    label: labels.projected,
                    value: format(projected),
                    color: PROJECTED_STYLE.color,
                    dash: PROJECTED_STYLE.dash,
                  },
                ],
              },
            },
          ],
        },
      ];
    });
  }, [result, metrics, currency, locale, labels]);

  const legend: LegendItem[] = [
    { label: labels.base, color: BASE_STYLE.color, shape: "box", fillOpacity: BASE_STYLE.fillOpacity },
    {
      label: labels.projected,
      color: PROJECTED_STYLE.color,
      shape: "box",
      dash: PROJECTED_STYLE.dash,
      fillOpacity: PROJECTED_STYLE.fillOpacity,
    },
  ];
  const scenarioTick = (value: string) =>
    truncateLabel(value === "base" ? labels.base : labels.projected, MAX_AXIS_LABEL);
  const valueTick = (value: number) => formatCompact(value, locale);

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      badges={[labels.projected]}
      isEmpty={panels.length === 0}
      emptyLabel={emptyLabel}
      height={plotHeight}
      legend={legend}
      className={className}
    >
      <div
        role="group"
        aria-label={ariaLabel}
        className="grid gap-4"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))" }}
      >
        {panels.map((panel) => (
          <div key={panel.metric} className="min-w-0">
            <p className="mb-1 text-xs font-medium" style={{ color: chartColors.textSecondary }}>
              {panel.title}
            </p>
            <ChartCanvas ariaLabel={panel.ariaLabel} height={plotHeight}>
              <BarChart data={panel.rows} margin={CHART_MARGIN}>
                <CartesianGrid stroke={chartColors.grid} vertical={false} />
                <XAxis
                  dataKey="key"
                  tickFormatter={scenarioTick}
                  tick={AXIS_TICK}
                  axisLine={AXIS_LINE}
                  tickLine={false}
                  interval={0}
                />
                <YAxis
                  tickFormatter={valueTick}
                  tick={AXIS_TICK}
                  axisLine={false}
                  tickLine={false}
                  width={56}
                  label={axisTitle(panel.axisText)}
                />
                <Tooltip
                  content={<ChartTooltip />}
                  cursor={{ fill: chartColors.cursorFill }}
                  isAnimationActive={animate}
                  wrapperStyle={TOOLTIP_WRAPPER_STYLE}
                />
                <Bar dataKey="value" radius={BAR_RADIUS} maxBarSize={56} isAnimationActive={animate}>
                  {panel.rows.map((row) => {
                    const style = row.key === "base" ? BASE_STYLE : PROJECTED_STYLE;
                    return (
                      <Cell
                        key={row.key}
                        fill={style.color}
                        fillOpacity={style.fillOpacity}
                        stroke={style.dash ? style.color : "none"}
                        strokeDasharray={style.dash}
                        strokeWidth={style.dash ? 1.5 : 0}
                      />
                    );
                  })}
                </Bar>
              </BarChart>
            </ChartCanvas>
            <p className="mt-1 text-xs tabular-nums" style={{ color: chartColors.text }}>
              {panel.savingsText}
            </p>
          </div>
        ))}
      </div>
    </ChartFrame>
  );
}
