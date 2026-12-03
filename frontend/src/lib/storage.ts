/**
 * ENERGIAVIVA AI - Storage_Layer (localStorage)
 *
 * Type-safe persistence for the frontend (Req 1.3, 3.6, 16.5, 18.2, 19.5).
 *
 * SSR and hydration
 * - Client Components also render on the server, where `window` does not
 *   exist. Every access goes through `getLocalStorage()`, which returns null
 *   when `typeof window === "undefined"` or when the browser blocks storage:
 *   reads then return their defaults and writes return false.
 * - Read storage in effects or event handlers, not during render. The server
 *   render only sees the defaults, so reading during render would cause a
 *   hydration mismatch.
 *
 * Scopes (Req 16.5)
 * - "real" keeps the user's records under the V6 keys `energiaviva_<kind>`.
 *   "demo" keeps the synthetic dataset under `energiaviva_demo_<kind>`.
 *   Loading, editing or resetting the demo only touches demo keys, so it never
 *   overwrites or deletes real data.
 * - `InstallationStorage`, `EquipmentStorage`, `ReadingStorage` and
 *   `AnomalyStorage` keep their V6 signatures and, like `FindingStorage`, act
 *   on the active scope: "demo" while demo mode is on, "real" otherwise.
 *   Methods that returned nothing in V6 now return true when the change was
 *   stored.
 * - `RealStorage` and `DemoStorage` target one scope whatever the mode.
 *   `getActiveDataset()` returns an orphan-free snapshot of the active scope.
 * - The real scope never stores a record whose id starts with "demo-". The V6
 *   "Load Demo" button copied the `DEMO_*` records into the real keys; the
 *   real scope ignores those copies and its next write drops them.
 *
 * Settings (Req 3.6, 18.2)
 * - Language, demo mode, currency and the default tariff and emission factor
 *   are global, shared by both scopes. Language and demo mode keep their V6
 *   keys and raw string values (`Layout.tsx` reads the language key directly).
 * - Until the user enters a tariff or an emission factor, the getters return
 *   the `EXAMPLE_*` values with `isExample: true`. The UI must label them as
 *   editable examples and never present them as real data.
 * - Money (tariffs, `EnergyReading.costUsd`) is expressed in the configured
 *   currency; "usd" in legacy field names is historical. Changing the
 *   currency does not convert amounts that are already stored.
 *
 * Referential integrity (Req 19.5)
 * - Links: equipment -> installation, reading -> equipment, anomaly -> reading
 *   and equipment, finding -> equipment. `EnergyReading.installationId` is a
 *   copy that follows its equipment, so group by `Equipment.installationId`.
 * - The V6 `delete` methods remove one record and never cascade. To remove a
 *   parent, call `deleteInstallation` or `deleteEquipment` on a scoped store:
 *   they delete the children or move them to another parent.
 * - `snapshot()` leaves orphans out and counts them; `removeOrphans()`
 *   deletes them.
 *
 * Saved simulations (Req 11.6, 14.1, 18.4)
 * - Each scope keeps the Simulator results saved by the Simulation page
 *   (`ScopedStore.simulations`; `SimulationStorage` for the active scope), so
 *   the Dashboard and the Reports reuse them without calling the backend.
 * - A `SavedSimulation` is self-contained Projected_Data: the exact request,
 *   the backend response, the currency and the origin of each input. Its
 *   equipment link is informational, so deleting the equipment or its
 *   installation keeps it (it is not an orphan) and `snapshot()` leaves it
 *   out. Resetting the demo or loading a new demo dataset removes the demo
 *   simulations; real ones are never touched by the demo.
 *
 * Robustness (Req 19.1)
 * - Corrupt JSON reads as a missing key. Records that fail the structural
 *   checks are skipped on read (the next write of that list drops them) and
 *   rejected on write. Settings setters only store finite numbers in range.
 */

import type {
  Anomaly,
  DemoContextEvent,
  DemoDataset,
  DemoDatasetResponse,
  EnergyReading,
  Equipment,
  Finding,
  Installation,
  Language,
  EhdeResult,
  SavedEhdeAnalysis,
  SavedRecommendations,
  SavedSimulation,
  ScenarioResult,
  RecommendationResponse,
} from "./types";

// ============================================================================
// Keys
// ============================================================================

/** Data set that a store reads and writes (Req 16.5). */
export type DataScope = "real" | "demo";

/** Every localStorage key of the app. Real data keys never start with "energiaviva_demo_". */
export const STORAGE_KEYS = {
  /** The user's own records: the V6 keys plus findings and saved simulations. */
  real: {
    installations: "energiaviva_installations",
    equipment: "energiaviva_equipment",
    readings: "energiaviva_readings",
    anomalies: "energiaviva_anomalies",
    findings: "energiaviva_findings",
    simulations: "energiaviva_simulations",
    ehdeResults: "energiaviva_ehde_results",
    /** Last recommendation result (`SavedRecommendations`). */
    recommendations: "energiaviva_recommendations",
  },
  /** Synthetic demo dataset. `DemoStorage.reset()` removes these keys and nothing else. */
  demo: {
    installations: "energiaviva_demo_installations",
    equipment: "energiaviva_demo_equipment",
    readings: "energiaviva_demo_readings",
    anomalies: "energiaviva_demo_anomalies",
    findings: "energiaviva_demo_findings",
    simulations: "energiaviva_demo_simulations",
    ehdeResults: "energiaviva_demo_ehde_results",
    /** Last recommendation result (`SavedRecommendations`); removed by a reset or a new dataset. */
    recommendations: "energiaviva_demo_recommendations",
    groundTruth: "energiaviva_demo_ground_truth",
    meta: "energiaviva_demo_meta",
    /** Declared context events of the dataset (`DemoContextEvent[]`). */
    events: "energiaviva_demo_events",
    /** Guided tour progress (`DemoTourProgress`). */
    tour: "energiaviva_demo_tour",
    /** Equipment and measure preselected by the guided tour for the next page (`DemoTourFocus`). */
    tourFocus: "energiaviva_demo_tour_focus",
  },
  /** Global settings, shared by both scopes. */
  settings: {
    language: "energiaviva_language",
    /**
     * V6 key name, kept so the saved flag survives. It is a setting, not demo
     * data: `DemoStorage.reset()` leaves it alone.
     */
    demoMode: "energiaviva_demo_mode",
    currency: "energiaviva_currency",
    tariff: "energiaviva_default_tariff",
    carbonFactor: "energiaviva_default_carbon_factor",
  },
} as const;

/** Id prefix of the V6 demo records in `demo-data.ts`. Reserved: real records never use it. */
const DEMO_ID_PREFIX = "demo-";

// ============================================================================
// Safe localStorage access
// ============================================================================

/** Browser storage, or null during SSR/prerendering or when the browser blocks it. */
function getLocalStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readRaw(key: string): string | null {
  const storage = getLocalStorage();
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

/** Returns false when storage is unavailable or full (QuotaExceededError). */
function writeRaw(key: string, value: string): boolean {
  const storage = getLocalStorage();
  if (!storage) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function removeRaw(key: string): void {
  const storage = getLocalStorage();
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Storage is blocked, so there is nothing to remove.
  }
}

/** Parsed value, or null when the key is missing or holds corrupt JSON. */
function readJson(key: string): unknown {
  const raw = readRaw(key);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): boolean {
  try {
    const serialized = JSON.stringify(value);
    return typeof serialized === "string" && writeRaw(key, serialized);
  } catch {
    return false;
  }
}

// ============================================================================
// Structural checks
// ============================================================================
// Light checks: they reject what would break the views (missing ids,
// non-numeric magnitudes, unparsable dates, non-text lists). They do not check
// physical ranges; the forms validate those before saving (Req 3.7).

type Guard<T> = (value: unknown) => value is T;
type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isDateString(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isSeed(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isInstallation(value: unknown): value is Installation {
  return isRecord(value) && isId(value.id) && typeof value.name === "string";
}

function isEquipment(value: unknown): value is Equipment {
  return (
    isRecord(value) &&
    isId(value.id) &&
    isId(value.installationId) &&
    typeof value.name === "string" &&
    isFiniteNumber(value.powerRating)
  );
}

function isEnergyReading(value: unknown): value is EnergyReading {
  return (
    isRecord(value) &&
    isId(value.id) &&
    isId(value.equipmentId) &&
    isDateString(value.timestamp) &&
    isFiniteNumber(value.powerW) &&
    isFiniteNumber(value.durationH) &&
    isFiniteNumber(value.energyKwh) &&
    isFiniteNumber(value.costUsd) &&
    isFiniteNumber(value.carbonKgCo2)
  );
}

function isAnomaly(value: unknown): value is Anomaly {
  return isRecord(value) && isId(value.id) && isId(value.equipmentId) && isId(value.readingId);
}

function isFinding(value: unknown): value is Finding {
  return (
    isRecord(value) &&
    isId(value.equipmentId) &&
    isRecord(value.period) &&
    typeof value.classification === "string" &&
    typeof value.evidenceLevel === "string" &&
    isFiniteNumber(value.observedValue) &&
    isFiniteNumber(value.agreeingMethods) &&
    isRecord(value.physicalEvidence) &&
    isRecord(value.context) &&
    isRecord(value.dataQuality) &&
    isTextList(value.contributingAlgorithms) &&
    isTextList(value.possibleCauses) &&
    isTextList(value.demonstratedCauses) &&
    isTextList(value.suggestedActions) &&
    isTextList(value.limitations)
  );
}

/** Numeric fields that every `ScenarioResult` carries. */
const SCENARIO_RESULT_NUMBERS = [
  "base_energy_kwh",
  "simulated_energy_kwh",
  "savings_kwh",
  "savings_pct",
  "base_cost_usd",
  "simulated_cost_usd",
  "savings_usd",
  "base_co2_kg",
  "simulated_co2_kg",
  "savings_co2_kg",
  "avoided_loss_energy_kwh",
  "investment_usd",
] as const;

const SIMULATION_MODES: readonly string[] = ["measures", "alternative"];
const SIMULATION_POWER_SOURCES: readonly string[] = ["measured_mean", "nominal", "manual"];
const SIMULATION_HOURS_SOURCES: readonly string[] = ["schedule", "manual"];
const SIMULATION_REFERENCE_SOURCES: readonly string[] = ["installation", "settings", "example", "manual"];
const MEASURE_STATUSES: readonly string[] = ["applied", "not_computable"];

function isOneOf(value: unknown, allowed: readonly string[]): boolean {
  return typeof value === "string" && allowed.includes(value);
}

function isListOf(value: unknown, isItem: (item: unknown) => boolean): boolean {
  return Array.isArray(value) && value.every((item: unknown) => isItem(item));
}

/** Non-negative safe integer (a count). */
function isCount(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isSensitivityPair(value: unknown): boolean {
  return isRecord(value) && isFiniteNumber(value.low) && isFiniteNumber(value.high);
}

function isMeasureContribution(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.type === "string" &&
    isFiniteNumber(value.energy_savings_kwh) &&
    isFiniteNumber(value.cost_savings_usd) &&
    isFiniteNumber(value.co2_savings_kg) &&
    isFiniteNumber(value.investment_usd) &&
    isOneOf(value.status, MEASURE_STATUSES) &&
    typeof value.note === "string"
  );
}

/**
 * Structural check of a Simulator response (`ScenarioResult`): finite figures,
 * typed sensitivity and contributions, and `data_source: "simulated"`. The
 * Simulation page also applies it to the live backend response before showing
 * it, so a malformed response is never displayed or stored.
 */
export function isScenarioResult(value: unknown): value is ScenarioResult {
  if (!isRecord(value)) return false;
  const record: UnknownRecord = value;
  const { sensitivity } = record;
  return (
    SCENARIO_RESULT_NUMBERS.every((key) => isFiniteNumber(record[key])) &&
    (value.simple_payback_years === null || isFiniteNumber(value.simple_payback_years)) &&
    isRecord(sensitivity) &&
    isFiniteNumber(sensitivity.variation_pct) &&
    typeof sensitivity.unit === "string" &&
    isSensitivityPair(sensitivity.tariff_usd_kwh) &&
    isSensitivityPair(sensitivity.daily_hours) &&
    isSensitivityPair(sensitivity.efficiency) &&
    isListOf(value.measure_contributions, isMeasureContribution) &&
    isTextList(value.assumptions) &&
    isRecord(value.parameters) &&
    value.data_source === "simulated"
  );
}

function isScenarioStateRecord(value: unknown): boolean {
  return isRecord(value) && isFiniteNumber(value.power_w) && isFiniteNumber(value.daily_hours);
}

function isSimulationRequest(value: unknown, mode: unknown): boolean {
  if (
    !isRecord(value) ||
    !isScenarioStateRecord(value.base) ||
    !isFiniteNumber(value.period_days) ||
    !isFiniteNumber(value.tariff_usd_kwh) ||
    !isFiniteNumber(value.emission_factor)
  ) {
    return false;
  }
  if (mode === "alternative") return isScenarioStateRecord(value.alternative);
  return isListOf(value.measures, (measure) => isRecord(measure) && typeof measure.type === "string");
}

function isOptionalText(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

function isSavedSimulation(value: unknown): value is SavedSimulation {
  return (
    isRecord(value) &&
    isId(value.id) &&
    typeof value.name === "string" &&
    isDateString(value.createdAt) &&
    isOneOf(value.mode, SIMULATION_MODES) &&
    (value.equipmentId === undefined || isId(value.equipmentId)) &&
    isOptionalText(value.equipmentName) &&
    (value.installationId === undefined || isId(value.installationId)) &&
    isOptionalText(value.installationName) &&
    isOneOf(value.powerSource, SIMULATION_POWER_SOURCES) &&
    (value.readingsCount === undefined || isCount(value.readingsCount)) &&
    isOneOf(value.hoursSource, SIMULATION_HOURS_SOURCES) &&
    isValidCurrencyCode(value.currency) &&
    isOneOf(value.tariffSource, SIMULATION_REFERENCE_SOURCES) &&
    isOneOf(value.carbonFactorSource, SIMULATION_REFERENCE_SOURCES) &&
    isSimulationRequest(value.request, value.mode) &&
    isScenarioResult(value.result) &&
    value.dataSource === "simulated"
  );
}

function isBilingual(value: unknown): boolean {
  return isRecord(value) && typeof value.es === "string" && typeof value.en === "string";
}

function isEhdeFindingRecord(value: unknown): boolean {
  return (
    isRecord(value) &&
    isId(value.id) &&
    typeof value.classification === "string" &&
    isBilingual(value.classification_label) &&
    isRecord(value.period) &&
    isFiniteNumber(value.representative_index) &&
    isFiniteNumber(value.observed_value_w) &&
    Array.isArray(value.contributing_algorithms) &&
    Array.isArray(value.contributions_by_family) &&
    isRecord(value.physical_evidence) &&
    isRecord(value.context) &&
    isRecord(value.data_quality) &&
    Array.isArray(value.possible_causes) &&
    Array.isArray(value.suggested_actions) &&
    Array.isArray(value.limitations) &&
    isRecord(value.explanation) &&
    value.confirmed_fault === false
  );
}

/**
 * Structural check of an EHDE response (`EhdeResult`, output of
 * backend/app/services/ehde.py analyze). The Discovery page applies it to the
 * live response before showing or storing it, so a malformed response is
 * never displayed. `confirmed_fault` must be false.
 */
export function isEhdeResult(value: unknown): value is EhdeResult {
  if (!isRecord(value)) return false;
  const overall: unknown = value.overall;
  const perReading: unknown = value.per_reading;
  const comparison: unknown = value.method_comparison;
  const statistics: unknown = value.statistics;
  if (!isRecord(overall) || !isRecord(perReading) || !isRecord(comparison) || !isRecord(statistics)) return false;
  const timestamps: unknown = perReading.timestamps;
  const powers: unknown = perReading.measured_power_w;
  return (
    value.method === "ehde" &&
    (value.status === "completed" || value.status === "insufficient_information") &&
    isBilingual(value.notice) &&
    isRecord(value.equipment) &&
    isRecord(value.period) &&
    typeof overall.classification === "string" &&
    isBilingual(overall.summary) &&
    isRecord(value.summary) &&
    isListOf(value.findings, isEhdeFindingRecord) &&
    isRecord(comparison.methods) &&
    Array.isArray(timestamps) &&
    Array.isArray(powers) &&
    timestamps.length === powers.length &&
    isRecord(statistics.baseline) &&
    isRecord(value.weights) &&
    isRecord(value.data_quality) &&
    Array.isArray(value.limitations) &&
    value.confirmed_fault === false
  );
}

function isSavedEhdeAnalysis(value: unknown): value is SavedEhdeAnalysis {
  return (
    isRecord(value) &&
    isId(value.equipmentId) &&
    typeof value.equipmentName === "string" &&
    (value.installationId === undefined || isId(value.installationId)) &&
    isDateString(value.analyzedAt) &&
    isCount(value.readingsCount) &&
    isEhdeResult(value.result)
  );
}

// ============================================================================
// Collections
// ============================================================================

/** One list of records with string ids, inside one scope. */
export interface RecordCollection<T> {
  /** Valid records of the scope; [] during SSR or when the key is missing or corrupt. */
  load(): T[];
  /** Replaces the whole list. Writes nothing and returns false if any record is invalid. */
  save(items: T[]): boolean;
  /** Appends a record. Returns false if it is invalid or its id already exists. */
  add(item: T): boolean;
  /** Removes one record and leaves its children in place (V6 behaviour). Returns false if absent. */
  delete(id: string): boolean;
}

/** A collection whose records carry `updatedAt`. */
export interface EditableCollection<T> extends RecordCollection<T> {
  /** Merges `updates` (the id never changes) and refreshes `updatedAt`. Returns false if absent or if the result is invalid. */
  update(id: string, updates: Partial<T>): boolean;
}

export interface EquipmentCollection extends EditableCollection<Equipment> {
  getByInstallation(installationId: string): Equipment[];
}

export interface ReadingCollection extends RecordCollection<EnergyReading> {
  getByEquipment(equipmentId: string): EnergyReading[];
}

export interface AnomalyCollection extends RecordCollection<Anomaly> {
  /** Stamps `confirmedAt` and, when given, the reviewer notes. */
  confirm(id: string, notes?: string): boolean;
}

/** EHDE findings of one scope. A Finding has no id, so findings are grouped by equipment. */
export interface FindingCollection {
  load(): Finding[];
  /** Replaces the whole list. Writes nothing and returns false if any finding is invalid. */
  save(findings: Finding[]): boolean;
  add(finding: Finding): boolean;
  getByEquipment(equipmentId: string): Finding[];
  /** Replaces the findings of one equipment, e.g. after re-running the EHDE. Every item must belong to it. */
  replaceForEquipment(equipmentId: string, findings: Finding[]): boolean;
}

/**
 * Last full EHDE result of each equipment in one scope (map equipmentId ->
 * record), so the Dashboard, the Recommendations and the Reports can reuse it.
 */
export interface EhdeResultCollection {
  /** Valid saved results, any order. */
  loadAll(): SavedEhdeAnalysis[];
  /** Saved result of one equipment, or null. */
  get(equipmentId: string): SavedEhdeAnalysis | null;
  /** Replaces the saved result of `record.equipmentId`. False if invalid, or storage unavailable or full. */
  save(record: SavedEhdeAnalysis): boolean;
  /** Removes the results of these equipment ids. True when nothing had to be written or the write succeeded. */
  remove(equipmentIds: readonly string[]): boolean;
}

function createEhdeResultCollection(key: string): EhdeResultCollection {
  const loadMap = (): Record<string, SavedEhdeAnalysis> => {
    const data = readJson(key);
    const map: Record<string, SavedEhdeAnalysis> = {};
    if (!isRecord(data)) return map;
    for (const [equipmentId, record] of Object.entries(data)) {
      if (isSavedEhdeAnalysis(record) && record.equipmentId === equipmentId) map[equipmentId] = record;
    }
    return map;
  };
  const owns = (map: object, id: string) => Object.prototype.hasOwnProperty.call(map, id);
  return {
    loadAll: () => Object.values(loadMap()),
    get: (equipmentId) => {
      const map = loadMap();
      return owns(map, equipmentId) ? map[equipmentId] : null;
    },
    save: (record) => {
      if (!isSavedEhdeAnalysis(record)) return false;
      const map = loadMap();
      map[record.equipmentId] = record;
      return writeJson(key, map);
    },
    remove: (equipmentIds) => {
      const map = loadMap();
      let changed = false;
      for (const id of equipmentIds) {
        if (owns(map, id)) {
          delete map[id];
          changed = true;
        }
      }
      return !changed || writeJson(key, map);
    },
  };
}

function createRecordCollection<T extends { id: string }>(
  key: string,
  isValid: Guard<T>,
  scope: DataScope,
): RecordCollection<T> {
  // The real scope refuses the reserved demo id prefix (see the header).
  const accepts = (value: unknown): value is T =>
    isValid(value) && (scope === "demo" || !value.id.startsWith(DEMO_ID_PREFIX));

  const load = (): T[] => {
    const data = readJson(key);
    return Array.isArray(data) ? data.filter(accepts) : [];
  };

  const save = (items: T[]): boolean =>
    Array.isArray(items) && items.every(accepts) && writeJson(key, items);

  return {
    load,
    save,
    add: (item) => {
      if (!accepts(item)) return false;
      const items = load();
      if (items.some((existing) => existing.id === item.id)) return false;
      items.push(item);
      return save(items);
    },
    delete: (id) => {
      const items = load();
      const next = items.filter((item) => item.id !== id);
      return next.length < items.length && save(next);
    },
  };
}

function createEditableCollection<T extends { id: string; updatedAt: string }>(
  key: string,
  isValid: Guard<T>,
  scope: DataScope,
): EditableCollection<T> {
  const base = createRecordCollection(key, isValid, scope);
  return {
    ...base,
    update: (id, updates) => {
      const items = base.load();
      const index = items.findIndex((item) => item.id === id);
      if (index === -1) return false;
      const current = items[index];
      items[index] = { ...current, ...updates, id: current.id, updatedAt: new Date().toISOString() };
      return base.save(items); // save() validates the merged record
    },
  };
}

function createEquipmentCollection(key: string, scope: DataScope): EquipmentCollection {
  const base = createEditableCollection<Equipment>(key, isEquipment, scope);
  return {
    ...base,
    getByInstallation: (installationId) =>
      base.load().filter((item) => item.installationId === installationId),
  };
}

function createReadingCollection(key: string, scope: DataScope): ReadingCollection {
  const base = createRecordCollection<EnergyReading>(key, isEnergyReading, scope);
  return {
    ...base,
    getByEquipment: (equipmentId) => base.load().filter((item) => item.equipmentId === equipmentId),
  };
}

function createAnomalyCollection(key: string, scope: DataScope): AnomalyCollection {
  const base = createRecordCollection<Anomaly>(key, isAnomaly, scope);
  return {
    ...base,
    confirm: (id, notes) => {
      const items = base.load();
      const index = items.findIndex((item) => item.id === id);
      if (index === -1) return false;
      items[index] = {
        ...items[index],
        confirmedAt: new Date().toISOString(),
        ...(notes ? { notes } : {}),
      };
      return base.save(items);
    },
  };
}

function createFindingCollection(key: string): FindingCollection {
  const load = (): Finding[] => {
    const data = readJson(key);
    return Array.isArray(data) ? data.filter(isFinding) : [];
  };

  const save = (findings: Finding[]): boolean =>
    Array.isArray(findings) && findings.every(isFinding) && writeJson(key, findings);

  return {
    load,
    save,
    add: (finding) => isFinding(finding) && save([...load(), finding]),
    getByEquipment: (equipmentId) => load().filter((item) => item.equipmentId === equipmentId),
    replaceForEquipment: (equipmentId, findings) =>
      Array.isArray(findings) &&
      findings.every((item) => isFinding(item) && item.equipmentId === equipmentId) &&
      save([...load().filter((item) => item.equipmentId !== equipmentId), ...findings]),
  };
}

// ============================================================================
// Scoped stores: referential integrity and snapshots (Req 19.5)
// ============================================================================

/** Number of records per kind. */
export interface RecordCounts {
  installations: number;
  equipment: number;
  readings: number;
  anomalies: number;
  findings: number;
}

/**
 * Outcome of a change that spans several records. It is not transactional,
 * but children are written before their parent, so a failed write never
 * leaves orphans behind.
 */
export interface MutationResult {
  ok: boolean;
  /** Set only when `ok` is false. */
  error?: "storage_unavailable" | "not_found" | "invalid_target" | "write_failed";
  /** Records deleted, the parent included. Zero on failure, although earlier writes may already be stored. */
  removed: RecordCounts;
  /** Records moved to `DeleteOptions.reassignTo`. Zero on failure. */
  reassigned: RecordCounts;
}

/** How `deleteInstallation` and `deleteEquipment` treat the children. */
export interface DeleteOptions {
  /** Id of another parent of the same kind and scope that receives the children. Omit it to delete them. */
  reassignTo?: string;
}

/** Consistent view of one scope: records whose parent is missing are left out and counted. */
export interface DataSnapshot {
  scope: DataScope;
  installations: Installation[];
  /** Equipment whose installation exists. */
  equipment: Equipment[];
  /** Readings whose equipment is in `equipment`. */
  readings: EnergyReading[];
  /** Anomalies whose equipment and reading are in the snapshot. */
  anomalies: Anomaly[];
  /** Findings whose equipment is in `equipment`. */
  findings: Finding[];
  /** Records left out because a parent is missing; `installations` is always 0. */
  orphans: RecordCounts;
}

/** All the data of one scope. */
export interface ScopedStore {
  readonly scope: DataScope;
  readonly installations: EditableCollection<Installation>;
  readonly equipment: EquipmentCollection;
  readonly readings: ReadingCollection;
  readonly anomalies: AnomalyCollection;
  readonly findings: FindingCollection;
  /**
   * Simulator results saved by the Simulation page. Self-contained: the cascade
   * deletes, `snapshot()` and `removeOrphans()` do not touch them (see the header).
   */
  readonly simulations: RecordCollection<SavedSimulation>;
  /**
   * Last full EHDE result per equipment, saved by the Discovery page.
   * `deleteEquipment` and `deleteInstallation` remove the results of the
   * deleted equipment; `snapshot()` does not include them.
   */
  readonly ehdeResults: EhdeResultCollection;
  /** Records that a cascade delete of that parent would remove, to show before asking for confirmation. */
  getDependents(parent: "installation" | "equipment", id: string): RecordCounts;
  /**
   * Deletes an installation. By default it also deletes its equipment with
   * their readings, anomalies and findings. With `reassignTo` it moves the
   * equipment, and the `installationId` copy of their readings, instead.
   */
  deleteInstallation(id: string, options?: DeleteOptions): MutationResult;
  /**
   * Deletes equipment. By default it also deletes its readings, anomalies and
   * findings. With `reassignTo` it moves the readings and anomalies to that
   * equipment and deletes the findings, which describe the removed series.
   */
  deleteEquipment(id: string, options?: DeleteOptions): MutationResult;
  /** Deletes a reading and its anomalies. Findings stay; re-run the EHDE to refresh them. */
  deleteReading(id: string): MutationResult;
  /** Orphan-free view of the scope. */
  snapshot(): DataSnapshot;
  /** Deletes the records that `snapshot()` counts as orphans. */
  removeOrphans(): MutationResult;
}

/** Children that remain, and how many go, when some equipment and readings are deleted. */
interface RemovalPlan {
  readings: EnergyReading[];
  anomalies: Anomaly[];
  findings: Finding[];
  removed: RecordCounts;
}

function zeroCounts(): RecordCounts {
  return { installations: 0, equipment: 0, readings: 0, anomalies: 0, findings: 0 };
}

function failure(error: NonNullable<MutationResult["error"]>): MutationResult {
  return { ok: false, error, removed: zeroCounts(), reassigned: zeroCounts() };
}

function createScopedStore(scope: DataScope): ScopedStore {
  const keys = STORAGE_KEYS[scope];
  const installations = createEditableCollection<Installation>(keys.installations, isInstallation, scope);
  const equipment = createEquipmentCollection(keys.equipment, scope);
  const readings = createReadingCollection(keys.readings, scope);
  const anomalies = createAnomalyCollection(keys.anomalies, scope);
  const findings = createFindingCollection(keys.findings);
  const simulations = createRecordCollection<SavedSimulation>(keys.simulations, isSavedSimulation, scope);
  const ehdeResults = createEhdeResultCollection(keys.ehdeResults);

  const planRemoval = (equipmentIds: ReadonlySet<string>, readingIds: ReadonlySet<string>): RemovalPlan => {
    const allReadings = readings.load();
    const allAnomalies = anomalies.load();
    const allFindings = findings.load();
    const removedReadingIds = new Set(
      allReadings
        .filter((reading) => equipmentIds.has(reading.equipmentId) || readingIds.has(reading.id))
        .map((reading) => reading.id),
    );
    const keptReadings = allReadings.filter((reading) => !removedReadingIds.has(reading.id));
    const keptAnomalies = allAnomalies.filter(
      (anomaly) => !equipmentIds.has(anomaly.equipmentId) && !removedReadingIds.has(anomaly.readingId),
    );
    const keptFindings = allFindings.filter((finding) => !equipmentIds.has(finding.equipmentId));
    return {
      readings: keptReadings,
      anomalies: keptAnomalies,
      findings: keptFindings,
      removed: {
        installations: 0,
        equipment: 0,
        readings: allReadings.length - keptReadings.length,
        anomalies: allAnomalies.length - keptAnomalies.length,
        findings: allFindings.length - keptFindings.length,
      },
    };
  };

  // Deepest records first, so a failed write never orphans anything.
  const applyRemoval = (plan: RemovalPlan): boolean =>
    (plan.removed.findings === 0 || findings.save(plan.findings)) &&
    (plan.removed.anomalies === 0 || anomalies.save(plan.anomalies)) &&
    (plan.removed.readings === 0 || readings.save(plan.readings));

  const getDependents = (parent: "installation" | "equipment", id: string): RecordCounts => {
    const equipmentIds =
      parent === "installation"
        ? new Set(equipment.getByInstallation(id).map((item) => item.id))
        : new Set([id]);
    const plan = planRemoval(equipmentIds, new Set<string>());
    return { ...plan.removed, equipment: parent === "installation" ? equipmentIds.size : 0 };
  };

  const deleteInstallation = (id: string, options: DeleteOptions = {}): MutationResult => {
    if (!getLocalStorage()) return failure("storage_unavailable");
    const allInstallations = installations.load();
    if (!allInstallations.some((item) => item.id === id)) return failure("not_found");
    const targetId = options.reassignTo;
    if (
      targetId !== undefined &&
      (targetId === id || !allInstallations.some((item) => item.id === targetId))
    ) {
      return failure("invalid_target");
    }

    const allEquipment = equipment.load();
    const childIds = new Set(
      allEquipment.filter((item) => item.installationId === id).map((item) => item.id),
    );
    let removed = zeroCounts();
    const reassigned = zeroCounts();

    if (targetId === undefined) {
      const plan = planRemoval(childIds, new Set<string>());
      const remainingEquipment = allEquipment.filter((item) => !childIds.has(item.id));
      if (!applyRemoval(plan) || (childIds.size > 0 && !equipment.save(remainingEquipment))) {
        return failure("write_failed");
      }
      removed = { ...plan.removed, equipment: childIds.size };
    } else {
      const now = new Date().toISOString();
      const movedEquipment = allEquipment.map((item) =>
        childIds.has(item.id) ? { ...item, installationId: targetId, updatedAt: now } : item,
      );
      let movedReadings = 0;
      const nextReadings = readings.load().map((reading) => {
        if (!childIds.has(reading.equipmentId) || reading.installationId === undefined) return reading;
        movedReadings += 1;
        return { ...reading, installationId: targetId };
      });
      if (
        (childIds.size > 0 && !equipment.save(movedEquipment)) ||
        (movedReadings > 0 && !readings.save(nextReadings))
      ) {
        return failure("write_failed");
      }
      reassigned.equipment = childIds.size;
      reassigned.readings = movedReadings;
    }

    if (targetId === undefined && !ehdeResults.remove(Array.from(childIds))) {
      return failure("write_failed");
    }
    if (!installations.save(allInstallations.filter((item) => item.id !== id))) {
      return failure("write_failed");
    }
    return { ok: true, removed: { ...removed, installations: 1 }, reassigned };
  };

  const deleteEquipment = (id: string, options: DeleteOptions = {}): MutationResult => {
    if (!getLocalStorage()) return failure("storage_unavailable");
    const allEquipment = equipment.load();
    if (!allEquipment.some((item) => item.id === id)) return failure("not_found");
    const targetId = options.reassignTo;
    const target =
      targetId === undefined ? undefined : allEquipment.find((item) => item.id === targetId);
    if (targetId !== undefined && (targetId === id || target === undefined)) {
      return failure("invalid_target");
    }

    let removed = zeroCounts();
    const reassigned = zeroCounts();

    if (target === undefined) {
      const plan = planRemoval(new Set([id]), new Set<string>());
      if (!applyRemoval(plan)) return failure("write_failed");
      removed = plan.removed;
    } else {
      // Findings describe the removed equipment's own series: delete them, do not move them.
      const allFindings = findings.load();
      const keptFindings = allFindings.filter((finding) => finding.equipmentId !== id);
      let movedReadings = 0;
      const nextReadings = readings.load().map((reading) => {
        if (reading.equipmentId !== id) return reading;
        movedReadings += 1;
        return reading.installationId === undefined
          ? { ...reading, equipmentId: target.id }
          : { ...reading, equipmentId: target.id, installationId: target.installationId };
      });
      let movedAnomalies = 0;
      const nextAnomalies = anomalies.load().map((anomaly) => {
        if (anomaly.equipmentId !== id) return anomaly;
        movedAnomalies += 1;
        return { ...anomaly, equipmentId: target.id };
      });
      const removedFindings = allFindings.length - keptFindings.length;
      if (
        (removedFindings > 0 && !findings.save(keptFindings)) ||
        (movedReadings > 0 && !readings.save(nextReadings)) ||
        (movedAnomalies > 0 && !anomalies.save(nextAnomalies))
      ) {
        return failure("write_failed");
      }
      removed = { ...removed, findings: removedFindings };
      reassigned.readings = movedReadings;
      reassigned.anomalies = movedAnomalies;
    }

    // The saved EHDE result describes the removed equipment's own series, like its findings.
    if (!ehdeResults.remove([id])) return failure("write_failed");
    if (!equipment.save(allEquipment.filter((item) => item.id !== id))) {
      return failure("write_failed");
    }
    return { ok: true, removed: { ...removed, equipment: 1 }, reassigned };
  };

  const deleteReading = (id: string): MutationResult => {
    if (!getLocalStorage()) return failure("storage_unavailable");
    if (!readings.load().some((reading) => reading.id === id)) return failure("not_found");
    const plan = planRemoval(new Set<string>(), new Set([id]));
    if (!applyRemoval(plan)) return failure("write_failed");
    return { ok: true, removed: plan.removed, reassigned: zeroCounts() };
  };

  const snapshot = (): DataSnapshot => {
    const allInstallations = installations.load();
    const installationIds = new Set(allInstallations.map((item) => item.id));
    const allEquipment = equipment.load();
    const linkedEquipment = allEquipment.filter((item) => installationIds.has(item.installationId));
    const equipmentIds = new Set(linkedEquipment.map((item) => item.id));
    const allReadings = readings.load();
    const linkedReadings = allReadings.filter((reading) => equipmentIds.has(reading.equipmentId));
    const readingIds = new Set(linkedReadings.map((reading) => reading.id));
    const allAnomalies = anomalies.load();
    const linkedAnomalies = allAnomalies.filter(
      (anomaly) => equipmentIds.has(anomaly.equipmentId) && readingIds.has(anomaly.readingId),
    );
    const allFindings = findings.load();
    const linkedFindings = allFindings.filter((finding) => equipmentIds.has(finding.equipmentId));
    return {
      scope,
      installations: allInstallations,
      equipment: linkedEquipment,
      readings: linkedReadings,
      anomalies: linkedAnomalies,
      findings: linkedFindings,
      orphans: {
        installations: 0,
        equipment: allEquipment.length - linkedEquipment.length,
        readings: allReadings.length - linkedReadings.length,
        anomalies: allAnomalies.length - linkedAnomalies.length,
        findings: allFindings.length - linkedFindings.length,
      },
    };
  };

  const removeOrphans = (): MutationResult => {
    if (!getLocalStorage()) return failure("storage_unavailable");
    const current = snapshot();
    const { orphans } = current;
    const ok =
      (orphans.findings === 0 || findings.save(current.findings)) &&
      (orphans.anomalies === 0 || anomalies.save(current.anomalies)) &&
      (orphans.readings === 0 || readings.save(current.readings)) &&
      (orphans.equipment === 0 || equipment.save(current.equipment));
    return ok
      ? { ok: true, removed: { ...orphans }, reassigned: zeroCounts() }
      : failure("write_failed");
  };

  return {
    scope,
    installations,
    equipment,
    readings,
    anomalies,
    findings,
    simulations,
    ehdeResults,
    getDependents,
    deleteInstallation,
    deleteEquipment,
    deleteReading,
    snapshot,
    removeOrphans,
  };
}

// ============================================================================
// Demo dataset (Req 16.3, 16.4, 16.5)
// ============================================================================

/** Provenance of the stored demo dataset. */
export interface DemoMeta {
  /** Seed passed to GET /api/demo/dataset; null when unknown. Non-negative integer, no unit. */
  seed: number | null;
  /** When the dataset was stored, ISO 8601. */
  loadedAt: string;
}

/** Outcome of `DemoStorage.saveDataset`. */
export interface DemoSaveResult {
  /** False when storage is unavailable or full; the demo keys are then left empty. */
  ok: boolean;
  /** Records stored. `anomalies` and `findings` are always 0: no detection results are preloaded (Req 16.4). */
  stored: RecordCounts;
  /** Records skipped because they failed the structural checks or repeated an id. */
  rejected: RecordCounts;
}

/** The demo scope plus dataset operations. */
export interface DemoStore extends ScopedStore {
  /**
   * Replaces the whole demo scope with `dataset`: the backend response of
   * GET /api/demo/dataset (`DemoDatasetResponse`, adapted by
   * `adaptDemoResponse`, which calculates energy, cost and CO₂ locally) or a
   * dataset already in the frontend shape. When `seed` is omitted the
   * response's `metadata.seed` is kept.
   * Declared operating states (extra_shift, high_load…) and `peak_power_w`
   * are kept as they are; the declared events go to their own demo key.
   * Every reading is labelled `dataSource: "demo"`, earlier demo records,
   * anomalies, findings and saved simulations are dropped, and the ground truth goes to its own
   * key. Real data is never touched. It does not switch demo mode on.
   */
  saveDataset(dataset: DemoDataset | DemoDatasetResponse, seed?: number): DemoSaveResult;
  /** The stored dataset with its ground truth, as stored; null when the demo scope is empty. */
  loadDataset(): DemoDataset | null;
  /** Whether the demo scope holds any installation, equipment or reading. */
  hasDataset(): boolean;
  /**
   * Ground truth: equipment id -> 0-based indices of the real anomalies in that
   * equipment's readings ordered by timestamp. Use it only to compare results
   * after the user runs the detectors; never send it to them (Req 16.3).
   */
  getGroundTruth(): Record<string, number[]>;
  /**
   * Declared context events of the dataset (maintenance and the like), all of
   * them or those of one equipment, in stored order. They are declared context
   * for `context.events` of the EHDE, never detection results.
   */
  getEvents(equipmentId?: string): DemoContextEvent[];
  getMeta(): DemoMeta | null;
  /**
   * Resets the demo (Req 16.5): removes every `STORAGE_KEYS.demo` key. Real
   * data and settings, demo mode included, stay untouched; call
   * `SettingsStorage.setDemoMode(false)` to go back to the real data.
   */
  reset(): void;
}

/** Valid records with unique ids (the first occurrence wins) and how many were skipped. */
function keepValidUnique<T extends { id: string }>(
  raw: unknown,
  isValid: Guard<T>,
): { items: T[]; rejected: number } {
  const list: unknown[] = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const items: T[] = [];
  for (const value of list) {
    if (isValid(value) && !seen.has(value.id)) {
      seen.add(value.id);
      items.push(value);
    }
  }
  return { items, rejected: list.length - items.length };
}

function sanitizeGroundTruth(value: unknown): Record<string, number[]> {
  const result: Record<string, number[]> = {};
  if (!isRecord(value)) return result;
  for (const [equipmentId, indices] of Object.entries(value)) {
    if (!Array.isArray(indices)) continue;
    result[equipmentId] = indices.filter(
      (index): index is number => typeof index === "number" && Number.isSafeInteger(index) && index >= 0,
    );
  }
  return result;
}

// ---------------------------------------------------------------------------
// Adapter from the backend contract (GET /api/demo/dataset, schemas_demo.py)
// ---------------------------------------------------------------------------

/** True when `value` has the snake_case shape of `DemoDatasetResponse` (backend keys). */
function isDemoResponse(value: unknown): value is UnknownRecord {
  if (!isRecord(value) || !isRecord(value.metadata)) return false;
  const readings: unknown = value.readings;
  if (!Array.isArray(readings)) return false;
  const first: unknown = readings[0];
  return readings.length === 0 || (isRecord(first) && "reading_id" in first);
}

function optionalNumber(value: unknown): number | undefined {
  return isFiniteNumber(value) ? value : undefined;
}

function textOr(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

/**
 * Backend operating states (`OperatingStateCode` of demo_generator.py) kept as
 * they are, so the EHDE receives the declared regime unchanged (Req 7.3).
 */
const DEMO_STATES: ReadonlySet<string> = new Set<NonNullable<EnergyReading["operatingState"]>>([
  "normal",
  "extra_shift",
  "high_load",
  "maintenance",
]);

/** `ContextEventType` values of schemas_ehde.py. */
const CONTEXT_EVENT_TYPES: readonly string[] = [
  "maintenance",
  "schedule_change",
  "load_change",
  "production_change",
  "equipment_change",
  "ambient_change",
  "other",
];

function isDemoContextEvent(value: unknown): value is DemoContextEvent {
  return (
    isRecord(value) &&
    isId(value.id) &&
    isId(value.equipmentId) &&
    isDateString(value.timestamp) &&
    isOneOf(value.type, CONTEXT_EVENT_TYPES) &&
    isOptionalText(value.description)
  );
}

/**
 * Backend demo dataset → `DemoDataset`. Energy, cost and emissions are not in
 * the response: they are Calculated_Data computed here with E = P·t/1000 (kWh),
 * cost = E × tariff and CO₂ = E × factor, using the resolved tariff and
 * emission factor (`resolveTariff` / `resolveCarbonFactor`, example values
 * until the user sets them) and recorded in each reading. The ground truth
 * labels (reading_id → category) become equipment id → 0-based indices, in
 * time order, of the readings whose category `is_anomaly`. Records that do not
 * fit are left as they are, so the structural checks reject and count them.
 */
function adaptDemoResponse(raw: UnknownRecord, loadedAt: string): DemoDataset {
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const installations = list(raw.installations).map((item): unknown => {
    if (!isRecord(item)) return item;
    const type = item.type;
    return {
      id: item.installation_id,
      name: item.name,
      location: textOr(item.location, ""),
      type: type === "residential" || type === "commercial" || type === "industrial" ? type : undefined,
      createdAt: loadedAt,
      updatedAt: loadedAt,
      active: true,
    };
  });
  const equipment = list(raw.equipment).map((item): unknown => {
    if (!isRecord(item)) return item;
    const rawSchedule: unknown = item.declared_schedule;
    const schedule: UnknownRecord = isRecord(rawSchedule) ? rawSchedule : {};
    const startHour: unknown = schedule.start_hour;
    const endHour: unknown = schedule.end_hour;
    const days: unknown = schedule.days;
    return {
      id: item.equipment_id,
      installationId: item.installation_id,
      name: item.name,
      type: textOr(item.type, "other"),
      powerRating: item.nominal_power_w,
      serialNumber: textOr(item.serial_number, ""),
      operationFactor: optionalNumber(item.operation_factor),
      declaredSchedule:
        isFiniteNumber(startHour) && isFiniteNumber(endHour)
          ? {
              startHour,
              endHour,
              days: Array.isArray(days) ? days.filter(isFiniteNumber) : undefined,
            }
          : undefined,
      createdAt: loadedAt,
      updatedAt: loadedAt,
      active: true,
    };
  });

  const tariff = resolveTariff(null);
  const carbon = resolveCarbonFactor(null);
  const currency = SettingsStorage.getCurrency();
  const readings = list(raw.readings).map((item): unknown => {
    if (!isRecord(item)) return item;
    const powerW = item.measured_power_w;
    const durationH = item.duration_h;
    if (!isFiniteNumber(powerW) || !isFiniteNumber(durationH)) return {}; // rejected by the checks
    const energyKwh = (powerW * durationH) / 1000;
    const state = textOr(item.operating_state, "");
    const loadLevel = optionalNumber(item.load_level);
    const notes = textOr(item.notes, "");
    const peak = optionalNumber(item.peak_power_w);
    return {
      id: item.reading_id,
      equipmentId: item.equipment_id,
      installationId: item.installation_id,
      timestamp: item.timestamp,
      powerW,
      durationH,
      energyKwh,
      costUsd: energyKwh * tariff.value,
      carbonKgCo2: energyKwh * carbon.value,
      activePowerW: optionalNumber(item.active_power_w),
      apparentPowerVA: optionalNumber(item.apparent_power_va),
      peakPowerW: peak !== undefined && peak > 0 ? peak : undefined,
      currentA: optionalNumber(item.current_a),
      resistanceOhm: optionalNumber(item.resistance_ohm),
      usefulOutputW: optionalNumber(item.useful_output_w),
      operatingState: DEMO_STATES.has(state) ? state : undefined,
      // Fraction in [0, 2] → % in [0, 200]: a declared high load may exceed 100 % (EHDE accepts it).
      loadLevelPct: loadLevel !== undefined && loadLevel >= 0 && loadLevel <= 2 ? loadLevel * 100 : undefined,
      notes: notes || undefined,
      currency,
      tariffPerKwh: tariff.value,
      tariffSource: tariff.source,
      carbonFactorKgPerKwh: carbon.value,
      carbonFactorSource: carbon.source,
      dataSource: "demo",
      createdAt: loadedAt,
    };
  });

  const groundTruth: Record<string, number[]> = {};
  const asRecord = (value: unknown): UnknownRecord => (isRecord(value) ? value : {});
  const truth = asRecord(raw.ground_truth);
  const labels = asRecord(truth.labels);
  const categories = asRecord(truth.categories);
  const isAnomalyCategory = (code: unknown): boolean => {
    if (typeof code !== "string") return false;
    const definition = categories[code];
    return isRecord(definition) && definition.is_anomaly === true;
  };
  const byEquipment = new Map<string, { id: string; time: number }[]>();
  for (const item of list(raw.readings)) {
    if (!isRecord(item)) continue;
    const equipmentId: unknown = item.equipment_id;
    const readingId: unknown = item.reading_id;
    if (!isId(equipmentId) || !isId(readingId)) continue;
    const series = byEquipment.get(equipmentId) ?? [];
    series.push({ id: readingId, time: Date.parse(textOr(item.timestamp, "")) });
    byEquipment.set(equipmentId, series);
  }
  byEquipment.forEach((series, equipmentId) => {
    series.sort((a, b) => a.time - b.time); // stable: the backend already sends them in time order
    groundTruth[equipmentId] = series
      .map((entry, index) => (isAnomalyCategory(labels[entry.id]) ? index : -1))
      .filter((index) => index >= 0);
  });

  const events = list(raw.events).map((item): unknown => {
    if (!isRecord(item)) return item;
    return {
      id: item.event_id,
      equipmentId: item.equipment_id,
      installationId: isId(item.installation_id) ? item.installation_id : undefined,
      timestamp: item.timestamp,
      type: item.type,
      description: typeof item.description === "string" ? item.description : undefined,
      descriptionEn: typeof item.description_en === "string" ? item.description_en : undefined,
    };
  });

  return {
    installations: installations as Installation[],
    equipment: equipment as Equipment[],
    readings: readings as EnergyReading[],
    ground_truth: groundTruth,
    events: events as DemoContextEvent[],
  };
}

function clearDemoKeys(): void {
  for (const key of Object.values(STORAGE_KEYS.demo)) removeRaw(key);
}

function readGroundTruth(): Record<string, number[]> {
  return sanitizeGroundTruth(readJson(STORAGE_KEYS.demo.groundTruth));
}

function readDemoEvents(): DemoContextEvent[] {
  return keepValidUnique(readJson(STORAGE_KEYS.demo.events), isDemoContextEvent).items;
}

function readDemoMeta(): DemoMeta | null {
  const value = readJson(STORAGE_KEYS.demo.meta);
  if (!isRecord(value)) return null;
  const { seed, loadedAt } = value;
  if (!isDateString(loadedAt)) return null;
  return { seed: isSeed(seed) ? seed : null, loadedAt };
}

function createDemoStore(): DemoStore {
  const store = createScopedStore("demo");

  const saveDataset = (dataset: DemoDataset | DemoDatasetResponse, seed?: number): DemoSaveResult => {
    const notSaved = (): DemoSaveResult => ({ ok: false, stored: zeroCounts(), rejected: zeroCounts() });
    if (!getLocalStorage()) return notSaved();

    // The dataset comes from the network, so it is checked as untrusted input.
    // The backend contract (snake_case) is adapted first; the frontend shape passes as is.
    const input: unknown = dataset;
    const loadedAt = new Date().toISOString();
    const adapted: unknown = isDemoResponse(input) ? adaptDemoResponse(input, loadedAt) : input;
    const source: UnknownRecord = isRecord(adapted) ? adapted : {};
    const installations = keepValidUnique(source.installations, isInstallation);
    const equipment = keepValidUnique(source.equipment, isEquipment);
    const readings = keepValidUnique(source.readings, isEnergyReading);
    const demoReadings = readings.items.map((reading) => ({ ...reading, dataSource: "demo" as const }));
    const events = keepValidUnique(source.events, isDemoContextEvent);
    const metadata: unknown = isDemoResponse(input) ? input.metadata : undefined;
    const responseSeed: unknown = isRecord(metadata) ? metadata.seed : undefined;
    const meta: DemoMeta = {
      seed: isSeed(seed) ? seed : isSeed(responseSeed) ? responseSeed : null,
      loadedAt,
    };

    clearDemoKeys(); // fresh start: no earlier demo records, anomalies, findings or simulations
    const ok =
      store.installations.save(installations.items) &&
      store.equipment.save(equipment.items) &&
      store.readings.save(demoReadings) &&
      writeJson(STORAGE_KEYS.demo.groundTruth, sanitizeGroundTruth(source.ground_truth)) &&
      writeJson(STORAGE_KEYS.demo.events, events.items) &&
      writeJson(STORAGE_KEYS.demo.meta, meta);
    if (!ok) {
      clearDemoKeys(); // never leave half a dataset behind
      return notSaved();
    }
    return {
      ok: true,
      stored: {
        ...zeroCounts(),
        installations: installations.items.length,
        equipment: equipment.items.length,
        readings: demoReadings.length,
      },
      rejected: {
        ...zeroCounts(),
        installations: installations.rejected,
        equipment: equipment.rejected,
        readings: readings.rejected,
      },
    };
  };

  const loadDataset = (): DemoDataset | null => {
    const installations = store.installations.load();
    const equipment = store.equipment.load();
    const readings = store.readings.load();
    if (installations.length === 0 && equipment.length === 0 && readings.length === 0) return null;
    return { installations, equipment, readings, ground_truth: readGroundTruth(), events: readDemoEvents() };
  };

  return {
    ...store,
    saveDataset,
    loadDataset,
    hasDataset: () => loadDataset() !== null,
    getGroundTruth: readGroundTruth,
    getEvents: (equipmentId?: string): DemoContextEvent[] => {
      const events = readDemoEvents();
      return equipmentId === undefined ? events : events.filter((event) => event.equipmentId === equipmentId);
    },
    getMeta: readDemoMeta,
    reset: clearDemoKeys,
  };
}

/** The user's own data, whatever the demo mode. */
export const RealStorage: ScopedStore = createScopedStore("real");

/** The synthetic demo data, whatever the demo mode. */
export const DemoStorage: DemoStore = createDemoStore();

// ============================================================================
// Guided tour of the demo (Req 23): progress and cross-page preselection
// ============================================================================

/** Steps of the guided tour, in order. */
export const DEMO_TOUR_STEPS = ["explore", "analyze", "understand", "simulate", "compare", "impact"] as const;
export type DemoTourStep = (typeof DEMO_TOUR_STEPS)[number];

/** Tour progress, stored in the demo scope (removed by `DemoStorage.reset()` and by a new dataset). */
export interface DemoTourProgress {
  /** Step shown in the tour panel. */
  current: DemoTourStep;
  /**
   * Steps the person marked as seen. Steps backed by data (analysis, two
   * simulations) are also derived from storage by the tour; this list only
   * records the ones that have no data of their own (explore, understand, impact).
   */
  seen: DemoTourStep[];
  /** Whether the tour panel is open. */
  open: boolean;
}

/**
 * Preselection handed from the tour to the next page. Simple mechanism: the
 * tour writes it before navigating; the Discovery and Simulation pages read it
 * once when they mount in demo mode (`getFocus()`, then `clearFocus()`) and
 * preselect the equipment (and, on the Simulation page, add the suggested
 * measure to the form). It never carries
 * results: the person still runs every algorithm.
 */
export interface DemoTourFocus {
  /** Equipment to preselect (`Equipment.id`). */
  equipmentId: string;
  /** Simulator measure to add to the form (`MeasureType` of the Simulation page), if any. */
  measureType?: string;
  /** Written at, ISO 8601. */
  setAt: string;
}

function isTourStep(value: unknown): value is DemoTourStep {
  return isOneOf(value, DEMO_TOUR_STEPS);
}

/** Tour state of the demo scope. Only demo keys are touched. */
export const DemoTourStorage = {
  getProgress: (): DemoTourProgress => {
    const value = readJson(STORAGE_KEYS.demo.tour);
    const record: UnknownRecord = isRecord(value) ? value : {};
    const seen: unknown[] = Array.isArray(record.seen) ? record.seen : [];
    return {
      current: isTourStep(record.current) ? record.current : "explore",
      seen: DEMO_TOUR_STEPS.filter((step) => seen.includes(step)),
      open: record.open === true,
    };
  },
  setProgress: (progress: DemoTourProgress): boolean =>
    writeJson(STORAGE_KEYS.demo.tour, {
      current: isTourStep(progress.current) ? progress.current : "explore",
      seen: DEMO_TOUR_STEPS.filter((step) => progress.seen.includes(step)),
      open: progress.open === true,
    }),
  /** Writes the preselection for the next page. */
  setFocus: (equipmentId: string, measureType?: string): boolean =>
    isId(equipmentId) &&
    writeJson(STORAGE_KEYS.demo.tourFocus, {
      equipmentId,
      ...(typeof measureType === "string" && measureType ? { measureType } : {}),
      setAt: new Date().toISOString(),
    }),
  /** Reads the preselection without removing it; null when there is none. */
  getFocus: (): DemoTourFocus | null => readTourFocus(),
  /**
   * Removes the preselection. A page reads it with `getFocus()` in a `useState`
   * initializer and clears it in an effect, so it is applied once.
   */
  clearFocus: (): void => removeRaw(STORAGE_KEYS.demo.tourFocus),
};

function readTourFocus(): DemoTourFocus | null {
  const value = readJson(STORAGE_KEYS.demo.tourFocus);
  if (!isRecord(value) || !isId(value.equipmentId) || !isDateString(value.setAt)) return null;
  return {
    equipmentId: value.equipmentId,
    ...(typeof value.measureType === "string" ? { measureType: value.measureType } : {}),
    setAt: value.setAt,
  };
}

// ============================================================================
// Settings: global, shared by both scopes (Req 3.6, 18.2)
// ============================================================================

/** Currency used until the user picks one, ISO 4217. It matches the legacy "usd" names of the backend fields. */
export const DEFAULT_CURRENCY = "USD";

/**
 * EXAMPLE tariff, in the configured currency per kWh. Illustrative only: it is
 * not the tariff of any utility and it is not converted when the currency
 * changes. Label it as an editable example (Req 3.6). V6 hard-coded the same
 * value in ReadingsPage.
 */
export const EXAMPLE_TARIFF_PER_KWH = 0.12;

/**
 * EXAMPLE grid emission factor, kg CO2/kWh. Illustrative only: it is not the
 * factor of any real grid. Label it as an editable example (Req 3.6). V6
 * hard-coded the same value in ReadingsPage.
 */
export const EXAMPLE_CARBON_FACTOR_KG_PER_KWH = 0.5;

/** A number that falls back to a built-in example until the user enters one (Req 3.6). */
export interface EditableValue {
  /** The value, in the unit stated by the function that returned it. */
  value: number;
  /** True while `value` is the built-in example: label it as an editable example. */
  isExample: boolean;
}

/** Origin of a resolved tariff or emission factor. */
export type ValueSource = "installation" | "settings" | "example";

/** An `EditableValue` plus where it came from. */
export interface ResolvedValue extends EditableValue {
  source: ValueSource;
}

/** ISO 4217 style code: three uppercase letters, e.g. "USD", "EUR", "ARS". */
export function isValidCurrencyCode(code: unknown): code is string {
  return typeof code === "string" && /^[A-Z]{3}$/.test(code);
}

/** Tariff in currency/kWh: finite and > 0, as the backend requires. */
export function isValidTariff(value: unknown): value is number {
  return isFiniteNumber(value) && value > 0;
}

/** Emission factor in kg CO2/kWh: finite and >= 0, as the backend requires. */
export function isValidCarbonFactor(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0;
}

const SETTINGS_KEYS = STORAGE_KEYS.settings;

/** Global settings. Setters return false, and store nothing, when the value is invalid or storage is unavailable. */
export const SettingsStorage = {
  /** UI language; "es" when unset or invalid. */
  getLanguage: (): Language => {
    const raw = readRaw(SETTINGS_KEYS.language);
    return raw === "es" || raw === "en" ? raw : "es";
  },
  /** Stored as the raw string that `Layout.tsx` reads. */
  setLanguage: (lang: Language): boolean =>
    (lang === "es" || lang === "en") && writeRaw(SETTINGS_KEYS.language, lang),
  /** Whether the demo scope is the active one. */
  getDemoMode: (): boolean => readRaw(SETTINGS_KEYS.demoMode) === "true",
  /** Switches the active scope. It never copies, moves or deletes records. */
  setDemoMode: (enabled: boolean): boolean =>
    writeRaw(SETTINGS_KEYS.demoMode, enabled === true ? "true" : "false"),
  /** Configured currency code (Req 18.2); `DEFAULT_CURRENCY` when unset or invalid. */
  getCurrency: (): string => {
    const raw = readRaw(SETTINGS_KEYS.currency);
    return isValidCurrencyCode(raw) ? raw : DEFAULT_CURRENCY;
  },
  /** Trims and upper-cases `code`, then stores it if it is a three-letter code. */
  setCurrency: (code: string): boolean => {
    const normalized = typeof code === "string" ? code.trim().toUpperCase() : "";
    return isValidCurrencyCode(normalized) && writeRaw(SETTINGS_KEYS.currency, normalized);
  },
  /** Default tariff, configured currency per kWh: the user's value, or the example. */
  getTariff: (): EditableValue => {
    const stored = readJson(SETTINGS_KEYS.tariff);
    return isValidTariff(stored)
      ? { value: stored, isExample: false }
      : { value: EXAMPLE_TARIFF_PER_KWH, isExample: true };
  },
  /** Stores the user's default tariff; it must be finite and > 0. */
  setTariff: (value: number): boolean => isValidTariff(value) && writeJson(SETTINGS_KEYS.tariff, value),
  /** Goes back to the example tariff. */
  resetTariff: (): void => removeRaw(SETTINGS_KEYS.tariff),
  /** Default emission factor, kg CO2/kWh: the user's value, or the example. */
  getCarbonFactor: (): EditableValue => {
    const stored = readJson(SETTINGS_KEYS.carbonFactor);
    return isValidCarbonFactor(stored)
      ? { value: stored, isExample: false }
      : { value: EXAMPLE_CARBON_FACTOR_KG_PER_KWH, isExample: true };
  },
  /** Stores the user's default emission factor; it must be finite and >= 0. */
  setCarbonFactor: (value: number): boolean =>
    isValidCarbonFactor(value) && writeJson(SETTINGS_KEYS.carbonFactor, value),
  /** Goes back to the example emission factor. */
  resetCarbonFactor: (): void => removeRaw(SETTINGS_KEYS.carbonFactor),
};

/**
 * Tariff for a calculation, configured currency per kWh: the installation's
 * own valid tariff, else the user's default, else the example (Req 3.6). In
 * demo mode every value is synthetic and the demo banner must say so (Req 16.4).
 */
export function resolveTariff(installation?: Pick<Installation, "tariff"> | null): ResolvedValue {
  if (installation && isValidTariff(installation.tariff)) {
    return { value: installation.tariff, isExample: false, source: "installation" };
  }
  const fallback = SettingsStorage.getTariff();
  return { ...fallback, source: fallback.isExample ? "example" : "settings" };
}

/**
 * Emission factor for a calculation, kg CO2/kWh: the installation's own valid
 * factor, else the user's default, else the example (Req 3.6).
 */
export function resolveCarbonFactor(
  installation?: Pick<Installation, "carbonFactor"> | null,
): ResolvedValue {
  if (installation && isValidCarbonFactor(installation.carbonFactor)) {
    return { value: installation.carbonFactor, isExample: false, source: "installation" };
  }
  const fallback = SettingsStorage.getCarbonFactor();
  return { ...fallback, source: fallback.isExample ? "example" : "settings" };
}

// ============================================================================
// Active scope
// ============================================================================

/** "demo" while demo mode is on, "real" otherwise (and during SSR). */
export function getActiveScope(): DataScope {
  return SettingsStorage.getDemoMode() ? "demo" : "real";
}

export function getScopedStore(scope: DataScope): ScopedStore {
  return scope === "demo" ? DemoStorage : RealStorage;
}

export function getActiveStore(): ScopedStore {
  return getScopedStore(getActiveScope());
}

/** Orphan-free snapshot of the active scope; its `scope` field says whether the data is real or demo. */
export function getActiveDataset(): DataSnapshot {
  return getActiveStore().snapshot();
}

// ============================================================================
// V6-compatible facades: they act on the active scope
// ============================================================================

/** Installations of the active scope. */
export const InstallationStorage = {
  save: (installations: Installation[]): boolean => getActiveStore().installations.save(installations),
  load: (): Installation[] => getActiveStore().installations.load(),
  add: (installation: Installation): boolean => getActiveStore().installations.add(installation),
  update: (id: string, updates: Partial<Installation>): boolean =>
    getActiveStore().installations.update(id, updates),
  /** Removes only the installation; use `getActiveStore().deleteInstallation` to handle its children. */
  delete: (id: string): boolean => getActiveStore().installations.delete(id),
};

/** Equipment of the active scope. */
export const EquipmentStorage = {
  save: (equipment: Equipment[]): boolean => getActiveStore().equipment.save(equipment),
  load: (): Equipment[] => getActiveStore().equipment.load(),
  add: (item: Equipment): boolean => getActiveStore().equipment.add(item),
  update: (id: string, updates: Partial<Equipment>): boolean =>
    getActiveStore().equipment.update(id, updates),
  /** Removes only the equipment; use `getActiveStore().deleteEquipment` to handle its children. */
  delete: (id: string): boolean => getActiveStore().equipment.delete(id),
  getByInstallation: (installationId: string): Equipment[] =>
    getActiveStore().equipment.getByInstallation(installationId),
};

/** Readings of the active scope. */
export const ReadingStorage = {
  save: (readings: EnergyReading[]): boolean => getActiveStore().readings.save(readings),
  load: (): EnergyReading[] => getActiveStore().readings.load(),
  add: (reading: EnergyReading): boolean => getActiveStore().readings.add(reading),
  /** Removes only the reading; use `getActiveStore().deleteReading` to remove its anomalies too. */
  delete: (id: string): boolean => getActiveStore().readings.delete(id),
  getByEquipment: (equipmentId: string): EnergyReading[] =>
    getActiveStore().readings.getByEquipment(equipmentId),
};

/** Anomalies of the active scope. */
export const AnomalyStorage = {
  save: (anomalies: Anomaly[]): boolean => getActiveStore().anomalies.save(anomalies),
  load: (): Anomaly[] => getActiveStore().anomalies.load(),
  add: (anomaly: Anomaly): boolean => getActiveStore().anomalies.add(anomaly),
  delete: (id: string): boolean => getActiveStore().anomalies.delete(id),
  confirm: (id: string, notes?: string): boolean => getActiveStore().anomalies.confirm(id, notes),
};

/** EHDE findings of the active scope. */
export const FindingStorage = {
  save: (findings: Finding[]): boolean => getActiveStore().findings.save(findings),
  load: (): Finding[] => getActiveStore().findings.load(),
  add: (finding: Finding): boolean => getActiveStore().findings.add(finding),
  getByEquipment: (equipmentId: string): Finding[] =>
    getActiveStore().findings.getByEquipment(equipmentId),
  replaceForEquipment: (equipmentId: string, findings: Finding[]): boolean =>
    getActiveStore().findings.replaceForEquipment(equipmentId, findings),
};

/**
 * Last full EHDE result per equipment in the active scope (Discovery page), for
 * the Dashboard, the Recommendations and the Reports. Every finding in it is a
 * pattern that requires technical review, never a confirmed fault.
 */
export const EhdeResultStorage = {
  loadAll: (): SavedEhdeAnalysis[] => getActiveStore().ehdeResults.loadAll(),
  get: (equipmentId: string): SavedEhdeAnalysis | null => getActiveStore().ehdeResults.get(equipmentId),
  save: (record: SavedEhdeAnalysis): boolean => getActiveStore().ehdeResults.save(record),
  remove: (equipmentIds: readonly string[]): boolean => getActiveStore().ehdeResults.remove(equipmentIds),
};

/**
 * Saved Simulator results of the active scope, for the Simulation page, the
 * Dashboard and the Reports. Every record is Projected_Data (Req 11.6).
 */
export const SimulationStorage = {
  /** Valid saved simulations of the active scope, in save order. */
  load: (): SavedSimulation[] => getActiveStore().simulations.load(),
  /** Appends one; false if it is invalid, its id exists or storage is full. */
  add: (simulation: SavedSimulation): boolean => getActiveStore().simulations.add(simulation),
  delete: (id: string): boolean => getActiveStore().simulations.delete(id),
};

// ============================================================================
// Recommendations (Req 13): last result per scope, for the Reports and the Dashboard
// ============================================================================

const RECOMMENDATION_DOMAINS: readonly string[] = [
  "home",
  "shop",
  "motor",
  "pump",
  "compressor",
  "refrigeration",
  "hvac",
  "industrial",
];
const RECOMMENDATION_LEVELS: readonly string[] = ["low", "medium", "high"];
const RECOMMENDATION_IMPACTS: readonly string[] = ["none", "low", "medium", "high", "not_quantified"];
const RECOMMENDATION_KINDS: readonly string[] = ["corrective", "improvement", "data_collection"];
const EVIDENCE_LEVELS: readonly string[] = ["insufficient", "low", "medium", "high"];

function isNullableNumber(value: unknown): boolean {
  return value === null || isFiniteNumber(value);
}

function isRecommendationRecord(value: unknown): boolean {
  return (
    isRecord(value) &&
    isId(value.id) &&
    typeof value.catalog_id === "string" &&
    isOneOf(value.kind, RECOMMENDATION_KINDS) &&
    isOneOf(value.domain, RECOMMENDATION_DOMAINS) &&
    isBilingual(value.title) &&
    isBilingual(value.description) &&
    typeof value.source_ref === "string" &&
    isTextList(value.source_finding_ids) &&
    isTextList(value.source_simulation_ids) &&
    isTextList(value.source_measure_types) &&
    isBilingual(value.rationale) &&
    isListOf(value.confirming_information, isBilingual) &&
    isOneOf(value.energy_impact, RECOMMENDATION_IMPACTS) &&
    isOneOf(value.economic_impact, RECOMMENDATION_IMPACTS) &&
    isOneOf(value.environmental_impact, RECOMMENDATION_IMPACTS) &&
    isNullableNumber(value.energy_savings_kwh) &&
    isNullableNumber(value.cost_savings_usd) &&
    isNullableNumber(value.co2_savings_kg) &&
    (value.quantified_by_simulation_id === null || typeof value.quantified_by_simulation_id === "string") &&
    isOneOf(value.investment, RECOMMENDATION_LEVELS) &&
    isNullableNumber(value.investment_usd) &&
    isNullableNumber(value.simple_payback_years) &&
    isOneOf(value.complexity, RECOMMENDATION_LEVELS) &&
    (value.evidence_level === null || isOneOf(value.evidence_level, EVIDENCE_LEVELS)) &&
    isOneOf(value.priority, RECOMMENDATION_LEVELS) &&
    isCount(value.priority_score) &&
    typeof value.requires_qualified_professional === "boolean" &&
    (value.safety_notice === null || isBilingual(value.safety_notice)) &&
    value.automated_action === false &&
    isBilingual(value.notice)
  );
}

/**
 * Structural check of a Recommendation_Engine response
 * (schemas_recommendations.py `RecommendationResponse`). The Recommendations
 * page applies it to the live response before showing or storing it.
 */
export function isRecommendationResponse(value: unknown): value is RecommendationResponse {
  return (
    isRecord(value) &&
    isListOf(value.recommendations, isRecommendationRecord) &&
    isCount(value.count) &&
    isBilingual(value.priority_rule) &&
    isBilingual(value.notice) &&
    isTextList(value.assumptions)
  );
}

function isSavedRecommendations(value: unknown): value is SavedRecommendations {
  return (
    isRecord(value) &&
    isDateString(value.generatedAt) &&
    isListOf(
      value.findings,
      (item) =>
        isRecord(item) &&
        isId(item.id) &&
        isId(item.equipmentId) &&
        typeof item.equipmentName === "string" &&
        isId(item.findingId) &&
        typeof item.classification === "string" &&
        isBilingual(item.classificationLabel) &&
        typeof item.timestamp === "string",
    ) &&
    isListOf(
      value.simulations,
      (item) =>
        isRecord(item) &&
        isId(item.id) &&
        typeof item.name === "string" &&
        isOptionalText(item.equipmentName) &&
        isValidCurrencyCode(item.currency),
    ) &&
    isRecommendationResponse(value.result)
  );
}

/**
 * Last recommendation result of a scope (Recommendations page), for the
 * Reports and the Dashboard. Without `scope` it acts on the active scope. The
 * demo key is removed by `DemoStorage.reset()` and by a new demo dataset.
 * Recommendations are proposals for review; nothing is applied automatically.
 */
export const RecommendationStorage = {
  /** Saved result, or null when missing, corrupt or during SSR. */
  load: (scope: DataScope = getActiveScope()): SavedRecommendations | null => {
    const value = readJson(STORAGE_KEYS[scope].recommendations);
    return isSavedRecommendations(value) ? value : null;
  },
  /** Replaces the saved result. False if invalid, or storage unavailable or full. */
  save: (record: SavedRecommendations, scope: DataScope = getActiveScope()): boolean =>
    isSavedRecommendations(record) && writeJson(STORAGE_KEYS[scope].recommendations, record),
  clear: (scope: DataScope = getActiveScope()): void => removeRaw(STORAGE_KEYS[scope].recommendations),
};

/** Removes every ENERGIAVIVA key: real data, demo data and settings. Irreversible: confirm with the user first. */
export function clearAllData(): void {
  const keys: string[] = [
    ...Object.values(STORAGE_KEYS.real),
    ...Object.values(STORAGE_KEYS.demo),
    ...Object.values(STORAGE_KEYS.settings),
  ];
  for (const key of keys) removeRaw(key);
}
