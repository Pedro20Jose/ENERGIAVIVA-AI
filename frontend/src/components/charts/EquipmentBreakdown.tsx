"use client";

/**
 * ENERGIAVIVA AI - EquipmentBreakdown (task 2.5; Req 14.1, 14.2, 14.4).
 *
 * Distribution of one magnitude (energy, cost, emissions...) by equipment or
 * by installation: horizontal bars sorted from largest to smallest, or a
 * donut. The tooltip shows each value with its unit or currency and its share
 * of the total. Items with a negative or non-finite value are left out, never
 * corrected. Simulated or projected breakdowns (for example potential savings
 * per equipment) are drawn translucent with a dashed outline and must carry
 * their visible label.
 */

import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, Tooltip, XAxis, YAxis } from "recharts";
import { ChartCanvas, ChartFrame, ChartTooltip, type LegendItem, type TooltipInfo } from "./ChartFrame";
import {
  AXIS_LINE,
  AXIS_TICK,
  CHART_MARGIN,
  DEFAULT_CHART_LOCALE,
  HORIZONTAL_BAR_RADIUS,
  PROVENANCE_STYLE,
  TOOLTIP_WRAPPER_STYLE,
  chartColors,
  formatCompact,
  formatPercent,
  formatValue,
  isFiniteNumber,
  resolveHeight,
  seriesColor,
  truncateLabel,
  type ChartBaseProps,
  type ValueUnitProps,
} from "./theme";
import { usePrefersReducedMotion } from "./useReducedMotion";

/** Longest category label drawn on the bar axis; the tooltip shows the full name. */
const MAX_AXIS_LABEL = 18;
/** Default donut height, px. */
const DONUT_HEIGHT = 260;

/** One slice of the distribution. */
export interface BreakdownItem {
  /** Stable identifier, e.g. `Equipment.id` or `Installation.id`. No unit. */
  id: string;
  /** Visible name. */
  label: string;
  /** Value in the chart unit or currency (>= 0). */
  value: number;
}

/** Provenance of the whole breakdown. Simulated and projected values require their visible label. */
export type BreakdownProvenanceProps =
  | {
      /** Default "calculated" (energy, cost and emissions come from the backend Calculation_Engine). */
      provenance?: "measured" | "calculated";
      /** Optional provenance text added to the legend, e.g. "Calculado" (i18n). */
      provenanceLabel?: string;
    }
  | {
      provenance: "simulated" | "projected";
      /** Explicit SIMULADO / PROYECTADO label (i18n). */
      provenanceLabel: string;
    };

/** Props of `EquipmentBreakdown`. Give either `unit` (e.g. "kWh") or `currency` (ISO 4217). */
export type EquipmentBreakdownProps = ChartBaseProps &
  ValueUnitProps &
  BreakdownProvenanceProps & {
    /** Items in any order; the chart sorts them from largest to smallest. */
    data: readonly BreakdownItem[];
    /** Name of the value in the tooltip and legend, e.g. "Consumo" (i18n). */
    valueLabel: string;
    /** Name of the share of the total in the tooltip, e.g. "Participación" (i18n). */
    shareLabel: string;
    /** "bar" (default) or "donut". */
    variant?: "bar" | "donut";
  };

interface BreakdownRow {
  key: string;
  label: string;
  value: number;
  share: number | null;
  color: string;
  tooltip: TooltipInfo;
}

/** Distribution of a magnitude by equipment or installation. */
export default function EquipmentBreakdown({
  data,
  valueLabel,
  shareLabel,
  variant = "bar",
  provenance = "calculated",
  provenanceLabel,
  unit,
  currency,
  ariaLabel,
  emptyLabel,
  title,
  subtitle,
  locale = DEFAULT_CHART_LOCALE,
  height,
  className,
}: EquipmentBreakdownProps) {
  const animate = !usePrefersReducedMotion();
  const projected = provenance === "simulated" || provenance === "projected";
  const style = PROVENANCE_STYLE[provenance];

  const { rows, total } = useMemo(() => {
    const valueUnit = { unit, currency };
    const valid = data.filter((item) => isFiniteNumber(item.value) && item.value >= 0);
    const sorted = [...valid].sort((a, b) => b.value - a.value);
    const sum = sorted.reduce((accumulated, item) => accumulated + item.value, 0);
    const notes = projected && provenanceLabel ? [provenanceLabel] : undefined;
    const chartRows = sorted.map((item, index): BreakdownRow => {
      const share = sum > 0 ? item.value / sum : null;
      return {
        key: String(index),
        label: item.label,
        value: item.value,
        share,
        color: seriesColor(index),
        tooltip: {
          title: item.label,
          lines: [
            { label: valueLabel, value: formatValue(item.value, valueUnit, locale) },
            { label: shareLabel, value: formatPercent(share, locale) },
          ],
          notes,
        },
      };
    });
    return { rows: chartRows, total: sum };
  }, [data, unit, currency, locale, valueLabel, shareLabel, projected, provenanceLabel]);

  const isDonut = variant === "donut";
  const isEmpty = rows.length === 0 || (isDonut && total <= 0);
  const plotHeight = resolveHeight(height, isDonut ? DONUT_HEIGHT : Math.max(160, rows.length * 32 + 32));
  const unitText = currency ?? unit ?? "";
  const valueName = unitText ? `${valueLabel} (${unitText})` : valueLabel;
  const badges = projected && provenanceLabel ? [provenanceLabel] : [];

  const legend: LegendItem[] = isDonut
    ? rows.map(
        (row): LegendItem => ({
          label: `${row.label} · ${formatPercent(row.share, locale)}`,
          color: row.color,
          shape: "box",
          dash: projected ? style.dash : undefined,
          fillOpacity: projected ? 0.45 : 0.9,
        }),
      )
    : [
        {
          label: provenanceLabel ? `${valueName} · ${provenanceLabel}` : valueName,
          color: style.color,
          shape: "box",
          dash: style.dash,
          fillOpacity: style.fillOpacity,
        },
      ];
  const categoryTick = (value: string | number) => truncateLabel(rows[Number(value)]?.label ?? "", MAX_AXIS_LABEL);
  const valueTick = (value: number) => formatCompact(value, locale);

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      badges={badges}
      isEmpty={isEmpty}
      emptyLabel={emptyLabel}
      height={plotHeight}
      legend={legend}
      className={className}
    >
      <ChartCanvas ariaLabel={ariaLabel} height={plotHeight}>
        {isDonut ? (
          <PieChart margin={CHART_MARGIN}>
            <Tooltip content={<ChartTooltip />} isAnimationActive={animate} wrapperStyle={TOOLTIP_WRAPPER_STYLE} />
            <Pie
              data={rows}
              dataKey="value"
              nameKey="label"
              innerRadius="58%"
              outerRadius="85%"
              paddingAngle={rows.length > 1 ? 1.5 : 0}
              stroke={chartColors.surface}
              strokeWidth={1}
              label={false}
              labelLine={false}
              rootTabIndex={-1}
              isAnimationActive={animate}
            >
              {rows.map((row) => (
                <Cell
                  key={row.key}
                  fill={row.color}
                  fillOpacity={projected ? 0.45 : 0.9}
                  stroke={projected ? row.color : chartColors.surface}
                  strokeDasharray={projected ? style.dash : undefined}
                  strokeWidth={projected ? 1.5 : 1}
                />
              ))}
            </Pie>
          </PieChart>
        ) : (
          <BarChart data={rows} layout="vertical" margin={CHART_MARGIN}>
            <CartesianGrid stroke={chartColors.grid} horizontal={false} />
            <XAxis
              type="number"
              tickFormatter={valueTick}
              tick={AXIS_TICK}
              axisLine={AXIS_LINE}
              tickLine={false}
            />
            <YAxis
              type="category"
              dataKey="key"
              tickFormatter={categoryTick}
              tick={AXIS_TICK}
              axisLine={false}
              tickLine={false}
              width={124}
              interval={0}
            />
            <Tooltip
              content={<ChartTooltip />}
              cursor={{ fill: chartColors.cursorFill }}
              isAnimationActive={animate}
              wrapperStyle={TOOLTIP_WRAPPER_STYLE}
            />
            <Bar
              dataKey="value"
              name={valueName}
              fill={style.color}
              fillOpacity={style.fillOpacity}
              stroke={projected ? style.color : "none"}
              strokeDasharray={style.dash}
              strokeWidth={projected ? 1.5 : 0}
              radius={HORIZONTAL_BAR_RADIUS}
              maxBarSize={22}
              isAnimationActive={animate}
            />
          </BarChart>
        )}
      </ChartCanvas>
    </ChartFrame>
  );
}
