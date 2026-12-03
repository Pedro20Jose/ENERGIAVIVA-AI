"use client";

/**
 * ENERGIAVIVA AI - AnomalyMarker (task 2.5; Req 10.5, 14.2).
 *
 * Observed series (e.g. Measured_Power in W) with a marker on every reading
 * flagged by the Anomaly_Detector or by an EHDE Finding. `markers` accepts the
 * `anomalies` of an `AnomalyDetectionResponse` as they arrive (`index` is the
 * position in `data`, the same series that was analysed). Each marker is
 * labelled with `markerLabel`, which must present it as a pattern that
 * requires technical review, never as a confirmed fault (Req 10.5). Markers on
 * missing values or outside the series are skipped, never placed on invented
 * values.
 */

import { useMemo } from "react";
import { CartesianGrid, Line, LineChart, ReferenceDot, Tooltip, XAxis, YAxis } from "recharts";
import type { AnomalySeverity, Classification } from "@/lib/types";
import { ChartCanvas, ChartFrame, ChartTooltip, type LegendItem, type TooltipInfo } from "./ChartFrame";
import {
  AXIS_LINE,
  AXIS_TICK,
  CHART_MARGIN,
  DEFAULT_CHART_HEIGHT,
  DEFAULT_CHART_LOCALE,
  PROVENANCE_STYLE,
  SEVERITY_COLORS,
  TOOLTIP_WRAPPER_STYLE,
  axisTitle,
  chartColors,
  formatCompact,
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
const SEVERITY_ORDER: readonly AnomalySeverity[] = ["low", "medium", "high"];
const SEVERITY_RANK: Readonly<Record<AnomalySeverity, number>> = { low: 1, medium: 2, high: 3 };
/** The analysed series is observed data (Measured_Power in the EHDE and the Anomaly_Detector). */
const SERIES_STYLE = PROVENANCE_STYLE.measured;

/** One flagged reading. `DetectedAnomaly` objects fit this shape as they are. */
export interface FindingMarker {
  /** 0-based position of the flagged reading in `data` (same convention as `DetectedAnomaly.index`). No unit. */
  index: number;
  /** Severity assigned by the Anomaly_Detector. No unit. */
  severity?: AnomalySeverity;
  /** EHDE classification when the marker comes from a Finding. No unit. */
  classification?: Classification;
  /** Short explanation shown in the tooltip, e.g. `DetectedAnomaly.description`. Text, no unit. */
  description?: string;
}

/** Props of `AnomalyMarker`. */
export interface AnomalyMarkerProps extends ChartBaseProps {
  /** Analysed series in display order (the same order as the analysed readings). */
  data: readonly PlotPoint[];
  /** Flagged readings; several markers on the same index are merged (highest severity wins). */
  markers: readonly FindingMarker[];
  /** Unit symbol of `y`, e.g. "W" or "kWh". */
  unit: string;
  /** Name of the series, e.g. "Potencia medida" (i18n). */
  seriesLabel: string;
  /** Legend and tooltip text of the markers, e.g. "Patrón que requiere revisión técnica" (i18n, Req 10.5). */
  markerLabel: string;
  /** Severity names (i18n). When given, markers are coloured by severity and the legend lists each one. */
  severityLabels?: Readonly<Record<AnomalySeverity, string>>;
  /** Classification names (i18n) shown in the tooltip; classifications without a name are not shown. */
  classificationLabels?: Readonly<Partial<Record<Classification, string>>>;
}

interface MarkerGroup {
  severity: AnomalySeverity | null;
  classifications: Classification[];
  descriptions: string[];
}

interface MarkerRow {
  key: string;
  value: number | null;
  tooltip: TooltipInfo;
}

interface MarkerDot {
  key: string;
  value: number;
  color: string;
}

function isSeverity(value: unknown): value is AnomalySeverity {
  return value === "low" || value === "medium" || value === "high";
}

/** Series with markers on the readings flagged as patterns to review. */
export default function AnomalyMarker({
  data,
  markers,
  unit,
  seriesLabel,
  markerLabel,
  severityLabels,
  classificationLabels,
  ariaLabel,
  emptyLabel,
  title,
  subtitle,
  locale = DEFAULT_CHART_LOCALE,
  height,
  className,
}: AnomalyMarkerProps) {
  const animate = !usePrefersReducedMotion();
  const plotHeight = resolveHeight(height, DEFAULT_CHART_HEIGHT);

  const { rows, ticks, dots, severities, hasValues } = useMemo(() => {
    const groups = new Map<number, MarkerGroup>();
    for (const marker of markers) {
      const { index } = marker;
      if (!Number.isInteger(index) || index < 0 || index >= data.length) continue;
      const group: MarkerGroup = groups.get(index) ?? { severity: null, classifications: [], descriptions: [] };
      if (
        isSeverity(marker.severity) &&
        (group.severity === null || SEVERITY_RANK[marker.severity] > SEVERITY_RANK[group.severity])
      ) {
        group.severity = marker.severity;
      }
      if (marker.classification && !group.classifications.includes(marker.classification)) {
        group.classifications.push(marker.classification);
      }
      const description = typeof marker.description === "string" ? marker.description.trim() : "";
      if (description && !group.descriptions.includes(description)) {
        group.descriptions.push(description);
      }
      groups.set(index, group);
    }

    const spanMs = isoSpanMs(data.map((point) => point.x));
    const tickTexts: string[] = [];
    const markerDots: MarkerDot[] = [];
    const markedSeverities = new Set<AnomalySeverity | null>();
    const chartRows = data.map((point, index): MarkerRow => {
      const value = isFiniteNumber(point.y) ? point.y : null;
      const key = String(index);
      tickTexts.push(formatX(point.x, locale, "tick", spanMs));
      const notes: string[] = [];
      const group = value !== null ? groups.get(index) : undefined;
      if (value !== null && group) {
        markerDots.push({
          key,
          value,
          color: severityLabels && group.severity ? SEVERITY_COLORS[group.severity] : chartColors.marker,
        });
        markedSeverities.add(severityLabels ? group.severity : null);
        notes.push(markerLabel);
        if (severityLabels && group.severity) notes.push(severityLabels[group.severity]);
        for (const classification of group.classifications) {
          const label = classificationLabels?.[classification];
          if (label) notes.push(label);
        }
        notes.push(...group.descriptions);
      }
      return {
        key,
        value,
        tooltip: {
          title: formatX(point.x, locale, "full", spanMs),
          lines: [
            {
              label: seriesLabel,
              value: formatQuantity(value, unit, locale),
              color: SERIES_STYLE.color,
            },
          ],
          notes: notes.length > 0 ? notes : undefined,
        },
      };
    });
    return {
      rows: chartRows,
      ticks: tickTexts,
      dots: markerDots,
      severities: Array.from(markedSeverities),
      hasValues: chartRows.some((row) => row.value !== null),
    };
  }, [data, markers, unit, locale, seriesLabel, markerLabel, severityLabels, classificationLabels]);

  const legend: LegendItem[] = [{ label: seriesLabel, color: SERIES_STYLE.color, shape: "line" }];
  if (severityLabels) {
    for (const severity of SEVERITY_ORDER) {
      if (severities.includes(severity)) {
        legend.push({
          label: `${markerLabel} · ${severityLabels[severity]}`,
          color: SEVERITY_COLORS[severity],
          shape: "dot",
        });
      }
    }
  }
  if (severities.includes(null)) {
    legend.push({ label: markerLabel, color: chartColors.marker, shape: "dot" });
  }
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
          <Line
            type="linear"
            dataKey="value"
            name={seriesLabel}
            stroke={SERIES_STYLE.color}
            strokeWidth={2}
            connectNulls={false}
            dot={rows.length <= MAX_POINTS_WITH_DOTS ? { r: 2.5, fill: SERIES_STYLE.color, stroke: "none" } : false}
            activeDot={{ r: 4, fill: SERIES_STYLE.color, stroke: chartColors.surface, strokeWidth: 2 }}
            isAnimationActive={animate}
          />
          {dots.map((dot) => (
            <ReferenceDot
              key={`marker-${dot.key}`}
              x={dot.key}
              y={dot.value}
              r={5.5}
              fill={dot.color}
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
