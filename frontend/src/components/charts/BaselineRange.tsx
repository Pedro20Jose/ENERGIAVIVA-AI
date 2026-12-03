"use client";

/**
 * ENERGIAVIVA AI - BaselineRange (task 2.5; Req 4.3, 14.2).
 *
 * Observed series against the behaviour baseline of the equipment: the
 * expected band (expected low to expected high) as a translucent petrol-blue
 * area and the baseline centre as a thin neutral line. Readings outside the
 * band get an amber dot. The baseline comes from the Statistics_Module
 * (`baseline()`: center, expected_low, expected_high). When it is missing or
 * invalid (non-finite, or low above high), the band is not drawn and the
 * optional `labels.unavailable` text says so; it is never estimated here.
 */

import { useMemo } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartCanvas, ChartFrame, ChartTooltip, type LegendItem, type TooltipInfo, type TooltipLine } from "./ChartFrame";
import {
  AXIS_LINE,
  AXIS_TICK,
  CHART_MARGIN,
  DEFAULT_CHART_HEIGHT,
  DEFAULT_CHART_LOCALE,
  PROVENANCE_STYLE,
  TOOLTIP_WRAPPER_STYLE,
  axisTitle,
  chartColors,
  formatCompact,
  formatNumber,
  formatQuantity,
  formatX,
  isFiniteNumber,
  isoSpanMs,
  resolveHeight,
  type ChartBaseProps,
  type PlotPoint,
} from "./theme";
import { usePrefersReducedMotion } from "./useReducedMotion";

/** Up to this many points, the series also draws one dot per point. */
const MAX_POINTS_WITH_DOTS = 60;
/** The compared series is observed data. */
const SERIES_STYLE = PROVENANCE_STYLE.measured;

/** Behaviour baseline of one equipment, in the chart unit. */
export interface BaselineBand {
  /** Expected central value (e.g. the median of the history); null when it cannot be estimated. */
  center: number | null;
  /** Lower bound of the expected range; null when it cannot be estimated. */
  expectedLow: number | null;
  /** Upper bound of the expected range; null when it cannot be estimated. */
  expectedHigh: number | null;
}

/** Visible texts of `BaselineRange` (i18n). */
export interface BaselineRangeLabels {
  /** Observed series, e.g. "Potencia medida". */
  series: string;
  /** Baseline centre line, e.g. "Línea base (mediana)". */
  center: string;
  /** Expected band, e.g. "Rango esperado". */
  band: string;
  /** Readings outside the band, e.g. "Fuera del rango esperado". */
  outside: string;
  /** Note shown when no valid baseline is available, e.g. "Línea base no disponible: datos insuficientes". */
  unavailable?: string;
}

/** Props of `BaselineRange`. */
export interface BaselineRangeProps extends ChartBaseProps {
  /** Observed series in display order. */
  data: readonly PlotPoint[];
  /** Baseline of the equipment; null when the backend did not provide one. */
  baseline: BaselineBand | null;
  /** Unit symbol of `y` and of the baseline, e.g. "W" or "kWh". */
  unit: string;
  labels: BaselineRangeLabels;
}

interface BaselineRow {
  key: string;
  value: number | null;
  tooltip: TooltipInfo;
}

interface OutsideDot {
  key: string;
  value: number;
}

/** Observed series with its expected band and baseline centre. */
export default function BaselineRange({
  data,
  baseline,
  unit,
  labels,
  ariaLabel,
  emptyLabel,
  title,
  subtitle,
  locale = DEFAULT_CHART_LOCALE,
  height,
  className,
}: BaselineRangeProps) {
  const animate = !usePrefersReducedMotion();
  const plotHeight = resolveHeight(height, DEFAULT_CHART_HEIGHT);

  const low = baseline?.expectedLow;
  const high = baseline?.expectedHigh;
  const band = isFiniteNumber(low) && isFiniteNumber(high) && low <= high ? { low, high } : null;
  const centerValue = baseline?.center;
  const center = isFiniteNumber(centerValue) ? centerValue : null;
  const bandLow = band?.low ?? null;
  const bandHigh = band?.high ?? null;

  const { rows, ticks, outside, hasValues } = useMemo(() => {
    const spanMs = isoSpanMs(data.map((point) => point.x));
    const tickTexts: string[] = [];
    const outsideDots: OutsideDot[] = [];
    const chartRows = data.map((point, index): BaselineRow => {
      const value = isFiniteNumber(point.y) ? point.y : null;
      const key = String(index);
      tickTexts.push(formatX(point.x, locale, "tick", spanMs));
      const isOutside =
        value !== null && bandLow !== null && bandHigh !== null && (value < bandLow || value > bandHigh);
      if (isOutside && value !== null) outsideDots.push({ key, value });
      const lines: TooltipLine[] = [
        { label: labels.series, value: formatQuantity(value, unit, locale), color: SERIES_STYLE.color },
      ];
      if (bandLow !== null && bandHigh !== null) {
        lines.push({
          label: labels.band,
          value: `${formatNumber(bandLow, locale)} – ${formatQuantity(bandHigh, unit, locale)}`,
          color: chartColors.band,
        });
      }
      if (center !== null) {
        lines.push({ label: labels.center, value: formatQuantity(center, unit, locale), color: chartColors.baseline });
      }
      return {
        key,
        value,
        tooltip: {
          title: formatX(point.x, locale, "full", spanMs),
          lines,
          notes: isOutside ? [labels.outside] : undefined,
        },
      };
    });
    return {
      rows: chartRows,
      ticks: tickTexts,
      outside: outsideDots,
      hasValues: chartRows.some((row) => row.value !== null),
    };
  }, [data, unit, locale, labels, bandLow, bandHigh, center]);

  const legend: LegendItem[] = [{ label: labels.series, color: SERIES_STYLE.color, shape: "line" }];
  if (band) legend.push({ label: labels.band, color: chartColors.band, shape: "band", fillOpacity: 0.25 });
  if (center !== null) legend.push({ label: labels.center, color: chartColors.baseline, shape: "line" });
  if (outside.length > 0) legend.push({ label: labels.outside, color: chartColors.marker, shape: "dot" });
  const footer =
    !band && center === null && labels.unavailable ? (
      <p className="mt-2 text-xs" style={{ color: chartColors.note }}>
        {labels.unavailable}
      </p>
    ) : null;
  const tickOf = (value: string | number) => ticks[Number(value)] ?? "";
  const valueTick = (value: number) => formatCompact(value, locale);

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      isEmpty={!hasValues}
      emptyLabel={emptyLabel}
      height={plotHeight}
      legend={legend}
      footer={footer}
      className={className}
    >
      <ChartCanvas ariaLabel={ariaLabel} height={plotHeight}>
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
            label={axisTitle(unit)}
          />
          <Tooltip
            content={<ChartTooltip />}
            cursor={{ stroke: chartColors.cursorLine, strokeWidth: 1 }}
            isAnimationActive={animate}
            wrapperStyle={TOOLTIP_WRAPPER_STYLE}
          />
          {band ? (
            <ReferenceArea
              y1={band.low}
              y2={band.high}
              fill={chartColors.band}
              fillOpacity={0.14}
              stroke={chartColors.band}
              strokeOpacity={0.35}
              ifOverflow="extendDomain"
            />
          ) : null}
          {center !== null ? (
            <ReferenceLine y={center} stroke={chartColors.baseline} strokeWidth={1.5} ifOverflow="extendDomain" />
          ) : null}
          <Line
            type="linear"
            dataKey="value"
            name={labels.series}
            stroke={SERIES_STYLE.color}
            strokeWidth={2}
            connectNulls={false}
            dot={rows.length <= MAX_POINTS_WITH_DOTS ? { r: 2.5, fill: SERIES_STYLE.color, stroke: "none" } : false}
            activeDot={{ r: 4, fill: SERIES_STYLE.color, stroke: chartColors.surface, strokeWidth: 2 }}
            isAnimationActive={animate}
          />
          {outside.map((dot) => (
            <ReferenceDot
              key={`outside-${dot.key}`}
              x={dot.key}
              y={dot.value}
              r={4.5}
              fill={chartColors.marker}
              stroke={chartColors.surface}
              strokeWidth={1.5}
              isFront
              ifOverflow="extendDomain"
            />
          ))}
        </LineChart>
      </ChartCanvas>
    </ChartFrame>
  );
}
