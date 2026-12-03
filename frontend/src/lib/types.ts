/**
 * ENERGIAVIVA AI - Frontend Type Definitions (V7)
 *
 * Two families of types live here:
 * - Domain models (camelCase) that the Storage_Layer persists in localStorage.
 *   Fields added in V7 are optional, so records saved earlier and the existing
 *   pages keep type-checking.
 * - API contracts (snake_case) that mirror the backend Pydantic schemas field
 *   by field. Where the backend schema does not exist yet, the section header
 *   names the task that must confirm it.
 *
 * Every field documents its unit; "no unit" marks identifiers, text, flags and
 * enumerations. Fields typed with another interface take the units documented
 * in that interface.
 */

/** UI language for i18n support. */
export type Language = "es" | "en";

// ============================================================================
// Domain models (localStorage)
// ============================================================================

/** Origin of a stored reading. */
export type DataSource = "manual" | "csv" | "simulated" | "estimated" | "demo";

/** Operating regime/state the user declares for a reading (Context_Module, Req 7.1). No unit. */
export type OperatingState =
  | "normal"
  | "startup"
  | "partial_load"
  | "full_load"
  | "standby"
  | "maintenance"
  /** Declared extra shift (demo dataset, `OperatingStateCode` of demo_generator.py). */
  | "extra_shift"
  /** Declared high load (demo dataset, `OperatingStateCode` of demo_generator.py). */
  | "high_load";

/**
 * Where the tariff or emission factor of a calculation came from (Req 3.6):
 * the installation, the user's default in settings, or the built-in example.
 * Same values as `ValueSource` in storage.ts. No unit.
 */
export type ReferenceValueSource = "installation" | "settings" | "example";

/** Installation category (Req 3.1). */
export type InstallationType = "residential" | "commercial" | "industrial";

/** Installation: a physical site that groups equipment. */
export interface Installation {
  /** Unique identifier. No unit. */
  id: string;
  /** Display name. Text, no unit. */
  name: string;
  /** City or site description. Text, no unit. */
  location: string;
  /** Installation category. No unit. */
  type?: InstallationType;
  /**
   * Electricity tariff, USD/kWh (> 0). When missing, the UI uses the
   * Example_Value from settings and labels it as an editable example (Req 3.6).
   */
  tariff?: number;
  /**
   * Grid emission factor, kg CO2/kWh (>= 0). When missing, the UI uses the
   * Example_Value from settings and labels it as an editable example (Req 3.6).
   */
  carbonFactor?: number;
  /** Creation time, ISO 8601. */
  createdAt: string;
  /** Last update time, ISO 8601. */
  updatedAt: string;
  /** Whether the installation is active. Boolean, no unit. */
  active: boolean;
}

/**
 * Operating schedule declared by the user (not measured), in the local time of
 * the installation. Same rules as `DeclaredSchedule` in
 * backend/app/models/schemas_ehde.py; the EHDE request sends it as
 * `EquipmentContext.declared_schedule` with the snake_case names `start_hour`,
 * `end_hour` and `days`.
 */
export interface DeclaredSchedule {
  /** Start time, decimal hours in [0, 24) (8.5 = 08:30). */
  startHour: number;
  /**
   * End time, decimal hours in (0, 24] (24 = midnight at the end of the day).
   * It must differ from `startHour`; when it is lower, the schedule crosses
   * midnight (22 → 6). 0 → 24 is continuous operation.
   */
  endHour: number;
  /**
   * Operating days, 0 = Monday … 6 = Sunday (Python `datetime.weekday()`): 1 to
   * 7 distinct integers. Missing means every day. No unit.
   */
  days?: number[];
}

/** Equipment: a device registered within an installation. */
export interface Equipment {
  /** Unique identifier. No unit. */
  id: string;
  /** Owning installation (`Installation.id`). No unit. */
  installationId: string;
  /** Display name. Text, no unit. */
  name: string;
  /**
   * Equipment type. Free text, no unit. Suggested values: motor, pump,
   * compressor, refrigeration, hvac, lighting, other. It stays a `string` so
   * existing records (for example "compresor") remain valid.
   */
  type: string;
  /**
   * Nominal_Power (nameplate rating), W (> 0). The existing name is kept: this
   * field is the semantic alias of the nominal power, distinct from the
   * Measured_Power `EnergyReading.powerW` (Req 3.5).
   */
  powerRating: number;
  /** Manufacturer serial number. Text, no unit. */
  serialNumber: string;
  /** Expected operation (load) factor, dimensionless fraction in [0, 1]. */
  operationFactor?: number;
  /** Declared operating schedule (Context_Module, Req 7.1); missing when none was declared. */
  declaredSchedule?: DeclaredSchedule;
  /** Creation time, ISO 8601. */
  createdAt: string;
  /** Last update time, ISO 8601. */
  updatedAt: string;
  /** Whether the equipment is active. Boolean, no unit. */
  active: boolean;
}

/**
 * EnergyReading: one consumption measurement of one equipment. It keeps the
 * Measured_Power (`powerW`), the Active_Power (`activePowerW`) and the energy
 * (`energyKwh`) apart from the nominal power `Equipment.powerRating` (Req 3.5).
 */
export interface EnergyReading {
  /** Unique identifier. No unit. */
  id: string;
  /** Measured equipment (`Equipment.id`). No unit. */
  equipmentId: string;
  /** Installation of that equipment, stored for referential integrity (Req 19.5). No unit. */
  installationId?: string;
  /** Measurement time, ISO 8601. */
  timestamp: string;
  /** Measured_Power during the reading, W (> 0). */
  powerW: number;
  /** Duration of the reading, h (> 0). */
  durationH: number;
  /** Calculated_Data: energy returned by the backend Calculation_Engine, kWh (Req 3.8). */
  energyKwh: number;
  /**
   * Cost returned by the backend Calculation_Engine, in `currency` (records
   * without `currency` are USD). "Usd" in the name is historical.
   */
  costUsd: number;
  /** Emissions returned by the backend Calculation_Engine, kg CO2. */
  carbonKgCo2: number;
  /** Active_Power, W. Together with `apparentPowerVA` it enables the power factor (Req 6.2). */
  activePowerW?: number;
  /** Apparent power, VA. */
  apparentPowerVA?: number;
  /** Peak power within the reading, W (> 0). Sent to the EHDE as `peak_power_w`. */
  peakPowerW?: number;
  /** Current, A. Together with `resistanceOhm` it enables the Joule losses (Req 6.3). */
  currentA?: number;
  /** Conductor resistance, Ω. */
  resistanceOhm?: number;
  /** Useful output power, W. It enables the efficiency (Req 6.4). */
  usefulOutputW?: number;
  /**
   * Power factor returned by the backend from `activePowerW` / `apparentPowerVA`,
   * dimensionless in [0, 1]. Present only when both inputs exist (Req 6.2, 6.5).
   */
  powerFactor?: number;
  /**
   * Joule losses returned by the backend from `currentA`² × `resistanceOhm`, W.
   * Present only when both inputs exist (Req 6.3, 6.5).
   */
  jouleLossesW?: number;
  /** Operating regime/state declared by the user (Req 7.1). No unit. */
  operatingState?: OperatingState;
  /**
   * Load level declared by the user, % of the equipment capacity (Req 7.1):
   * [0, 100] from the form; demo readings may reach 200 (declared high load,
   * the EHDE `load_level` fraction goes up to 2).
   */
  loadLevelPct?: number;
  /** Notes from the user. Text, no unit. */
  notes?: string;
  /** Currency of `costUsd` and `tariffPerKwh` when the reading was calculated, ISO 4217 code. */
  currency?: string;
  /** Tariff sent to the backend for `costUsd`, `currency` per kWh (> 0). */
  tariffPerKwh?: number;
  /** Origin of `tariffPerKwh`; "example" must be labelled as an example value (Req 3.6). */
  tariffSource?: ReferenceValueSource;
  /** Emission factor sent to the backend for `carbonKgCo2`, kg CO2/kWh (>= 0). */
  carbonFactorKgPerKwh?: number;
  /** Origin of `carbonFactorKgPerKwh`; "example" must be labelled as an example value (Req 3.6). */
  carbonFactorSource?: ReferenceValueSource;
  /**
   * Origin of the reading. No unit. Optional so that readings saved before V7
   * and `DEMO_READINGS` stay valid; treat a missing value as unknown. New
   * readings should always set it.
   */
  dataSource?: DataSource;
  /** Creation time, ISO 8601. */
  createdAt: string;
}

/** Detection method of the Anomaly_Detector. */
export type AnomalyMethod = "zscore" | "iqr" | "isolation_forest";

/** Detected anomaly stored locally for review. */
export interface Anomaly {
  /** Unique identifier. No unit. */
  id: string;
  /** Equipment the anomaly belongs to (`Equipment.id`). No unit. */
  equipmentId: string;
  /** Flagged reading (`EnergyReading.id`). No unit. */
  readingId: string;
  /** Detection method. No unit. */
  method: AnomalyMethod;
  /**
   * Method statistic, dimensionless: |z| in standard deviations (zscore),
   * distance beyond the fence in IQR multiples (iqr), or the raw negative
   * `score_samples` value (isolation_forest).
   */
  score: number;
  /**
   * Threshold applied, dimensionless: |z| limit in standard deviations
   * (zscore), IQR multiplier (iqr) or contamination fraction 0.01-0.5
   * (isolation_forest).
   */
  threshold: number;
  /** Whether the reading was flagged. Boolean, no unit. */
  isAnomalous: boolean;
  /** Description of the unusual pattern. Text, no unit. */
  pattern: string;
  /** Detection time, ISO 8601. */
  detectedAt: string;
  /** Time a reviewer confirmed the anomaly, ISO 8601. */
  confirmedAt?: string;
  /** Reviewer notes. Text, no unit. */
  notes?: string;
}

/** Endpoint behind a saved simulation: base plus measures (/scenario) or base against an alternative (/compare). */
export type SimulationMode = "measures" | "alternative";

/**
 * Origin of the base power of a simulation, so observed data stays apart from
 * projections (Req 11.6): the duration-weighted mean of measured readings,
 * the nameplate rating, or a value typed in the form.
 */
export type SimulationPowerSource = "measured_mean" | "nominal" | "manual";

/** Origin of the base operating hours: the declared schedule or a value typed in the form. */
export type SimulationHoursSource = "schedule" | "manual";

/** Origin of a tariff or emission factor: a resolved reference value (Req 3.6) or a value typed in the form. */
export type SimulationReferenceSource = ReferenceValueSource | "manual";

/**
 * A Simulator result saved by the Simulation page in one scope (real or demo),
 * so the Dashboard and the Reports can reuse it without calling the backend.
 * It is self-contained Projected_Data: the exact request, the unchanged
 * backend response, the currency and the origin of every input. The equipment
 * link is informational: the record stays valid after the equipment is deleted.
 */
export interface SavedSimulation {
  /** Unique identifier, "sim-" prefix. No unit. */
  id: string;
  /** Name given by the user. Text, no unit. */
  name: string;
  /** Save time, ISO 8601. */
  createdAt: string;
  /** Endpoint that produced `result`. No unit. */
  mode: SimulationMode;
  /** Equipment whose data built the base; missing for manual entry. No unit. */
  equipmentId?: string;
  /** Equipment name when saved. Text, no unit. */
  equipmentName?: string;
  /** Installation of that equipment. No unit. */
  installationId?: string;
  /** Installation name when saved. Text, no unit. */
  installationName?: string;
  /** Origin of `request.base.power_w`. No unit. */
  powerSource: SimulationPowerSource;
  /** Readings averaged when `powerSource` is "measured_mean", count. */
  readingsCount?: number;
  /** Origin of `request.base.daily_hours`. No unit. */
  hoursSource: SimulationHoursSource;
  /** Currency of every amount in `request` and `result`, ISO 4217. */
  currency: string;
  /** Origin of `request.tariff_usd_kwh`; "example" must be labelled as an example value (Req 3.6). */
  tariffSource: SimulationReferenceSource;
  /** Origin of `request.emission_factor`; "example" must be labelled as an example value (Req 3.6). */
  carbonFactorSource: SimulationReferenceSource;
  /** Body sent: a ScenarioRequest when `mode` is "measures", a ScenarioCompareRequest when it is "alternative". */
  request: ScenarioRequest | ScenarioCompareRequest;
  /** Backend response, unchanged. */
  result: ScenarioResult;
  /** Always "simulated" (Req 11.6). No unit. */
  dataSource: "simulated";
}

// ============================================================================
// API contracts: Calculation_Engine, POST /api/calculations/*
// (backend/app/models/schemas.py)
// ============================================================================

/** Body of POST /api/calculations/energy (`EnergyCalculationRequest`). */
export interface EnergyCalculationRequest {
  /** Power, W (> 0). */
  power_w: number;
  /** Operating time, h (> 0). */
  time_hours: number;
}

/** Response shared by every POST /api/calculations/* endpoint (Req 2.2). */
export interface CalculationResponse {
  /**
   * Numeric result. Its unit depends on the endpoint and is listed in `units`:
   * kWh (energy), USD (cost), kg CO2 (carbon), W (joule-losses),
   * dimensionless (power-factor, load-factor).
   */
  result: number;
  /** Formula with the substituted values. Text, no unit. */
  formula_str: string;
  /** Unit symbol of each variable, e.g. `{ power_w: "W", energy_kwh: "kWh" }`. */
  units: Record<string, string>;
}

/** Response of POST /api/calculations/energy: `result` is the energy in kWh (Req 2.1). */
export type EnergyCalculationResponse = CalculationResponse;

// ============================================================================
// API contracts: Anomaly_Detector, POST /api/anomalies/detect
// (backend/app/models/schemas.py)
// ============================================================================

/** Body of POST /api/anomalies/detect (`AnomalyDetectionRequest`). */
export interface AnomalyDetectionRequest {
  /** Reading series in a single unit (Measured_Power in W in this app); at least 1 value. */
  readings: number[];
  /** Detection method. No unit. The backend defaults to "zscore". */
  method: AnomalyMethod;
  /** |z| threshold for zscore, in standard deviations (> 0); backend default 3.0. The other methods ignore it. */
  threshold?: number;
  /** Expected anomaly fraction for isolation_forest, dimensionless 0.01-0.5; backend default 0.05. */
  contamination?: number;
}

/** Severity assigned by the Anomaly_Detector. */
export type AnomalySeverity = "low" | "medium" | "high";

/** One anomaly of an AnomalyDetectionResponse (backend `Anomaly`). */
export interface DetectedAnomaly {
  /** 0-based position in `readings`. No unit. */
  index: number;
  /** Flagged value, in the unit of `readings` (W in this app). */
  value: number;
  /**
   * Method statistic, dimensionless: |z| in standard deviations (zscore),
   * distance beyond the fence in IQR multiples (iqr), or the raw negative
   * `score_samples` value (isolation_forest).
   */
  score: number;
  /** Severity level. No unit. */
  severity: AnomalySeverity;
  /** Explanation that presents the pattern as requiring technical review. Text, no unit. */
  description: string;
}

/**
 * Response of POST /api/anomalies/detect with exactly the fields the backend
 * returns (Req 2.3). The service-level `warning_code` is not part of the
 * response model, so it is not declared.
 */
export interface AnomalyDetectionResponse {
  /** Anomalies found; empty when there are none. */
  anomalies: DetectedAnomaly[];
  /**
   * Analysis statistics; the keys depend on the method. zscore: mean and std
   * (unit of `readings`), n (count), threshold_applied (standard deviations).
   * iqr: q1, q3, iqr, lower_bound, upper_bound (unit of `readings`), n (count).
   * isolation_forest: n and anomalies_found (counts), contamination (fraction),
   * mean_score (dimensionless). Invalid input adds invalid_values (count).
   */
  statistics: Record<string, unknown>;
  /** Insufficient-data or no-result message, or null. Text, no unit. */
  warning: string | null;
  /** Method used, one of `AnomalyMethod`. No unit. */
  method: string;
}

// ============================================================================
// API contracts: EHDE, POST /api/ehde/analyze
// (backend/app/models/schemas_ehde.py for the request; the response shape is
// the output of app/services/ehde.py analyze(), confirmed in task 6.2).
// The request models forbid unknown keys (HTTP 422): send only these fields
// and omit the optional ones that are missing (never null placeholders).
// ============================================================================

/** Category of a Finding; each Finding has exactly one (Req 8.4). */
export type Classification =
  | "statistical_anomaly"
  | "physical_deviation"
  | "operating_regime_change"
  | "possible_inefficiency"
  | "insufficient_information";

/** Evidence_Level of a Finding (Req 8.5). */
export type EvidenceLevel = "low" | "medium" | "high" | "insufficient";

/** Bilingual text returned by the backend. Text, no unit. */
export interface BilingualText {
  es: string;
  en: string;
}

/** One reading sent to the EHDE (`EhdeReading`). Only the first three fields are required. */
export interface EhdeReading {
  /**
   * Start of the reading, ISO 8601 in the LOCAL time of the installation with
   * its offset (2026-05-01T08:00:00-05:00): the declared schedule is compared
   * with the wall-clock hour. All readings must carry an offset, or none.
   */
  timestamp: string;
  /** Measured_Power, W (>= 0). */
  measured_power_w: number;
  /** Duration of the reading, h (> 0). */
  duration_h: number;
  /** Active_Power, W (>= 0). */
  active_power_w?: number;
  /** Apparent power, VA (> 0). */
  apparent_power_va?: number;
  /** Peak power within the reading, W (> 0). */
  peak_power_w?: number;
  /** Current, A (>= 0). */
  current_a?: number;
  /** Conductor resistance, Ω (>= 0). */
  resistance_ohm?: number;
  /** Useful output power, W (>= 0). */
  useful_output_w?: number;
  /** Declared regime/state, free text 1-64 chars. No unit. */
  operating_state?: string;
  /** Declared load level, FRACTION of the nominal load in [0, 2] (1 = 100 %), not %. */
  load_level?: number;
  /** Ambient temperature, °C in [-100, 100]. */
  ambient_temperature_c?: number;
  /** Maintenance during the reading. Boolean, no unit. */
  maintenance_event?: boolean;
  /** User notes, up to 500 chars. */
  notes?: string;
}

/** Declared schedule sent to the EHDE (`DeclaredSchedule`), local hours. */
export interface EhdeDeclaredSchedule {
  /** Start, decimal hours in [0, 24). */
  start_hour: number;
  /** End, decimal hours in (0, 24], different from the start. */
  end_hour: number;
  /** Operating days, 0 = Monday … 6 = Sunday; missing = every day. */
  days?: number[];
}

/** Equipment data sent to the EHDE (`EquipmentContext`). */
export interface EhdeEquipmentContext {
  /** `Equipment.id`, up to 128 chars. No unit. */
  equipment_id?: string;
  /** Display name, 1-200 chars. */
  name?: string;
  /** Equipment type, free text 1-64 chars. No unit. */
  type: string;
  /** Nominal_Power, W (> 0), taken from `Equipment.powerRating`. */
  nominal_power_w: number;
  /** Expected operation factor, dimensionless fraction in [0, 1]. */
  operation_factor?: number;
  /** Declared schedule; missing when none was declared. */
  declared_schedule?: EhdeDeclaredSchedule;
}

/** Declared event types (`ContextEventType`). */
export type EhdeContextEventType =
  | "maintenance"
  | "schedule_change"
  | "load_change"
  | "production_change"
  | "equipment_change"
  | "ambient_change"
  | "other";

/** Declared event (`ContextEvent`). */
export interface EhdeContextEvent {
  /** Event time, ISO 8601 with the same offset convention as the readings. */
  timestamp: string;
  type: EhdeContextEventType;
  /** Description, 1-500 chars. */
  description?: string;
}

/** Declared operating context (`AnalysisContext`, Req 7.1). */
export interface EhdeAnalysisContext {
  events?: EhdeContextEvent[];
  /** Notes, up to 2000 chars. */
  notes?: string;
}

/**
 * Fusion weight per family (statistical, machine_learning, physical,
 * context), dimensionless and >= 0. Hypotheses, not validated parameters (Req 8.2).
 */
export type EhdeFusionWeights = Record<string, number>;

/** Analysis settings (`AnalysisConfig`); a missing key uses the backend default. */
export interface EhdeAnalysisConfig {
  /** Minimum valid readings, count. */
  min_samples?: number;
  /** |z| threshold, standard deviations (> 0). */
  zscore_threshold?: number;
  /** IQR multiplier (> 0). */
  iqr_multiplier?: number;
  /** Isolation Forest contamination, fraction 0.01-0.5. */
  contamination?: number;
  /** Robust |Z| threshold (> 0). */
  robust_z_threshold?: number;
  /** Allowed excess over Nominal_Power, fraction (0.1 = +10 %) (Req 6.6). */
  over_nominal_limit?: number;
  /** Low-load threshold, fraction of the nominal. */
  low_load_threshold?: number;
  /** Standby threshold, fraction of the nominal. */
  standby_threshold?: number;
  /** Low power factor threshold, dimensionless. */
  low_power_factor_threshold?: number;
  /** Allowed gap between measured and declared load, fraction of the nominal. */
  load_level_tolerance?: number;
}

/** Body of POST /api/ehde/analyze (`EhdeAnalyzeRequest`). */
export interface EhdeRequest {
  /** Readings of ONE equipment in non-decreasing time order; 1 to MAX_READINGS (10 000). */
  readings: EhdeReading[];
  /** Equipment the series belongs to. */
  equipment: EhdeEquipmentContext;
  /** Declared operating context; omit when there is none. */
  context?: EhdeAnalysisContext;
  /** Fusion weights; omit to use the backend defaults. */
  weights?: EhdeFusionWeights;
  /** Analysis settings; omit to use the backend defaults. */
  config?: EhdeAnalysisConfig;
}

/** Classification of the whole series or of one reading: a Finding category, or "normal" (no finding). */
export type EhdeOverallClassification = Classification | "normal";

/** Expected behaviour of the representative reading (baseline centre and range), W. */
export interface EhdeExpectedBehavior {
  /** Baseline centre, W. */
  center_w: number;
  /** Lower bound of the expected range, W. */
  low_w: number;
  /** Upper bound of the expected range, W. */
  high_w: number;
  /** Robust spread, W. */
  spread_w: number | null;
  /** Width factor of the range, dimensionless. */
  k: number | null;
  /** True when the series has no variation. */
  no_variation: boolean;
  /** "regime_group" (same declared regime) or "full_series". No unit. */
  basis: string;
  basis_label: BilingualText;
  /** Declared regime of the group. */
  regime: Record<string, unknown>;
  /** Readings in the group, count. */
  group_n: number;
  /** Why the full series was used instead of the regime group, or null. */
  fallback_reason: string | null;
}

/** Deviation of the observed value from the expected centre. */
export interface EhdeDeviation {
  /** Observed − expected centre, W. */
  absolute_w: number;
  /** Relative deviation, %; null when the centre is 0. */
  relative_pct: number | null;
  direction: "above" | "below" | "equal";
  outside_expected_range: boolean;
}

/** Method evaluated at the representative reading. */
export interface EhdeAlgorithmScore {
  method: string;
  family: string;
  label: BilingualText;
  /** Raw method statistic, in the method's own scale (not comparable across methods). */
  raw_score: number | null;
  threshold: number | null;
  /** Normalised score, dimensionless in [0, 1] (Req 8.1). */
  normalized_score: number | null;
  flagged: boolean;
  score_reported: boolean;
}

/** Contribution of one family to the fused score (Req 8.8). */
export interface EhdeFamilyContribution {
  family: string;
  label: BilingualText;
  method: string | null;
  /** Normalised score, [0, 1]. */
  normalized_score: number | null;
  /** Configured weight (hypothesis), dimensionless. */
  weight: number | null;
  /** Weight renormalised over the available families, dimensionless. */
  effective_weight: number | null;
  /** normalised score × effective weight, dimensionless. */
  contribution: number | null;
  flagged: boolean;
  basis: unknown;
}

/** Possible cause: a hypothesis, not demonstrated, with the data that would confirm it. */
export interface EhdeCause {
  code: string;
  text: BilingualText;
  confirming_data: BilingualText;
}

/** Suggested verification action. */
export interface EhdeAction {
  code: string;
  text: BilingualText;
  requires_qualified_personnel: boolean;
  hazard: string | null;
  safety_notice: BilingualText | null;
}

/** Limitation of a Finding or of the analysis. */
export interface EhdeLimitation {
  code: string;
  text: BilingualText;
}

/** One reason of the explanation. */
export interface EhdeReason {
  code: string;
  method?: string | null;
  text: BilingualText;
}

/**
 * Physical evidence of the representative reading (Physics_Module). Declared
 * with `type` (not `interface`) so it stays assignable to the
 * `Record<string, unknown>` fields of the stored `Finding`. Physics messages
 * are Spanish text.
 */
export type EhdePhysicalEvidence = {
  reading_index: number;
  load_assessment: {
    status: string;
    severity: string;
    is_fault: boolean;
    /** Measured / nominal, dimensionless. */
    load_ratio: number | null;
    measured_power_w: number | null;
    nominal_power_w: number | null;
    upper_limit_w: number | null;
    message: string;
  };
  /** Computed magnitudes with their unit and formula. */
  magnitudes: Record<string, { value: number | null; unit: string; formula_str: string }>;
  not_computable: Array<{
    magnitude: string;
    reason_code: string;
    missing_variables: string[];
    invalid_variables: string[];
  }>;
  observations: Array<{ code: string; severity: string; magnitude: string; message: string }>;
  data_quality_flags: Array<{ code: string; magnitude: string | null; variables: string[]; message: string }>;
  max_severity: string;
  physical_deviation: boolean;
  is_fault: boolean;
  operating_context: Record<string, unknown>;
  limits_applied: Record<string, unknown>;
  episode: {
    max_load_ratio: number | null;
    readings_beyond_limit: number;
    readings_over_nominal_within_limit: number;
    readings_low_power_factor: number;
  };
};

/** Operating context of the Finding (Context_Module, Req 7). */
export type EhdeFindingContext = {
  ambiguous: boolean;
  regime: { current: Record<string, unknown>; reference: Record<string, unknown>; changed: boolean };
  hints: Array<{ kind?: string | null; evidence_level?: string | null; basis?: unknown }>;
  schedule: (Record<string, unknown> & { representative_off_hours?: boolean; off_hours_readings?: number }) | null;
  maintenance: { declared_in_readings: number; nearby_events: Array<Record<string, unknown>> };
  declared_events: Array<Record<string, unknown>>;
  ambient_temperature_c: number | null;
  reading_notes: string | null;
  analysis_notes: string | null;
};

/** Data quality applicable to the Finding (Req 8.3). */
export type EhdeFindingQuality = {
  /** "sufficient" | "limited" | "insufficient". */
  level: string;
  reading_issues: unknown[];
  available_families: string[];
  detection_families: string[];
  evidence_downgrades: unknown[];
  baseline_basis: string | null;
  baseline_fallback_reason: string | null;
  context_ambiguous: boolean;
  physics_flags: string[];
};

/** One Finding as `ehde.analyze` returns it. Every Finding requires review; none is a confirmed fault. */
export interface EhdeFinding {
  /** "finding-<start>-<end>". No unit. */
  id: string;
  equipment: { equipment_id: string | null; name: string | null; type: string; category: string };
  period: { start: string; end: string; start_index: number; end_index: number; n_readings: number };
  magnitude: { name: string; unit: string; label: BilingualText };
  classification: Classification;
  classification_label: BilingualText;
  evidence_level: EvidenceLevel;
  evidence_label: BilingualText | null;
  representative_index: number;
  representative_timestamp: string;
  /** Observed value at the representative reading, W. */
  observed_value_w: number;
  /** Episode summary, W. */
  observed_summary: { min_w: number; max_w: number; mean_w: number };
  expected_behavior: EhdeExpectedBehavior | null;
  deviation: EhdeDeviation | null;
  deviation_from_full_series: Record<string, unknown> | null;
  /** Fused score, [0, 1]; NOT a probability. */
  fused_score: number | null;
  /** Number of methods that agree. Integer count, NOT a probability (Req 5.5). */
  agreeing_methods: number;
  methods_evaluated: number;
  methods_flagging: string[];
  method_flags: Record<string, boolean | null>;
  /** Disagreement index, [0, 1]. */
  disagreement_index: number | null;
  contributing_algorithms: EhdeAlgorithmScore[];
  contributions_by_family: EhdeFamilyContribution[];
  concordant_families: string[];
  physical_evidence: EhdePhysicalEvidence;
  context: EhdeFindingContext;
  data_quality: EhdeFindingQuality;
  possible_causes: EhdeCause[];
  /** Always empty: no independent evidence is received (Req 8.7, 10.2). */
  demonstrated_causes: unknown[];
  suggested_actions: EhdeAction[];
  limitations: EhdeLimitation[];
  explanation: { summary: BilingualText; reasons: EhdeReason[]; indicators: string[]; generated_by: string };
  requires_technical_review: boolean;
  /** Always false. */
  confirmed_fault: boolean;
  notice: BilingualText;
}

/** Per-method entry of `method_comparison.methods`. */
export interface EhdeMethodComparisonEntry {
  family: string | null;
  label: BilingualText;
  flagged_indices: number[];
  n_flagged: number;
  compared: boolean;
  reason_code: string | null;
  reason: unknown;
  warning_code: string | null;
  params: unknown;
}

/** Comparison of the detectors on the same series (Req 5.2, 5.3). */
export interface EhdeMethodComparison {
  n_readings: number;
  methods: Record<string, EhdeMethodComparisonEntry>;
  compared_methods: string[];
  comparable: boolean;
  pairwise: Array<{ methods: string[]; symmetric_difference: number[]; n: number; only_first: number[]; only_second: number[] }>;
  union_indices: number[];
  agreement_indices: number[];
  disagreement_indices: number[];
  has_disagreement: boolean;
  per_reading: Array<{ index: number; flags: Record<string, boolean | null>; n_flagging: number; n_compared: number; agreement: string }>;
  definition: BilingualText;
  count_note: BilingualText;
}

/**
 * Persistent equipment condition (`ehde.equipment_conditions`, task 12.1
 * revision): an equipment-level finding, not an anomaly of each reading. Today
 * only "PERSISTENT_LOW_POWER_FACTOR" (low power factor in more than half of the
 * readings). Requires technical review; never a confirmed fault.
 */
export interface EhdeEquipmentCondition {
  /** Stable code, e.g. "PERSISTENT_LOW_POWER_FACTOR". No unit. */
  code: string;
  /** Always "equipment". No unit. */
  scope: string;
  label: BilingualText;
  summary: BilingualText;
  /** Readings with a computable power factor, count. */
  readings_evaluated: number;
  /** Readings below the threshold, count. */
  readings_affected: number;
  /** readings_affected / readings_evaluated, fraction in [0, 1]. */
  share: number | null;
  /** Median power factor of the evaluated readings, dimensionless in [0, 1]. */
  median_power_factor: number | null;
  /** Low power factor threshold applied, dimensionless (hypothesis). */
  low_power_factor_threshold: number | null;
  rule: BilingualText;
  possible_causes: EhdeCause[];
  suggested_actions: EhdeAction[];
  /** Always empty. */
  demonstrated_causes: unknown[];
  requires_technical_review: boolean;
  /** Always false. */
  confirmed_fault: boolean;
  notice: BilingualText;
}

/** Response of POST /api/ehde/analyze (`ehde.analyze`). Strict JSON: no NaN. */
export interface EhdeResult {
  /** "ehde". */
  method: string;
  version: string;
  /** "deterministic_rules": no generative AI. */
  generated_by: string;
  status: "completed" | "insufficient_information";
  notice: BilingualText;
  equipment: {
    equipment_id: string | null;
    name: string | null;
    type: string;
    category: string;
    category_label: BilingualText;
    nominal_power_w: number;
    operation_factor: number | null;
    declared_schedule: { start_hour: number; end_hour: number; days: number[] | null } | null;
  };
  period: { start: string; end: string; n_readings: number };
  overall: {
    classification: EhdeOverallClassification;
    classification_label: BilingualText;
    evidence_level: string;
    evidence_label: BilingualText | null;
    top_finding_id: string | null;
    top_reading_index: number | null;
    summary: BilingualText;
  };
  summary: {
    n_readings: number;
    n_findings: number;
    n_findings_returned: number;
    findings_truncated: boolean;
    n_readings_in_findings: number;
    findings_by_classification: Record<string, number>;
    findings_by_evidence_level: Record<string, number>;
    readings_by_classification: Record<string, number>;
  };
  findings: EhdeFinding[];
  /**
   * Persistent equipment conditions reported at equipment level (task 12.1
   * revision). Optional: results saved before that revision do not have it.
   */
  equipment_conditions?: EhdeEquipmentCondition[];
  method_comparison: EhdeMethodComparison;
  /** Lists aligned with the readings sent. */
  per_reading: {
    timestamps: string[];
    measured_power_w: number[];
    classification: string[];
    evidence_level: string[];
    fused_score: Array<number | null>;
    agreeing_methods: number[];
    methods_evaluated: number[];
    disagreement_index: Array<number | null>;
    finding_id: Array<string | null>;
    expected_center_w: Array<number | null>;
    expected_low_w: Array<number | null>;
    expected_high_w: Array<number | null>;
    baseline_basis: Array<string | null>;
  };
  /** Statistics_Module outputs; `baseline` holds center, expected_low and expected_high in W. */
  statistics: {
    summary: Record<string, unknown>;
    robust_zscore: Record<string, unknown>;
    trend: Record<string, unknown>;
    baseline: { center: number | null; expected_low: number | null; expected_high: number | null } & Record<string, unknown>;
    regime_baselines: Array<Record<string, unknown>>;
    regime_min_samples: number;
  };
  /** Fusion weights applied: hypotheses, not validated parameters (Req 8.2). */
  weights: {
    configured: Record<string, number>;
    default: Record<string, number>;
    requested: Record<string, number> | null;
    ignored_keys: string[];
    all_zero: boolean;
    status: string;
    rationale: Record<string, string>;
    note: BilingualText;
  };
  config: Record<string, unknown>;
  data_quality: {
    level: string;
    insufficient: boolean;
    status_explanation: BilingualText;
    n_readings: number;
    min_samples: number;
    min_samples_source: string;
    ambiguity: BilingualText | null;
  } & Record<string, unknown>;
  traceability: Record<string, unknown>;
  limitations: EhdeLimitation[];
  /** Always empty. */
  demonstrated_causes: unknown[];
  /** Always false. */
  confirmed_fault: boolean;
}

/**
 * Last EHDE result of one equipment, saved by the Discovery page in the
 * active scope so the Dashboard, the Recommendations and the Reports can
 * reuse it without calling the backend.
 */
export interface SavedEhdeAnalysis {
  /** Analysed equipment (`Equipment.id`). No unit. */
  equipmentId: string;
  /** Equipment name when analysed. */
  equipmentName: string;
  /** Installation of that equipment. */
  installationId?: string;
  /** Analysis time, ISO 8601. */
  analyzedAt: string;
  /** Readings sent, count. */
  readingsCount: number;
  /** Backend response, unchanged. */
  result: EhdeResult;
}

/**
 * Finding as the frontend models it (design.md, Data Models) for display,
 * storage and reports. `equipmentId` and `period` come from the analysed
 * readings.
 */
export interface Finding {
  /** Analysed equipment (`Equipment.id`). No unit. */
  equipmentId: string;
  /** Time span of the analysed readings. */
  period: {
    /** First analysed reading, ISO 8601. */
    start: string;
    /** Last analysed reading, ISO 8601. */
    end: string;
  };
  /** Affected magnitude, e.g. "power_w". Text, no unit. */
  magnitude: string;
  /** Observed value, in the unit of `magnitude`. */
  observedValue: number;
  /** Expected value, in the unit of `magnitude`; null when it cannot be estimated. */
  expectedBehavior: number | null;
  /** Deviation from `expectedBehavior`, in the unit of `magnitude`; null when it cannot be estimated. */
  deviationMagnitude: number | null;
  /** Category of the Finding (Req 8.4). No unit. */
  classification: Classification;
  /** Evidence level (Req 8.5). No unit. */
  evidenceLevel: EvidenceLevel;
  /** Number of methods that agree. Integer count, NOT a probability (Req 5.5). */
  agreeingMethods: number;
  /** Methods that contributed, e.g. "zscore". Text, no unit. */
  contributingAlgorithms: string[];
  /** Physical evidence; per-key units as in `EhdeFinding.physical_evidence`. */
  physicalEvidence: Record<string, unknown>;
  /** Operating context; per-key units as in `EhdeFinding.context`. */
  context: Record<string, unknown>;
  /** Data_Quality; per-key units as in `EhdeFinding.data_quality`. */
  dataQuality: Record<string, unknown>;
  /** Possible causes, not demonstrated (Req 10.2). Text, no unit. */
  possibleCauses: string[];
  /** Causes backed by independent evidence (Req 10.2). Text, no unit. */
  demonstratedCauses: string[];
  /** Suggested actions. Text, no unit. */
  suggestedActions: string[];
  /** Limitations. Text, no unit. */
  limitations: string[];
}

// ============================================================================
// API contracts: Simulator, POST /api/simulation/scenario and
// POST /api/simulation/compare (backend/app/models/schemas_simulation.py,
// confirmed field by field in task 6.3).
//
// Money: the backend never converts currencies. Every amount is in the
// currency of the tariff that was sent, which the app keeps in the configured
// currency (SettingsStorage.getCurrency()); the `_usd` suffixes are legacy
// names. A measure accepts only the keys below (the schema forbids extras).
// ============================================================================

/** Improvement measures supported by the Simulator (Req 11.1). */
export type SimulationMeasureType =
  | "reduce_hours"
  | "reduce_power"
  | "replace_equipment"
  | "improve_efficiency"
  | "change_schedule"
  | "change_tariff"
  | "optimize_load"
  | "power_factor_correction"
  | "add_renewable";

/** Outcome of one measure: "not_computable" when the data it needs is missing; nothing is invented. */
export type SimulationMeasureStatus = "applied" | "not_computable";

/** Operating state of a scenario (base or alternative). */
export interface ScenarioState {
  /** Operating power, W (> 0). */
  power_w: number;
  /** Operating hours per day, h/day, in (0, 24]. */
  daily_hours: number;
}

/**
 * One measure applied to the base scenario (`SimulationMeasure`). `type` sets
 * the kind and each kind reads only its own optional fields. A required field
 * that is missing gives HTTP 422; the missing data of change_schedule,
 * optimize_load, power_factor_correction and add_renewable gives the
 * "not_computable" status instead.
 */
export interface SimulationMeasure {
  /** Measure kind. No unit. Each kind may appear only once per request. */
  type: SimulationMeasureType;
  /**
   * Generic size of the measure, by kind: W removed (reduce_power, required),
   * h/day removed (reduce_hours, required), new tariff in currency/kWh
   * (change_tariff, alternative to `tariff_usd_kwh`) or the dimensionless
   * fraction of the energy moved from peak to off-peak, in [0, 1]
   * (change_schedule). The other kinds ignore it.
   */
  value?: number;
  /** Investment the measure requires, configured currency (>= 0). */
  investment_usd?: number;
  /** replace_equipment (required): power of the new equipment, W (>= 0, not above the base power). */
  new_power_w?: number;
  /**
   * Current efficiency, dimensionless in (0, 1]: required by improve_efficiency;
   * optional for replace_equipment, always together with `new_efficiency`.
   */
  current_efficiency?: number;
  /** New efficiency, dimensionless in (0, 1], not below `current_efficiency`. Same rules as `current_efficiency`. */
  new_efficiency?: number;
  /** add_renewable: installed PV power, kWp (>= 0). */
  kwp?: number;
  /** add_renewable: peak sun hours, h/day in [0, 24]. */
  peak_sun_hours?: number;
  /** add_renewable: PV performance ratio, dimensionless in (0, 1]. */
  performance_ratio?: number;
  /** add_renewable: price paid for the exported surplus, configured currency/kWh (>= 0); no credit when missing. */
  export_price_usd_kwh?: number;
  /** change_tariff: new tariff, configured currency/kWh (> 0). */
  tariff_usd_kwh?: number;
  /** optimize_load: reduction of the demand peak, kW (>= 0). */
  peak_reduction_kw?: number;
  /** optimize_load: demand charge, configured currency per kW per day (>= 0). */
  demand_charge_usd_per_kw_day?: number;
  /** power_factor_correction: reactive-energy penalty avoided, configured currency/day (>= 0). */
  reactive_penalty_usd_per_day?: number;
  /** power_factor_correction: current power factor, dimensionless in (0, 1]. */
  current_power_factor?: number;
  /** power_factor_correction: target power factor, dimensionless in (0, 1], not below the current one. */
  target_power_factor?: number;
  /** power_factor_correction: line current used for the I²R losses, A (>= 0). */
  current_a?: number;
  /** power_factor_correction: conductor resistance used for the I²R losses, Ω (>= 0). */
  resistance_ohm?: number;
  /** change_schedule: peak-period price, configured currency/kWh (>= 0). */
  peak_price_usd_kwh?: number;
  /** change_schedule: off-peak price, configured currency/kWh (>= 0, not above the peak price). */
  offpeak_price_usd_kwh?: number;
}

/** Parameters shared by both simulation requests. */
export interface ScenarioParameters {
  /** Base scenario. */
  base: ScenarioState;
  /** Simulated period, days (integer > 0). */
  period_days: number;
  /** Base electricity tariff, configured currency/kWh (> 0). */
  tariff_usd_kwh: number;
  /** Grid emission factor, kg CO2/kWh (>= 0). */
  emission_factor: number;
}

/** Body of POST /api/simulation/scenario: the base plus combined measures (Req 11.1, 11.2). */
export interface ScenarioRequest extends ScenarioParameters {
  /**
   * Up to 9 measures, one per kind. The backend applies them in a fixed order
   * on the remaining consumption, so combined savings are not double counted
   * (Req 11.2), and rejects replace_equipment together with improve_efficiency.
   */
  measures: SimulationMeasure[];
}

/** Body of POST /api/simulation/compare: the base against an explicit alternative. */
export interface ScenarioCompareRequest extends ScenarioParameters {
  /** Alternative scenario; it shares the period, tariff and emission factor of the base. */
  alternative: ScenarioState;
}

/** Money saved with one parameter lowered and raised (`SensitivityPair`). */
export interface SensitivityPair {
  /** Saving with the parameter reduced by `variation_pct`, configured currency. */
  low: number;
  /** Saving with the parameter increased by `variation_pct`, configured currency. */
  high: number;
}

/** Sensitivity of the money saved to tariff, hours and efficiency (`Sensitivity`, Req 11.4). */
export interface ScenarioSensitivity {
  /** Relative variation applied to each parameter, % (10 means ±10 %). */
  variation_pct: number;
  /** Unit label the backend writes ("USD", a legacy name: the values are in the tariff currency). No unit. */
  unit: string;
  /** Saving with the tariff lowered and raised. */
  tariff_usd_kwh: SensitivityPair;
  /** Saving with the daily hours lowered and raised (capped at 24 h/day). */
  daily_hours: SensitivityPair;
  /** Saving with the new efficiency of the efficiency measures lowered and raised; without such measures both equal the saving. */
  efficiency: SensitivityPair;
}

/** Incremental contribution of one measure (`MeasureContribution`, Req 11.2); the contributions add up to the total saving. */
export interface MeasureContribution {
  /** Measure kind. No unit. */
  type: SimulationMeasureType;
  /** Energy saved by this measure, kWh (0 for the measures that only change the cost). */
  energy_savings_kwh: number;
  /** Money saved by this measure, configured currency. */
  cost_savings_usd: number;
  /** Emissions avoided by this measure, kg CO2. */
  co2_savings_kg: number;
  /** Investment of this measure, configured currency (0 when none was given). */
  investment_usd: number;
  /** "not_computable" when data was missing; the contribution is then 0. No unit. */
  status: SimulationMeasureStatus;
  /** Assumption or reason written by the backend, in Spanish. Text, no unit. */
  note: string;
}

/**
 * Effective parameters echoed by the backend (`parameters`, a free-form
 * object in the schema). Both endpoints fill the base keys and each one adds
 * its own; treat every key as possibly missing (Req 2.4).
 */
export interface ScenarioResultParameters {
  /** Base power, W. */
  base_power_w?: number;
  /** Base operating hours, h/day. */
  base_daily_hours?: number;
  /** Alternative power, W (compare only). */
  alternative_power_w?: number;
  /** Alternative operating hours, h/day (compare only). */
  alternative_daily_hours?: number;
  /** Simulated period, days. */
  period_days?: number;
  /** Base tariff, configured currency/kWh. */
  tariff_usd_kwh?: number;
  /** Tariff after change_tariff, configured currency/kWh (scenario only). */
  effective_tariff_usd_kwh?: number;
  /** Emission factor, kg CO2/kWh. */
  emission_factor?: number;
  /** Measures applied, in the backend's order; empty for compare. No unit. */
  measures?: SimulationMeasureType[];
  /** Any key the backend adds later; unit unknown. */
  [key: string]: unknown;
}

/** Response of both simulation endpoints. Every figure is Projected_Data (Req 11.4-11.6). */
export interface ScenarioResult {
  /** Base energy over the period, kWh. */
  base_energy_kwh: number;
  /** Projected energy over the period, kWh. */
  simulated_energy_kwh: number;
  /** Energy saved (base minus projected), kWh. Negative when the alternative uses more. */
  savings_kwh: number;
  /** Energy saved relative to the base energy, %. */
  savings_pct: number;
  /** Base cost over the period, configured currency. */
  base_cost_usd: number;
  /** Projected cost over the period, configured currency. */
  simulated_cost_usd: number;
  /** Money saved over the period, configured currency. */
  savings_usd: number;
  /** Base emissions over the period, kg CO2. */
  base_co2_kg: number;
  /** Projected emissions over the period, kg CO2. */
  simulated_co2_kg: number;
  /** Emissions avoided over the period, kg CO2. */
  savings_co2_kg: number;
  /**
   * I²R losses avoided by the power factor correction over the period, kWh.
   * Reported apart: it is NOT part of `savings_kwh` (Req 11.3).
   */
  avoided_loss_energy_kwh: number;
  /** Total investment of the measures, configured currency (0 for compare). */
  investment_usd: number;
  /** Simple payback (investment / annualised saving), years; null when the annualised saving is <= 0. */
  simple_payback_years: number | null;
  /** Sensitivity of the money saved to tariff, operating hours and efficiency (Req 11.4). */
  sensitivity: ScenarioSensitivity;
  /** Contribution of each measure, in the backend's order; empty for compare. */
  measure_contributions: MeasureContribution[];
  /** Every assumption applied, written by the backend in Spanish (Req 11.5). Text, no unit. */
  assumptions: string[];
  /** Effective parameters of the simulation. */
  parameters: ScenarioResultParameters;
  /** Always "simulated": results stay apart from observed data (Req 11.6). No unit. */
  data_source: "simulated";
}

// ============================================================================
// API contracts: Optimizer, POST /api/optimization/optimize
// (backend/app/models/schemas_optimization.py, confirmed field by field in
// task 8.3). Unknown keys give HTTP 422 (extra="forbid"). Amounts use the
// tariff currency, as in the Simulator; the `_usd` suffixes are legacy names.
// ============================================================================

/** Quantity the Optimizer minimises (Req 12.1). */
export type OptimizationObjective = "energy" | "cost" | "emissions";

/**
 * Candidate measure (`OptimizationCandidate`): a SimulationMeasure with the
 * same fields and limits, but with a required investment. Its 0-based
 * position in `candidates` is its index in the response. Two candidates of
 * the same type are mutually exclusive alternatives.
 */
export interface OptimizationCandidate extends SimulationMeasure {
  /** Investment of the candidate, configured currency, in [0, 1e12]. Required. */
  investment_usd: number;
}

/** Constraints (Req 12.2). Only `budget_usd` is required; null or missing means not applied. */
export interface OptimizationConstraints {
  /** Maximum investment, configured currency, in [0, 1e13]. */
  budget_usd: number;
  /** Minimum operating hours per day after the measures, h/day in [0, 24]. */
  min_daily_hours?: number | null;
  /** Minimum operating power after the measures, W in [0, 1e9]. */
  min_power_w?: number | null;
  /** Maximum number of measures per combination, integer in [1, 10]. */
  max_measures?: number | null;
  /** Maximum simple payback, years in [0, 100]; requires a positive money saving. */
  max_payback_years?: number | null;
}

/** Body of POST /api/optimization/optimize: base scenario, candidates, objective and constraints. */
export interface OptimizeRequest extends ScenarioParameters {
  /** 1 to 10 candidates; the backend evaluates their 2^n − 1 non-empty combinations with the Simulator. */
  candidates: OptimizationCandidate[];
  /** Projected period quantity to minimise. No unit. */
  objective: OptimizationObjective;
  /** Budget and operating limits. */
  constraints: OptimizationConstraints;
}

/** Outcome of an optimisation; "no_feasible_solution" when no candidate fits the constraints (Req 12.5). */
export type OptimizationStatus = "ok" | "no_feasible_solution";

/** Reason code of an infeasible combination. No unit. */
export type InfeasibilityCode =
  | "simulator_rejected"
  | "non_finite_result"
  | "over_budget"
  | "too_many_measures"
  | "below_min_daily_hours"
  | "below_min_power"
  | "payback_undefined"
  | "payback_too_long";

/** Why one evaluated combination is not feasible. */
export interface InfeasibilityReason {
  /** Reason code. No unit. */
  code: InfeasibilityCode;
  /** Spanish explanation with the compared values. Text, no unit. */
  message: string;
}

/** Evaluated combination that breaks a constraint or that the Simulator rejects. */
export interface InfeasibleCombination {
  /** 0-based indices of the candidates. No unit. */
  candidate_indices: number[];
  /** Measure types, in the order of the indices. No unit. */
  measure_types: SimulationMeasureType[];
  /** Total investment of the combination, configured currency. */
  investment_usd: number;
  /** Every reason that applies (at least one). */
  reasons: InfeasibilityReason[];
}

/** Explainable ranking entry; also the solution of each scenario. */
export interface RankedCombination {
  /** Ranking position, 1 = best. No unit. */
  position: number;
  /** 0-based indices of the included candidates. No unit. */
  candidate_indices: number[];
  /** Measure types, in the order of the indices. No unit. */
  measure_types: SimulationMeasureType[];
  /** Number of measures (tie-breaker 2), count. */
  measure_count: number;
  /** Projected objective value over the period (kWh, currency or kg CO2, see `objective_unit`); criterion 1. */
  objective_value: number;
  /** Objective saving against the base, same unit as `objective_value`. */
  objective_savings: number;
  /** Energy saved over the period, kWh. */
  energy_savings_kwh: number;
  /** Money saved over the period, configured currency. */
  cost_savings_usd: number;
  /** Emissions avoided over the period, kg CO2. */
  co2_savings_kg: number;
  /** Total investment, configured currency (tie-breaker 1). */
  investment_usd: number;
  /** Simple payback from the Simulator, years; null when the money saving is <= 0. */
  simple_payback_years: number | null;
  /** Objective saving per currency unit invested (balanced-scenario criterion); null when the investment is 0. */
  savings_per_usd: number | null;
  /** Resulting operating power, W. */
  power_w: number;
  /** Resulting operating hours, h/day. */
  daily_hours: number;
  /** Included candidates the Simulator marked not_computable (they contribute 0). No unit. */
  not_computable_indices: number[];
}

/** Scenario built only from evaluated, feasible combinations (Req 12.4). */
export interface OptimizationScenario {
  /** Selection criterion of the scenario. Text, no unit. */
  criterion: string;
  /** Chosen combination; null when no feasible one has a positive objective saving. */
  solution: RankedCombination | null;
}

/** Base scenario evaluated by the Simulator: the reference of every saving. */
export interface OptimizationBaseline {
  /** Base energy over the period, kWh. */
  energy_kwh: number;
  /** Base cost over the period, configured currency. */
  cost_usd: number;
  /** Base emissions over the period, kg CO2. */
  co2_kg: number;
  /** Base operating power, W. */
  power_w: number;
  /** Base operating hours, h/day. */
  daily_hours: number;
}

/** Response of POST /api/optimization/optimize (HTTP 200 also when infeasible). */
export interface OptimizeResult {
  /** Outcome (Req 12.5). No unit. */
  status: OptimizationStatus;
  /** Objective used. No unit. */
  objective: OptimizationObjective;
  /** Unit of `objective_value`: "kWh", "USD" (legacy label, tariff currency) or "kg CO₂". Text. */
  objective_unit: string;
  /** Sorting criterion of the ranking (Req 12.6). Text, no unit. */
  ranking_criterion: string;
  /** Deterministic tie-breakers, in order. Text, no unit. */
  tie_breakers: string[];
  /** Every feasible combination, best first; empty when infeasible. */
  ranking: RankedCombination[];
  /** Conservative, balanced and maximum-savings scenarios (they may coincide). */
  scenarios: {
    conservative: OptimizationScenario;
    balanced: OptimizationScenario;
    max_savings: OptimizationScenario;
  };
  /** Base scenario as evaluated by the Simulator. */
  baseline: OptimizationBaseline;
  /** Constraints applied (null = not declared). */
  constraints: OptimizationConstraints;
  /** Number of candidates sent, count in [1, 10]. */
  candidate_count: number;
  /** Non-empty combinations evaluated (2^n − 1), count. */
  evaluated_combinations: number;
  /** Feasible combinations, count. */
  feasible_combinations: number;
  /** Infeasible combinations with their reasons. */
  infeasible_combinations: InfeasibleCombination[];
  /** Infeasible combinations per reason code, count. */
  reason_counts: Partial<Record<InfeasibilityCode, number>>;
  /** The best result holds over the evaluated set only, never as a global optimum (Req 12.7). No unit. */
  optimality_scope: "evaluated_set";
  /** Summary; states that it is not a global optimum. Text, no unit. */
  message: string;
  /** Simulator and Optimizer assumptions, in Spanish. Text, no unit. */
  assumptions: string[];
  /** Always "simulated". No unit. */
  data_source: "simulated";
}

// ============================================================================
// API contracts: Recommendation_Engine, POST /api/recommendations/generate
// (backend/app/models/schemas_recommendations.py).
// The request forbids unknown top-level keys (HTTP 422); the findings and the
// simulations inside it accept extra fields. Ids must be unique across both
// lists (HTTP 422 otherwise).
// ============================================================================

/** Maximum findings per request (`MAX_FINDINGS`). */
export const MAX_RECOMMENDATION_FINDINGS = 500;
/** Maximum simulations per request (`MAX_SIMULATIONS`). */
export const MAX_RECOMMENDATION_SIMULATIONS = 500;

/** Domains covered by the recommendation catalogue (Req 13.3). */
export type RecommendationDomain =
  | "home"
  | "shop"
  | "motor"
  | "pump"
  | "compressor"
  | "refrigeration"
  | "hvac"
  | "industrial";

/** Qualitative level used to rate a recommendation (Req 13.2). */
export type RecommendationLevel = "low" | "medium" | "high";

/** Impact level; "not_quantified" when no simulation backs it (`ImpactLevel`). */
export type RecommendationImpactLevel = "none" | "low" | "medium" | "high" | "not_quantified";

/** Kind of recommendation (`Kind`). */
export type RecommendationKind = "corrective" | "improvement" | "data_collection";

/**
 * EHDE Finding as sent to the engine (`FindingInput`). Only these fields are
 * read; any other field of `EhdeFinding` is accepted and ignored.
 */
export interface RecommendationFindingInput {
  /** Unique across findings and simulations, 1-200 chars. No unit. */
  id: string;
  classification: Classification | "normal";
  evidence_level: EvidenceLevel;
  /** `type` selects the catalogue domain. */
  equipment?: { type?: string | null; [key: string]: unknown } | null;
  possible_causes?: Array<{ code?: string | null; text?: BilingualText | null; confirming_data?: BilingualText | null; [key: string]: unknown }>;
  suggested_actions?: Array<{ code?: string | null; text?: BilingualText | null; [key: string]: unknown }>;
  deviation?: Record<string, unknown> | null;
  [key: string]: unknown;
}

/** Simulator result as sent to the engine (`SimulationInput`): a `ScenarioResult` plus optional id and equipment type. */
export type RecommendationSimulationInput = ScenarioResult & {
  /** Unique across findings and simulations; "simulation-<n>" when missing. No unit. */
  id?: string;
  /** Equipment type of the simulated base (selects the domain). No unit. */
  equipment_type?: string;
};

/** Body of POST /api/recommendations/generate (`RecommendationRequest`). At most 500 of each. */
export interface RecommendationRequest {
  findings: RecommendationFindingInput[];
  simulations: RecommendationSimulationInput[];
}

/** One recommendation derived from EHDE Findings and/or Simulator results (`Recommendation`, Req 13.1-13.6). */
export interface Recommendation {
  /** Unique id of the recommendation. No unit. */
  id: string;
  /** Catalogue entry. No unit. */
  catalog_id: string;
  kind: RecommendationKind;
  /** Catalogue domain. No unit. */
  domain: RecommendationDomain;
  title: BilingualText;
  description: BilingualText;
  /** First id of source_finding_ids + source_simulation_ids (Req 13.1). No unit. */
  source_ref: string;
  source_finding_ids: string[];
  source_simulation_ids: string[];
  /** Simulator measures that back it. No unit. */
  source_measure_types: string[];
  /** Why it is proposed (Req 13.4). */
  rationale: BilingualText;
  /** Information that would confirm it (Req 13.4). */
  confirming_information: BilingualText[];
  energy_impact: RecommendationImpactLevel;
  economic_impact: RecommendationImpactLevel;
  environmental_impact: RecommendationImpactLevel;
  /** Simulated energy saving, kWh; null without a simulation. Projected_Data. */
  energy_savings_kwh: number | null;
  /** Simulated money saving, configured currency; null without a simulation. Projected_Data. */
  cost_savings_usd: number | null;
  /** Simulated emissions avoided, kg CO2; null without a simulation. Projected_Data. */
  co2_savings_kg: number | null;
  /** Simulation that quantifies the figures; null when none does. No unit. */
  quantified_by_simulation_id: string | null;
  /** Typical qualitative investment from the catalogue. */
  investment: RecommendationLevel;
  /** Investment declared in the simulation, configured currency; null when none. */
  investment_usd: number | null;
  /** Simple payback, years; null when not computable. */
  simple_payback_years: number | null;
  complexity: RecommendationLevel;
  /** Highest evidence level of its Findings; null without Findings. */
  evidence_level: EvidenceLevel | null;
  priority: RecommendationLevel;
  /** Priority score, integer >= 0. */
  priority_score: number;
  /** Hazardous electrical work for qualified staff (Req 13.5). */
  requires_qualified_professional: boolean;
  safety_notice: BilingualText | null;
  /** Never applied automatically (Req 13.6). */
  automated_action: false;
  notice: BilingualText;
}

/** Response of POST /api/recommendations/generate (`RecommendationResponse`). */
export interface RecommendationResponse {
  recommendations: Recommendation[];
  count: number;
  priority_rule: BilingualText;
  notice: BilingualText;
  assumptions: string[];
}

/** Finding sent to the engine, with the link back to its equipment. */
export interface RecommendationFindingSource {
  /** Id sent to the engine (unique in the request). No unit. */
  id: string;
  /** Equipment of the saved EHDE result (`Equipment.id`). No unit. */
  equipmentId: string;
  equipmentName: string;
  /** Original `EhdeFinding.id`. No unit. */
  findingId: string;
  classification: string;
  classificationLabel: BilingualText;
  /** Representative time of the finding, ISO 8601. */
  timestamp: string;
}

/** Saved simulation sent to the engine. */
export interface RecommendationSimulationSource {
  /** `SavedSimulation.id`, sent as the simulation id. No unit. */
  id: string;
  name: string;
  equipmentName?: string;
  /** Currency of the simulation amounts, ISO 4217. */
  currency: string;
}

/**
 * Last recommendation result of one scope, saved by the Recommendations page
 * for the Reports and the Dashboard.
 */
export interface SavedRecommendations {
  /** Generation time, ISO 8601. */
  generatedAt: string;
  findings: RecommendationFindingSource[];
  simulations: RecommendationSimulationSource[];
  /** Backend response, unchanged. */
  result: RecommendationResponse;
}

// ============================================================================
// API contracts: Demo_Generator, GET /api/demo/dataset?seed=<int>.
// The entities use the frontend model shape so the Storage_Layer can keep them
// as they arrive; confirm against schemas_demo.py (task 5.1).
// ============================================================================

/** Synthetic, reproducible demo dataset (Req 16.1-16.3). */
export interface DemoDataset {
  /** Synthetic installations. */
  installations: Installation[];
  /** Synthetic equipment. */
  equipment: Equipment[];
  /** Synthetic readings with dataSource "demo" and no anomaly labels (Req 16.3). */
  readings: EnergyReading[];
  /**
   * Ground truth, kept apart from the readings and never sent to the detectors
   * (Req 16.3): equipment id mapped to the 0-based indices of the real
   * anomalies in that equipment's readings ordered by timestamp. No unit.
   */
  ground_truth: Record<string, number[]>;
  /**
   * Declared context events of the dataset (maintenance and the like). Context
   * declared by the "operator", not detection results; the Discovery page sends
   * the ones of the analysed equipment in `context.events`. Missing = none.
   */
  events?: DemoContextEvent[];
}

/** Declared event of the demo dataset, stored in the demo scope (`DemoEvent` of schemas_demo.py). */
export interface DemoContextEvent {
  /** Unique identifier (`event_id`). No unit. */
  id: string;
  /** Equipment the event belongs to (`Equipment.id`). No unit. */
  equipmentId: string;
  /** Installation of that equipment. No unit. */
  installationId?: string;
  /** Event time, ISO 8601 with the same offset convention as the readings. */
  timestamp: string;
  /** Event type (`ContextEventType`). */
  type: EhdeContextEventType;
  /** Spanish description, 1-500 chars. */
  description?: string;
  /** English description, 1-500 chars. */
  descriptionEn?: string;
}

/**
 * Body of GET /api/demo/dataset as the backend sends it
 * (backend/app/models/schemas_demo.py, `DemoDataset`), in snake_case. Only the
 * fields the frontend reads are declared; optional values are missing (the
 * endpoint uses `response_model_exclude_none`). `DemoStorage.saveDataset`
 * adapts it to `DemoDataset`. Readings carry no energy, cost or emissions:
 * the adapter calculates them locally (Calculated_Data, E = P·t/1000).
 */
export interface DemoDatasetResponse {
  /** Provenance of the dataset; always synthetic. */
  metadata: {
    synthetic: true;
    data_source: "demo";
    /** Seed of the generator, integer in [0, 2^32 − 1]. No unit. */
    seed: number;
    /** "full" or "compact". No unit. */
    profile: string;
    /** Bilingual warning about synthetic data, for the UI. */
    warning: BilingualText;
  };
  installations: Array<{
    installation_id: string;
    /** Spanish name. */
    name: string;
    name_en: string;
    /** "residential" | "commercial" | "industrial". */
    type: string;
    location: string;
    location_en: string;
  }>;
  equipment: Array<{
    equipment_id: string;
    installation_id: string;
    name: string;
    name_en: string;
    /** "compressor" | "pump" | "motor" | "hvac" | "refrigeration" | "water_heater". */
    type: string;
    /** Nominal_Power, W (> 0). */
    nominal_power_w: number;
    /** Expected operation factor, fraction in [0, 1]. */
    operation_factor?: number;
    /** Declared schedule, local decimal hours; `days` 0 = Monday … 6 = Sunday. */
    declared_schedule?: { start_hour: number; end_hour: number; days?: number[] };
    serial_number: string;
  }>;
  readings: Array<{
    reading_id: string;
    equipment_id: string;
    installation_id: string;
    /** Local time without offset, ISO 8601. */
    timestamp: string;
    /** Measured_Power, W (>= 0; 0 = off). */
    measured_power_w: number;
    /** Duration, h (> 0). */
    duration_h: number;
    active_power_w?: number;
    apparent_power_va?: number;
    /** Peak power within the reading, W (> 0). */
    peak_power_w?: number;
    current_a?: number;
    resistance_ohm?: number;
    useful_output_w?: number;
    /** "normal" | "extra_shift" | "high_load" | "maintenance". */
    operating_state?: string;
    /** Declared load, fraction of the nominal in [0, 2]. */
    load_level?: number;
    notes?: string;
  }>;
  /** Declared context events; stored in the demo scope by `DemoStorage.saveDataset`. */
  events?: Array<{
    event_id: string;
    equipment_id: string;
    installation_id: string;
    /** Local time without offset, ISO 8601. */
    timestamp: string;
    /** `ContextEventType`. */
    type: string;
    description: string;
    description_en: string;
  }>;
  /** Ground truth: never sent to the detectors (Req 16.3). */
  ground_truth: {
    /** reading_id → category code. */
    labels: Record<string, string>;
    /** Definition of each category. */
    categories: Record<string, { is_anomaly: boolean; requires_review: boolean; declared: boolean }>;
  };
}

// ============================================================================
// UI state
// ============================================================================

/** Dashboard selection state. */
export interface DashboardState {
  /** Selected installation id, or null. No unit. */
  selectedInstallationId: string | null;
  /** Selected equipment id, or null. No unit. */
  selectedEquipmentId: string | null;
  /** Active UI language. No unit. */
  language: Language;
  /** Whether dark mode is on. Boolean, no unit. */
  darkMode: boolean;
}

/** Navigation item of the sidebar. */
export interface NavItem {
  /** Unique identifier. No unit. */
  id: string;
  /** Spanish label. Text, no unit. */
  labelEs: string;
  /** English label. Text, no unit. */
  labelEn: string;
  /** Icon shown next to the label. Text, no unit. */
  icon: string;
  /** Route path, e.g. "/readings". Text, no unit. */
  path: string;
  /** False while the feature is unavailable; the item then cannot be activated (Req 1.4). Boolean, no unit. */
  implemented: boolean;
}
