"use client";

/**
 * ENERGIAVIVA AI - AlgorithmComparison (task 2.5; Req 5.2, 5.3, 8.1, 14.2).
 *
 * Grouped bars with the normalised score (dimensionless, 0-1) of each method
 * (z-score, IQR, Isolation Forest, the fused EHDE score...) at each category:
 * a reading index, a reading time or a Finding. Categories where the methods
 * disagree are highlighted with an amber band and named in the tooltip. A
 * missing score is shown as "—", never as 0. The EHDE contract is still open
 * (tasks 3.x), so the data shape is generic: the discovery page maps
 * `method_comparison`, `disagreement` and `contributing_factors` onto it.
 */

import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceArea, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts";
import { ChartCanvas, ChartFrame, ChartTooltip, type LegendItem, type TooltipInfo } from "./ChartFrame";
import {
  AXIS_LINE,
  AXIS_TICK,
  BAR_RADIUS,
  CHART_MARGIN,
  DEFAULT_CHART_HEIGHT,
  DEFAULT_CHART_LOCALE,
  TOOLTIP_WRAPPER_STYLE,
  axisTitle,
  chartColors,
  formatNumber,
  formatX,
  isFiniteNumber,
  isoSpanMs,
  resolveHeight,
  seriesColor,
  type ChartBaseProps,
} from "./theme";
import { usePrefersReducedMotion } from "./useReducedMotion";

const SCORE_TICKS = [0, 0.25, 0.5, 0.75, 1];

/** One compared method. */
export interface AlgorithmMethod {
  /** Key of the method in `AlgorithmScorePoint.scores`, e.g. "zscore", "iqr", "isolation_forest" or "ehde". */
  key: string;
  /** Visible name (i18n). */
  label: string;
  /** Bar colour; defaults to the shared categorical palette. */
  color?: string;
}

/** Scores of every method at one category. */
export interface AlgorithmScorePoint {
  /** Category: 0-based reading index (count), ISO 8601 time of the reading, or a label such as a Finding name. */
  x: string | number;
  /**
   * Normalised score of each method, dimensionless in [0, 1] (Req 8.1), keyed
   * by `AlgorithmMethod.key`. Missing, null or non-finite: the method gave no
   * score there, shown as "—".
   */
  scores: Readonly<Partial<Record<string, number | null>>>;
  /** True when the methods disagree at this category, e.g. the reading is in the symmetric difference of the flagged sets (Req 5.3). */
  disagreement?: boolean;
}

/** Optional decision threshold; a drawn threshold always has its visible label. */
export type AlgorithmThresholdProps =
  | { threshold?: undefined; thresholdLabel?: undefined }
  | {
      /** Normalised threshold drawn as a dashed line, dimensionless in [0, 1]. */
      threshold: number;
      /** Legend text of the threshold line (i18n). */
      thresholdLabel: string;
    };

/** Props of `AlgorithmComparison`. */
export type AlgorithmComparisonProps = ChartBaseProps &
  AlgorithmThresholdProps & {
    /** Categories in display order. */
    data: readonly AlgorithmScorePoint[];
    /** Compared methods, in bar order. */
    methods: readonly AlgorithmMethod[];
    /** Legend and tooltip text of the disagreement highlight, e.g. "Desacuerdo entre métodos" (i18n). */
    disagreementLabel: string;
    /** Title of the score axis, e.g. "Puntuación normalizada (0–1)" (i18n). */
    scoreLabel?: string;
  };

type AlgorithmRow = Record<string, unknown> & { key: string; tooltip: TooltipInfo };

/** Normalised score of each method, with the categories where the methods disagree. */
export default function AlgorithmComparison({
  data,
  methods,
  disagreementLabel,
  scoreLabel,
  threshold,
  thresholdLabel,
  ariaLabel,
  emptyLabel,
  title,
  subtitle,
  locale = DEFAULT_CHART_LOCALE,
  height,
  className,
}: AlgorithmComparisonProps) {
  const animate = !usePrefersReducedMotion();
  const plotHeight = resolveHeight(height, DEFAULT_CHART_HEIGHT);
  const methodColors = methods.map((method, index) => method.color ?? seriesColor(index));

  const { rows, ticks, disagreementKeys, hasScores } = useMemo(() => {
    const spanMs = isoSpanMs(data.map((point) => point.x));
    const tickTexts: string[] = [];
    const disagreements: string[] = [];
    const chartRows = data.map((point, index): AlgorithmRow => {
      const key = String(index);
      tickTexts.push(formatX(point.x, locale, "tick", spanMs));
      const disagreement = point.disagreement === true;
      if (disagreement) disagreements.push(key);
      const row: AlgorithmRow = {
        key,
        tooltip: {
          title: formatX(point.x, locale, "full", spanMs),
          lines: [],
          notes: disagreement ? [disagreementLabel] : undefined,
        },
      };
      methods.forEach((method, methodIndex) => {
        const raw = point.scores[method.key];
        const score = isFiniteNumber(raw) ? raw : null;
        row[`m${methodIndex}`] = score;
        row.tooltip.lines.push({
          label: method.label,
          value: formatNumber(score, locale, 2),
          color: method.color ?? seriesColor(methodIndex),
        });
      });
      return row;
    });
    const anyScore = data.some((point) => methods.some((method) => isFiniteNumber(point.scores[method.key])));
    return { rows: chartRows, ticks: tickTexts, disagreementKeys: disagreements, hasScores: anyScore };
  }, [data, methods, locale, disagreementLabel]);

  const hasThreshold = isFiniteNumber(threshold);
  const legend: LegendItem[] = methods.map(
    (method, index): LegendItem => ({ label: method.label, color: methodColors[index], shape: "box", fillOpacity: 0.9 }),
  );
  if (disagreementKeys.length > 0) {
    legend.push({ label: disagreementLabel, color: chartColors.disagreement, shape: "band", fillOpacity: 0.2 });
  }
  if (hasThreshold && thresholdLabel) {
    legend.push({ label: thresholdLabel, color: chartColors.reference, shape: "line", dash: "4 4" });
  }
  const tickOf = (value: string | number) => ticks[Number(value)] ?? "";
  const scoreTick = (value: number) => formatNumber(value, locale, 2);

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      isEmpty={methods.length === 0 || !hasScores}
      emptyLabel={emptyLabel}
      height={plotHeight}
      legend={legend}
      className={className}
    >
      <ChartCanvas ariaLabel={ariaLabel} height={plotHeight}>
        <BarChart data={rows} margin={CHART_MARGIN} barGap={2} barCategoryGap="20%">
          <CartesianGrid stroke={chartColors.grid} vertical={false} />
          <XAxis
            dataKey="key"
            tickFormatter={tickOf}
            tick={AXIS_TICK}
            axisLine={AXIS_LINE}
            tickLine={false}
            interval="preserveStartEnd"
            minTickGap={12}
          />
          <YAxis
            domain={[0, 1]}
            ticks={SCORE_TICKS}
            tickFormatter={scoreTick}
            tick={AXIS_TICK}
            axisLine={false}
            tickLine={false}
            width={scoreLabel ? 56 : 40}
            label={axisTitle(scoreLabel ?? "")}
          />
          <Tooltip
            content={<ChartTooltip />}
            cursor={{ fill: chartColors.cursorFill }}
            isAnimationActive={animate}
            wrapperStyle={TOOLTIP_WRAPPER_STYLE}
          />
          {disagreementKeys.map((key) => (
            <ReferenceArea
              key={`disagreement-${key}`}
              x1={key}
              x2={key}
              fill={chartColors.disagreement}
              fillOpacity={0.12}
              stroke={chartColors.disagreement}
              strokeOpacity={0.5}
              strokeDasharray="3 3"
            />
          ))}
          {hasThreshold ? (
            <ReferenceLine
              y={threshold}
              stroke={chartColors.reference}
              strokeDasharray="4 4"
              strokeWidth={1.5}
              ifOverflow="extendDomain"
            />
          ) : null}
          {methods.map((method, index) => (
            <Bar
              key={method.key}
              dataKey={`m${index}`}
              name={method.label}
              fill={methodColors[index]}
              fillOpacity={0.9}
              radius={BAR_RADIUS}
              maxBarSize={28}
              isAnimationActive={animate}
            />
          ))}
        </BarChart>
      </ChartCanvas>
    </ChartFrame>
  );
}
