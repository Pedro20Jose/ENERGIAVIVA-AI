/**
 * ENERGIAVIVA AI - Recharts chart library (V7, task 2.5).
 *
 * Every chart is a Client Component ("use client") with serialisable props,
 * a role="img" plot area with the `ariaLabel` received through props, its own
 * empty state (`emptyLabel`), tooltips with units, the provenance encoding of
 * `theme.ts` and animations switched off under `prefers-reduced-motion`.
 *
 * Usage: `import { ConsumptionChart, readingsToSeries } from "@/components/charts";`
 */

export { default as ConsumptionChart } from "./ConsumptionChart";
export type { ConsumptionChartProps } from "./ConsumptionChart";

export { default as EquipmentBreakdown } from "./EquipmentBreakdown";
export type { BreakdownItem, BreakdownProvenanceProps, EquipmentBreakdownProps } from "./EquipmentBreakdown";

export { default as AnomalyMarker } from "./AnomalyMarker";
export type { AnomalyMarkerProps, FindingMarker } from "./AnomalyMarker";

export { default as ScenarioComparison } from "./ScenarioComparison";
export type { ScenarioComparisonLabels, ScenarioComparisonProps, ScenarioMetric } from "./ScenarioComparison";

export { default as AlgorithmComparison } from "./AlgorithmComparison";
export type {
  AlgorithmComparisonProps,
  AlgorithmMethod,
  AlgorithmScorePoint,
  AlgorithmThresholdProps,
} from "./AlgorithmComparison";

export { default as BaselineRange } from "./BaselineRange";
export type { BaselineBand, BaselineRangeLabels, BaselineRangeProps } from "./BaselineRange";

export {
  PROVENANCE_ORDER,
  PROVENANCE_STYLE,
  SERIES_COLORS,
  SEVERITY_COLORS,
  UNITS,
  chartLocale,
  provenanceOfReading,
  readingsToSeries,
} from "./theme";
export type {
  ChartBaseProps,
  PlotPoint,
  Provenance,
  ProvenanceLabels,
  ProvenanceStyle,
  SeriesPoint,
  ValueUnitProps,
} from "./theme";
