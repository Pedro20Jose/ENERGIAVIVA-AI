"use client";

/**
 * ENERGIAVIVA AI - ConsumptionChart (task 2.5; Req 14.2, 14.4).
 *
 * Time series of energy (kWh), power (W), emissions (kg CO₂) or cost (a
 * currency), drawn as lines or bars. Every point keeps its provenance:
 * measured and calculated values are solid, simulated and projected values
 * are dashed or translucent and carry the SIMULADO / PROYECTADO label received
 * in `provenanceLabels`. Gaps (null or non-finite values) stay empty.
 */

import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts";
import { ChartCanvas, ChartFrame, ChartTooltip, type LegendItem, type TooltipInfo } from "./ChartFrame";
import {
  AXIS_LINE,
  AXIS_TICK,
  BAR_RADIUS,
  CHART_MARGIN,
  DEFAULT_CHART_HEIGHT,
  DEFAULT_CHART_LOCALE,
  PROVENANCE_ORDER,
  PROVENANCE_STYLE,
  TOOLTIP_WRAPPER_STYLE,
  axisTitle,
  chartColors,
  formatCompact,
  formatValue,
  formatX,
  isFiniteNumber,
  isProjectedProvenance,
  isProvenance,
  isoSpanMs,
  resolveHeight,
  type ChartBaseProps,
  type Provenance,
  type ProvenanceLabels,
  type SeriesPoint,
  type ValueUnitProps,
} from "./theme";
import { usePrefersReducedMotion } from "./useReducedMotion";

/** Up to this many points, solid series also draw one dot per point. */
const MAX_POINTS_WITH_DOTS = 60;

/** Props of `ConsumptionChart`. Give either `unit` (e.g. "kWh", "W") or `currency` (ISO 4217). */
export type ConsumptionChartProps = ChartBaseProps &
  ValueUnitProps & {
    /** Points in display order; sort time series first (`readingsToSeries` does it for stored readings). */
    data: readonly SeriesPoint[];
    /** Name of the plotted magnitude, e.g. "Energía" (i18n). */
    seriesLabel: string;
    /** Labels of the four provenances (i18n); simulated and projected are the explicit SIMULADO / PROYECTADO legend. */
    provenanceLabels: ProvenanceLabels;
    /** "line" (default) or "bar". */
    variant?: "line" | "bar";
  };

interface ConsumptionRow {
  key: string;
  value: number | null;
  provenance: Provenance;
  measured: number | null;
  calculated: number | null;
  simulated: number | null;
  projected: number | null;
  tooltip: TooltipInfo;
}

/** Energy, power, emissions or cost over time, with the provenance of every point. */
export default function ConsumptionChart({
  data,
  seriesLabel,
  provenanceLabels,
  variant = "line",
  unit,
  currency,
  ariaLabel,
  emptyLabel,
  title,
  subtitle,
  locale = DEFAULT_CHART_LOCALE,
  height,
  className,
}: ConsumptionChartProps) {
  const animate = !usePrefersReducedMotion();
  const plotHeight = resolveHeight(height, DEFAULT_CHART_HEIGHT);

  const { rows, ticks, present } = useMemo(() => {
    const valueUnit = { unit, currency };
    const spanMs = isoSpanMs(data.map((point) => point.x));
    const tickTexts: string[] = [];
    const chartRows = data.map((point, index): ConsumptionRow => {
      const value = isFiniteNumber(point.y) ? point.y : null;
      const provenance: Provenance = isProvenance(point.provenance) ? point.provenance : "measured";
      const style = PROVENANCE_STYLE[provenance];
      tickTexts.push(formatX(point.x, locale, "tick", spanMs));
      return {
        key: String(index),
        value,
        provenance,
        measured: provenance === "measured" ? value : null,
        calculated: provenance === "calculated" ? value : null,
        simulated: provenance === "simulated" ? value : null,
        projected: provenance === "projected" ? value : null,
        tooltip: {
          title: formatX(point.x, locale, "full", spanMs),
          lines: [
            {
              label: `${seriesLabel} · ${provenanceLabels[provenance]}`,
              value: formatValue(value, valueUnit, locale),
              color: style.color,
              dash: style.dash,
            },
          ],
        },
      };
    });
    const provenances = PROVENANCE_ORDER.filter((provenance) =>
      chartRows.some((row) => row.provenance === provenance && row.value !== null),
    );
    return { rows: chartRows, ticks: tickTexts, present: provenances };
  }, [data, unit, currency, locale, seriesLabel, provenanceLabels]);

  const legend = present.map(
    (provenance): LegendItem => ({
      label: `${seriesLabel} · ${provenanceLabels[provenance]}`,
      color: PROVENANCE_STYLE[provenance].color,
      dash: PROVENANCE_STYLE[provenance].dash,
      shape: variant === "bar" ? "box" : "line",
      fillOpacity: PROVENANCE_STYLE[provenance].fillOpacity,
    }),
  );
  const badges = present.filter(isProjectedProvenance).map((provenance) => provenanceLabels[provenance]);
  const axisText = currency ?? unit ?? "";
  const tickOf = (value: string | number) => ticks[Number(value)] ?? "";
  const valueTick = (value: number) => formatCompact(value, locale);
  const showSolidDots = rows.length <= MAX_POINTS_WITH_DOTS;

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      badges={badges}
      isEmpty={present.length === 0}
      emptyLabel={emptyLabel}
      height={plotHeight}
      legend={legend}
      className={className}
    >
      <ChartCanvas ariaLabel={ariaLabel} height={plotHeight}>
        {variant === "bar" ? (
          <BarChart data={rows} margin={CHART_MARGIN}>
            <CartesianGrid stroke={chartColors.grid} vertical={false} />
            <XAxis
              dataKey="key"
              tickFormatter={tickOf}
              tick={AXIS_TICK}
              axisLine={AXIS_LINE}
              tickLine={false}
              interval="preserveStartEnd"
              minTickGap={16}
            />
            <YAxis
              tickFormatter={valueTick}
              tick={AXIS_TICK}
              axisLine={false}
              tickLine={false}
              width={64}
              label={axisTitle(axisText)}
            />
            <Tooltip
              content={<ChartTooltip />}
              cursor={{ fill: chartColors.cursorFill }}
              isAnimationActive={animate}
              wrapperStyle={TOOLTIP_WRAPPER_STYLE}
            />
            <Bar dataKey="value" name={seriesLabel} radius={BAR_RADIUS} maxBarSize={40} isAnimationActive={animate}>
              {rows.map((row) => {
                const style = PROVENANCE_STYLE[row.provenance];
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
        ) : (
          <LineChart data={rows} margin={CHART_MARGIN}>
            <CartesianGrid stroke={chartColors.grid} vertical={false} />
            <XAxis
              dataKey="key"
              tickFormatter={tickOf}
              tick={AXIS_TICK}
              axisLine={AXIS_LINE}
              tickLine={false}
              interval="preserveStartEnd"
              minTickGap={16}
            />
            <YAxis
              tickFormatter={valueTick}
              tick={AXIS_TICK}
              axisLine={false}
              tickLine={false}
              width={64}
              label={axisTitle(axisText)}
            />
            <Tooltip
              content={<ChartTooltip />}
              cursor={{ stroke: chartColors.cursorLine, strokeWidth: 1 }}
              isAnimationActive={animate}
              wrapperStyle={TOOLTIP_WRAPPER_STYLE}
            />
            {present.map((provenance) => {
              const style = PROVENANCE_STYLE[provenance];
              const dot = isProjectedProvenance(provenance)
                ? { r: 3, fill: chartColors.surface, stroke: style.color, strokeWidth: 1.5, strokeDasharray: "none" }
                : showSolidDots
                  ? { r: 2.5, fill: style.color, stroke: "none" }
                  : false;
              return (
                <Line
                  key={provenance}
                  type="linear"
                  dataKey={provenance}
                  name={`${seriesLabel} · ${provenanceLabels[provenance]}`}
                  stroke={style.color}
                  strokeOpacity={style.strokeOpacity}
                  strokeWidth={2}
                  strokeDasharray={style.dash}
                  connectNulls={false}
                  dot={dot}
                  activeDot={{ r: 4, fill: style.color, stroke: chartColors.surface, strokeWidth: 2 }}
                  isAnimationActive={animate}
                />
              );
            })}
          </LineChart>
        )}
      </ChartCanvas>
    </ChartFrame>
  );
}
