"use client";

/**
 * ENERGIAVIVA AI - Readings page ("Registro de consumos"), V7 rewrite.
 *
 * Backend contract (Req 2.1, 3.8, 6.2, 6.3, 6.5)
 * - Energy, cost and CO2 always come from POST /api/calculations/{energy,
 *   cost,carbon}; the value is read from `result`. The power factor and the
 *   Joule losses are requested only when the reading carries both of their
 *   variables. A reading is stored only after every requested calculation
 *   succeeded: nothing is calculated in the browser as a fallback.
 * - Before calculating, GET /health (HealthAPI.connection, 5 s timeout) tells
 *   a sleeping free-tier backend apart from one that is down; while it wakes
 *   up the page keeps probing for about a minute and a half.
 *
 * Reference values (Req 3.6, 18.2)
 * - Tariff and emission factor: the installation's own value, else the user's
 *   default from Settings, else the built-in example (resolveTariff /
 *   resolveCarbonFactor). Example values are labelled wherever they show, and
 *   each reading keeps the value, its origin and the currency it used.
 *
 * Storage (Req 1.3, 16.5, 19.5)
 * - The page works on the active scope: the user's real data, or the demo
 *   scope while demo mode is on. Deleting uses the scoped cascade delete
 *   (the reading and its anomalies). Orphan readings are not shown.
 *
 * Hydration
 * - The server render and hydration show the loading state; storage is read
 *   only in the browser (useSyncExternalStore + useMemo) and read again after
 *   each change through a revision counter, so no effect sets state.
 */

import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent, InputHTMLAttributes, ReactNode } from "react";
import { useLanguage, useNavigation } from "@/components/Layout";
import Card from "@/components/Card";
import Button from "@/components/Button";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons";
import { Input, TextArea } from "@/components/Input";
import { Alert, Dialog, EmptyState, Field, LoadingState, Section, Select, Table } from "@/components/ui";
import { Badge as ProvenanceBadge } from "@/components/dashboard";
import type { BadgeKind } from "@/components/dashboard";
import {
  DEFAULT_CURRENCY,
  SettingsStorage,
  getActiveScope,
  getScopedStore,
  isValidCurrencyCode,
  resolveCarbonFactor,
  resolveTariff,
} from "@/lib/storage";
import type { DataScope, ResolvedValue, ValueSource } from "@/lib/storage";
import { API_BASE, APIError, EnergyAPI, HealthAPI } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { TranslationParams } from "@/lib/i18n";
import { colors } from "@/lib/effects";
import type {
  CalculationResponse,
  EnergyReading,
  Equipment,
  Installation,
  Language,
  OperatingState,
} from "@/lib/types";

// ============================================================================
// Limits (Req 3.7, 19.1)
// ============================================================================

/**
 * Highest measured, active or useful power accepted, W (1 GW). No single
 * consuming equipment reaches it; the bound catches typing errors such as an
 * extra group of zeros.
 */
const MAX_POWER_W = 1_000_000_000;

/** Highest apparent power accepted, VA (1 GVA), for the same reason. */
const MAX_APPARENT_POWER_VA = 1_000_000_000;

/**
 * Longest duration of one reading, h: one year (365 d × 24 h = 8760 h). A
 * reading is one measurement period; longer spans go in several readings.
 */
const MAX_DURATION_H = 8760;

/** Highest current accepted, A (100 kA). */
const MAX_CURRENT_A = 100_000;

/** Highest conductor resistance accepted, Ω (1 MΩ). */
const MAX_RESISTANCE_OHM = 1_000_000;

/** The declared load level is a share of the capacity, % in [0, 100]. */
const MAX_LOAD_LEVEL_PCT = 100;

/** Longest note, characters. */
const MAX_NOTES_LENGTH = 500;

/** How far a reading time may run ahead of the browser clock (drift), ms. */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/**
 * Health probes while a sleeping backend wakes up. Render's free plan needs
 * about a minute; each probe waits up to 5 s (HealthAPI.connection) plus a
 * 3 s pause, so the page keeps trying for about a minute and a half.
 */
const WAKE_MAX_ATTEMPTS = 12;

/** Pause between two health probes, ms. */
const WAKE_RETRY_DELAY_MS = 3000;

/**
 * PowerShell commands that start the local backend from the project folder.
 * uvicorn must run inside `backend/` so that the `app` package is importable.
 */
const BACKEND_START_COMMANDS = [
  "cd backend",
  ".\\venv\\Scripts\\python.exe -m uvicorn app.main:app --reload",
];

/** Operating states offered in the form, in display order. */
const OPERATING_STATES: readonly OperatingState[] = [
  "normal",
  "startup",
  "partial_load",
  "full_load",
  "standby",
  "maintenance",
  "extra_shift",
  "high_load",
];

// ============================================================================
// Types
// ============================================================================

type PowerUnit = "W" | "kW";

/** Raw form values, as typed. */
interface ReadingForm {
  equipmentId: string;
  power: string;
  powerUnit: PowerUnit;
  durationH: string;
  /** Local date and time: the value of <input type="datetime-local">. */
  timestamp: string;
  activePowerW: string;
  apparentPowerVA: string;
  currentA: string;
  resistanceOhm: string;
  usefulOutputW: string;
  operatingState: OperatingState | "";
  loadLevelPct: string;
  notes: string;
}

type FieldName = keyof ReadingForm;

/** An i18n key and its placeholder values, translated at render time so it follows language changes. */
interface Message {
  key: string;
  params?: TranslationParams;
}

type FieldErrors = Partial<Record<FieldName, Message>>;

/** Why a submission failed. */
interface ErrorInfo extends Message {
  /** Raw detail from APIError.detail or the browser. Not translated. */
  detail?: string;
  /** Show how to start the local backend. */
  backendHint: boolean;
}

/** Progress of a submission. */
type Phase =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "waking"; attempt: number }
  | { kind: "calculating" };

/** Tariff and emission factor that a calculation uses. */
interface ReferencePair {
  tariff: ResolvedValue;
  carbonFactor: ResolvedValue;
}

/** What the page shows, read from the active scope. */
interface PageData {
  /** Revision that produced this read; it changes after every edit. */
  revision: number;
  scope: DataScope;
  installations: Installation[];
  /** Equipment whose installation exists. */
  equipment: Equipment[];
  /** Readings whose equipment exists. */
  readings: EnergyReading[];
  /** Readings left out because their equipment or installation is missing. */
  hiddenReadings: number;
  /** Configured currency, ISO 4217. */
  currency: string;
  /** Tariff and emission factor a new reading would use, per installation id. */
  references: Record<string, ReferencePair>;
  /** Tariff and emission factor without an installation: settings or example. */
  defaultReferences: ReferencePair;
}

/** Validated input, with the power normalised to W. */
interface ValidReading {
  equipment: Equipment;
  powerW: number;
  durationH: number;
  /** ISO 8601. */
  timestamp: string;
  activePowerW?: number;
  apparentPowerVA?: number;
  currentA?: number;
  resistanceOhm?: number;
  usefulOutputW?: number;
  operatingState?: OperatingState;
  loadLevelPct?: number;
  notes?: string;
}

/** Backend responses for one reading; null when the variables were not given. */
interface BackendResults {
  energy: CalculationResponse;
  cost: CalculationResponse;
  carbon: CalculationResponse;
  powerFactor: CalculationResponse | null;
  jouleLosses: CalculationResponse | null;
}

/** The last saved reading with the backend formulas, for the result card. */
interface SavedResult {
  reading: EnergyReading;
  equipmentName: string;
  /** Null when the installation could not be found. */
  installationName: string | null;
  nominalPowerW: number | null;
  scope: DataScope;
  results: BackendResults;
}

interface Notice extends Message {
  type: "success" | "error";
  /** i18n key of the failure reason, filled into `{reason}`. */
  reasonKey?: string;
}

interface PendingDelete {
  id: string;
  /** Anomalies linked to the reading, deleted with it. */
  anomalies: number;
}

const EMPTY_FORM: ReadingForm = {
  equipmentId: "",
  power: "",
  powerUnit: "W",
  durationH: "",
  timestamp: "",
  activePowerW: "",
  apparentPowerVA: "",
  currentA: "",
  resistanceOhm: "",
  usefulOutputW: "",
  operatingState: "",
  loadLevelPct: "",
  notes: "",
};

/** Fields of the collapsible optional section. */
const OPTIONAL_FIELDS: readonly FieldName[] = [
  "activePowerW",
  "apparentPowerVA",
  "currentA",
  "resistanceOhm",
  "usefulOutputW",
  "operatingState",
  "loadLevelPct",
  "notes",
];

// ============================================================================
// Browser detection without effects
// ============================================================================

const subscribeToNothing = () => () => {};
const getBrowserSnapshot = () => true;
const getServerSnapshot = () => false;

/** False on the server and during hydration, true afterwards: storage can then be read without a hydration mismatch. */
function useIsBrowser(): boolean {
  return useSyncExternalStore(subscribeToNothing, getBrowserSnapshot, getServerSnapshot);
}

// ============================================================================
// Formatting
// ============================================================================

function localeOf(lang: Language): string {
  return lang === "es" ? "es-AR" : "en-US";
}

/** Number with a precision that suits its size, so small values do not round to zero. */
function formatQuantity(value: number, lang: Language): string {
  const abs = Math.abs(value);
  const options: Intl.NumberFormatOptions =
    abs !== 0 && abs < 1
      ? { maximumSignificantDigits: 4 }
      : { maximumFractionDigits: abs >= 100 ? 1 : 3 };
  return new Intl.NumberFormat(localeOf(lang), options).format(value);
}

/** Amount followed by its ISO code; amounts below 1 keep three significant digits. */
function formatMoney(value: number, currency: string, lang: Language): string {
  const abs = Math.abs(value);
  const options: Intl.NumberFormatOptions =
    abs !== 0 && abs < 1
      ? { maximumSignificantDigits: 3 }
      : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return `${new Intl.NumberFormat(localeOf(lang), options).format(value)} ${currency}`;
}

/** Power in W below 1 kW, in kW from 1 kW up (display only; values are stored in W). */
function formatPower(powerW: number, lang: Language): string {
  return Math.abs(powerW) >= 1000
    ? `${formatQuantity(powerW / 1000, lang)} kW`
    : `${formatQuantity(powerW, lang)} W`;
}

function formatDateTime(iso: string, lang: Language): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return iso;
  return new Intl.DateTimeFormat(localeOf(lang), { dateStyle: "short", timeStyle: "short" }).format(time);
}

/** Value for <input type="datetime-local">: local time, to the minute. */
function toDateTimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

// ============================================================================
// Parsing and validation (Req 3.4, 3.7, 19.1)
// ============================================================================

type ParsedNumber =
  | { kind: "empty" }
  | { kind: "invalid" }
  | { kind: "infinite" }
  | { kind: "ok"; value: number };

/** Plain decimal number with "." or "," as separator and an optional exponent. */
const NUMBER_PATTERN = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)([eE][+-]?\d+)?$/;

/** Parses a typed number; rejects NaN, Infinity and anything that is not a plain number. */
function parseNumber(raw: string): ParsedNumber {
  const text = raw.trim();
  if (text === "") return { kind: "empty" };
  if (!NUMBER_PATTERN.test(text)) return { kind: "invalid" };
  const value = Number(text.replace(",", "."));
  if (Number.isNaN(value)) return { kind: "invalid" };
  if (!Number.isFinite(value)) return { kind: "infinite" };
  return { kind: "ok", value };
}

/**
 * Normalises a power to W (Req 3.4). The kW conversion is rounded to the µW,
 * so 1.1 kW gives 1100 W instead of 1100.0000000000002 W.
 */
function toWatts(value: number, unit: PowerUnit): number {
  return unit === "kW" ? Math.round(value * 1_000_000_000) / 1_000_000 : value;
}

interface NumberRule {
  required: boolean;
  /** True: the value must be > 0. False: it must be >= 0. */
  positive: boolean;
  max: number;
  /** `max` with its unit, for the error message. */
  maxLabel: string;
}

interface NumberCheck {
  value?: number;
  error?: Message;
}

function checkNumber(raw: string, rule: NumberRule): NumberCheck {
  const parsed = parseNumber(raw);
  if (parsed.kind === "empty") return rule.required ? { error: { key: "validation.required" } } : {};
  if (parsed.kind === "invalid") return { error: { key: "validation.number" } };
  if (parsed.kind === "infinite") return { error: { key: "validation.finite" } };
  const { value } = parsed;
  if (rule.positive ? value <= 0 : value < 0) {
    return { error: { key: rule.positive ? "validation.positive" : "validation.nonNegative" } };
  }
  if (value > rule.max) return { error: { key: "validation.max", params: { max: rule.maxLabel } } };
  return { value };
}

function toOperatingState(value: string): OperatingState | "" {
  return OPERATING_STATES.find((state) => state === value) ?? "";
}

type Validation = { ok: true; value: ValidReading } | { ok: false; errors: FieldErrors };

/** Checks every field; `now` is the browser time in ms, used to reject future readings. */
function validateForm(form: ReadingForm, equipment: Equipment[], lang: Language, now: number): Validation {
  const errors: FieldErrors = {};
  const limit = (max: number, unit: string) => `${formatQuantity(max, lang)} ${unit}`;

  const selected = equipment.find((item) => item.id === form.equipmentId);
  if (!selected) {
    errors.equipmentId = { key: form.equipmentId ? "readings.error.equipmentMissing" : "validation.equipment" };
  }

  const powerMax = form.powerUnit === "kW" ? MAX_POWER_W / 1000 : MAX_POWER_W;
  const power = checkNumber(form.power, {
    required: true,
    positive: true,
    max: powerMax,
    maxLabel: limit(powerMax, form.powerUnit),
  });
  if (power.error) errors.power = power.error;
  const powerW = power.value === undefined ? undefined : toWatts(power.value, form.powerUnit);
  if (powerW !== undefined && powerW <= 0) errors.power = { key: "validation.positive" };

  const duration = checkNumber(form.durationH, {
    required: true,
    positive: true,
    max: MAX_DURATION_H,
    maxLabel: limit(MAX_DURATION_H, "h"),
  });
  if (duration.error) errors.durationH = duration.error;

  let timestamp: string | undefined;
  if (form.timestamp.trim() === "") {
    errors.timestamp = { key: "validation.required" };
  } else {
    // A datetime-local value has no offset, so it is read as local time.
    const time = new Date(form.timestamp).getTime();
    if (Number.isNaN(time)) errors.timestamp = { key: "validation.date" };
    else if (time > now + FUTURE_TOLERANCE_MS) errors.timestamp = { key: "validation.future" };
    else timestamp = new Date(time).toISOString();
  }

  const optional = (raw: string, positive: boolean, max: number, unit: string) =>
    checkNumber(raw, { required: false, positive, max, maxLabel: limit(max, unit) });
  const active = optional(form.activePowerW, false, MAX_POWER_W, "W");
  const apparent = optional(form.apparentPowerVA, true, MAX_APPARENT_POWER_VA, "VA");
  const current = optional(form.currentA, false, MAX_CURRENT_A, "A");
  const resistance = optional(form.resistanceOhm, false, MAX_RESISTANCE_OHM, "Ω");
  const useful = optional(form.usefulOutputW, false, MAX_POWER_W, "W");
  const load = optional(form.loadLevelPct, false, MAX_LOAD_LEVEL_PCT, "%");
  if (active.error) errors.activePowerW = active.error;
  if (apparent.error) errors.apparentPowerVA = apparent.error;
  if (active.value !== undefined && apparent.value !== undefined && active.value > apparent.value) {
    // The backend rejects a power factor above 1 as physically impossible.
    errors.activePowerW = { key: "validation.activeAboveApparent" };
  }
  if (current.error) errors.currentA = current.error;
  if (resistance.error) errors.resistanceOhm = resistance.error;
  if (useful.error) errors.usefulOutputW = useful.error;
  if (load.error) errors.loadLevelPct = load.error;

  const notes = form.notes.trim();
  if (notes.length > MAX_NOTES_LENGTH) {
    errors.notes = { key: "validation.notesLength", params: { max: MAX_NOTES_LENGTH } };
  }
  const operatingState = toOperatingState(form.operatingState);

  if (
    Object.keys(errors).length > 0 ||
    !selected ||
    powerW === undefined ||
    duration.value === undefined ||
    timestamp === undefined
  ) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      equipment: selected,
      powerW,
      durationH: duration.value,
      timestamp,
      ...(active.value !== undefined ? { activePowerW: active.value } : {}),
      ...(apparent.value !== undefined ? { apparentPowerVA: apparent.value } : {}),
      ...(current.value !== undefined ? { currentA: current.value } : {}),
      ...(resistance.value !== undefined ? { resistanceOhm: resistance.value } : {}),
      ...(useful.value !== undefined ? { usefulOutputW: useful.value } : {}),
      ...(operatingState !== "" ? { operatingState } : {}),
      ...(load.value !== undefined ? { loadLevelPct: load.value } : {}),
      ...(notes !== "" ? { notes } : {}),
    },
  };
}

// ============================================================================
// Stored data (read defensively: localStorage may hold edited records)
// ============================================================================

/** A stored optional number, or undefined when missing or corrupt. */
function storedNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function storedText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/** Currency of a stored cost; readings saved before V7 were calculated in USD. */
function storedCurrency(reading: EnergyReading): string {
  return isValidCurrencyCode(reading.currency) ? reading.currency : DEFAULT_CURRENCY;
}

/** Synthetic demo record; it is protected from deletion like in the other pages. */
function isSynthetic(reading: EnergyReading): boolean {
  return reading.dataSource === "demo" || reading.id.startsWith("demo-");
}

/** Nominal_Power (nameplate), W; null when the equipment has no valid rating. */
function nominalOf(equipment: Equipment): number | null {
  return Number.isFinite(equipment.powerRating) && equipment.powerRating > 0 ? equipment.powerRating : null;
}

function timeOf(iso: unknown): number {
  const time = typeof iso === "string" ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(time) ? 0 : time;
}

/** Newest reading first; ties by creation time. */
function newestFirst(a: EnergyReading, b: EnergyReading): number {
  return timeOf(b.timestamp) - timeOf(a.timestamp) || timeOf(b.createdAt) - timeOf(a.createdAt);
}

/**
 * RFC 4122 version 4 UUID. Uses crypto.randomUUID() where the browser offers
 * it (secure contexts: localhost, HTTPS); otherwise builds one from
 * crypto.getRandomValues(), which is also cryptographically secure.
 */
function randomUuid(): string {
  const cryptoApi = typeof globalThis.crypto === "undefined" ? undefined : globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID();
  if (cryptoApi && typeof cryptoApi.getRandomValues === "function") {
    const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  // Last resort without Web Crypto (not expected in browsers that run React 19):
  // not random enough for secrets, but newReadingId still checks for collisions.
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/** Reading id that no stored reading of the scope uses yet. */
function newReadingId(existingIds: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = `rd-${randomUuid()}`;
    if (!existingIds.has(id)) return id;
  }
  return `rd-${randomUuid()}-${Date.now().toString(36)}`;
}

function referencesFor(installation: Installation | null): ReferencePair {
  return { tariff: resolveTariff(installation), carbonFactor: resolveCarbonFactor(installation) };
}

/** One consistent read of the active scope and the settings (browser only). */
function readPageData(revision: number): PageData {
  const scope = getActiveScope();
  const snapshot = getScopedStore(scope).snapshot();
  const references: Record<string, ReferencePair> = {};
  for (const installation of snapshot.installations) {
    references[installation.id] = referencesFor(installation);
  }
  return {
    revision,
    scope,
    installations: snapshot.installations,
    equipment: snapshot.equipment,
    readings: snapshot.readings,
    hiddenReadings: snapshot.orphans.readings,
    currency: SettingsStorage.getCurrency(),
    references,
    defaultReferences: referencesFor(null),
  };
}

// ============================================================================
// Backend (Req 2.1, 3.8, 19.2)
// ============================================================================

interface WakeResult {
  /** ready: /health answered; unreachable: network error; asleep: still timing out. */
  outcome: "ready" | "unreachable" | "asleep";
  /** Explanation from the last probe. Text, English. */
  message: string;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Probes GET /health until the backend answers. A probe that times out means
 * a sleeping free-tier service waking up, so it is retried. A network error
 * means the backend is down; the calculation call then reports it with the
 * APIError detail.
 */
async function waitForBackend(onWaking: (attempt: number) => void): Promise<WakeResult> {
  let message = "";
  for (let attempt = 1; attempt <= WAKE_MAX_ATTEMPTS; attempt += 1) {
    const probe = await HealthAPI.connection();
    message = probe.message;
    if (probe.status === "connected") return { outcome: "ready", message };
    if (probe.status === "disconnected") return { outcome: "unreachable", message };
    onWaking(attempt);
    if (attempt < WAKE_MAX_ATTEMPTS) await delay(WAKE_RETRY_DELAY_MS);
  }
  return { outcome: "asleep", message };
}

/** The response did not carry a finite `result`. */
class InvalidBackendResponse extends Error {}

/** The finite `result` of a backend calculation; throws when the response is malformed. */
function resultOf(response: CalculationResponse | null | undefined): number {
  const value: unknown = response?.result;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new InvalidBackendResponse("Calculation response without a finite result");
  }
  return value;
}

/** Every calculation of one reading, on the backend. Throws APIError or InvalidBackendResponse. */
async function calculateWithBackend(
  input: ValidReading,
  tariff: number,
  carbonFactor: number,
): Promise<BackendResults> {
  const energy = await EnergyAPI.calculate({ power_w: input.powerW, time_hours: input.durationH });
  const energyKwh = resultOf(energy);
  const [cost, carbon, powerFactor, jouleLosses] = await Promise.all([
    EnergyAPI.calculateCost(energyKwh, tariff),
    EnergyAPI.calculateCarbon(energyKwh, carbonFactor),
    input.activePowerW !== undefined && input.apparentPowerVA !== undefined
      ? EnergyAPI.calculatePowerFactor(input.activePowerW, input.apparentPowerVA)
      : Promise.resolve(null),
    input.currentA !== undefined && input.resistanceOhm !== undefined
      ? EnergyAPI.calculateJouleLosses(input.currentA, input.resistanceOhm)
      : Promise.resolve(null),
  ]);
  resultOf(cost);
  resultOf(carbon);
  if (powerFactor !== null) resultOf(powerFactor);
  if (jouleLosses !== null) resultOf(jouleLosses);
  return { energy, cost, carbon, powerFactor, jouleLosses };
}

function describeError(error: unknown): ErrorInfo {
  if (error instanceof APIError) {
    if (error.kind === "network") {
      return { key: "readings.error.unreachable", params: { url: API_BASE }, detail: error.detail, backendHint: true };
    }
    if (error.kind === "timeout") {
      return { key: "readings.error.timeout", detail: error.detail, backendHint: true };
    }
    if (error.status === 400 || error.status === 413 || error.status === 422) {
      return { key: "readings.error.rejected", params: { status: error.status }, detail: error.detail, backendHint: false };
    }
    return { key: "readings.error.server", params: { status: error.status }, detail: error.detail, backendHint: false };
  }
  if (error instanceof InvalidBackendResponse) {
    return { key: "readings.error.invalidResponse", backendHint: false };
  }
  return {
    key: "readings.error.unexpected",
    detail: error instanceof Error ? error.message : undefined,
    backendHint: false,
  };
}

/** The reading to store: inputs, backend results and the reference values used. */
function buildReading(args: {
  id: string;
  input: ValidReading;
  results: BackendResults;
  currency: string;
  references: ReferencePair;
  createdAt: string;
}): EnergyReading {
  const { id, input, results, currency, references, createdAt } = args;
  return {
    id,
    equipmentId: input.equipment.id,
    installationId: input.equipment.installationId,
    timestamp: input.timestamp,
    powerW: input.powerW,
    durationH: input.durationH,
    energyKwh: results.energy.result,
    costUsd: results.cost.result,
    carbonKgCo2: results.carbon.result,
    ...(input.activePowerW !== undefined ? { activePowerW: input.activePowerW } : {}),
    ...(input.apparentPowerVA !== undefined ? { apparentPowerVA: input.apparentPowerVA } : {}),
    ...(input.currentA !== undefined ? { currentA: input.currentA } : {}),
    ...(input.resistanceOhm !== undefined ? { resistanceOhm: input.resistanceOhm } : {}),
    ...(input.usefulOutputW !== undefined ? { usefulOutputW: input.usefulOutputW } : {}),
    ...(results.powerFactor !== null ? { powerFactor: results.powerFactor.result } : {}),
    ...(results.jouleLosses !== null ? { jouleLossesW: results.jouleLosses.result } : {}),
    ...(input.operatingState !== undefined ? { operatingState: input.operatingState } : {}),
    ...(input.loadLevelPct !== undefined ? { loadLevelPct: input.loadLevelPct } : {}),
    ...(input.notes !== undefined ? { notes: input.notes } : {}),
    currency,
    tariffPerKwh: references.tariff.value,
    tariffSource: references.tariff.source,
    carbonFactorKgPerKwh: references.carbonFactor.value,
    carbonFactorSource: references.carbonFactor.source,
    dataSource: "manual" as const,
    createdAt,
  };
}

// ============================================================================
// Presentational pieces
// ============================================================================

/** Card surface shared with the V8 Dashboard (`components/dashboard/parts`). */
const SURFACE_STYLE = { background: colors.surface, border: "1px solid rgba(16, 185, 129, 0.15)" } as const;

/** Inner panel of a card or form section. */
const PANEL_STYLE = { background: "rgba(255, 255, 255, 0.025)", border: "1px solid rgba(255, 255, 255, 0.06)" } as const;

/** Hairline used between blocks and table rows. */
const DIVIDER_COLOR = "rgba(255, 255, 255, 0.06)";

/** Amber with >= 4.5:1 on the dark surface (same as the Dashboard example badge). */
const WARNING_TEXT = "#fcd34d";

type BadgeTone = "example" | "measured" | "calculated" | "demo" | "simulated" | "neutral";

/** Provenance labels shared with the Dashboard: same colour and shape on every screen (Req 14.4). */
const BADGE_KINDS: Record<Exclude<BadgeTone, "neutral">, BadgeKind> = {
  example: "example",
  measured: "measured",
  calculated: "calculated",
  demo: "synthetic",
  simulated: "simulated",
};

function Badge({ tone, children }: { tone: BadgeTone; children: ReactNode }) {
  if (tone !== "neutral") return <ProvenanceBadge kind={BADGE_KINDS[tone]}>{children}</ProvenanceBadge>;
  return (
    <span
      className="inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium"
      style={{
        color: colors.textSecondary,
        border: `1px solid ${colors.textSecondary}80`,
        background: "rgba(255, 255, 255, 0.03)",
      }}
    >
      {children}
    </span>
  );
}

/** Tariff or emission factor with its origin; example values carry the "example value" label (Req 3.6). */
function ReferenceValue(props: { label: string; value: number; unit: string; source: ValueSource; lang: Language }) {
  const { label, value, unit, source, lang } = props;
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2 text-sm">
      <dt className="min-w-0" style={{ color: colors.textSecondary }}>
        {label}
      </dt>
      <dd className="flex min-w-0 flex-wrap items-center justify-end gap-2">
        <span className="font-mono tabular-nums break-all" style={{ color: colors.textPrimary }}>
          {formatQuantity(value, lang)} {unit}
        </span>
        <Badge tone={source === "example" ? "example" : "neutral"}>{t(`readings.reference.${source}`, lang)}</Badge>
      </dd>
    </div>
  );
}

function BackendStartHint({ lang }: { lang: Language }) {
  return (
    <div className="min-w-0 space-y-2 rounded-lg p-4 text-sm" style={{ ...PANEL_STYLE, boxShadow: `inset 3px 0 0 ${colors.petrolLight}` }}>
      <p className="font-medium" style={{ color: colors.textPrimary }}>
        {t("readings.backendHint.title", lang)}
      </p>
      <p style={{ color: colors.textSecondary }}>{t("readings.backendHint.steps", lang)}</p>
      <pre
        className="max-w-full overflow-x-auto rounded-md p-3 font-mono text-xs"
        style={{ background: "rgba(0, 0, 0, 0.45)", color: colors.emeraldLight, border: `1px solid ${DIVIDER_COLOR}` }}
      >
        {BACKEND_START_COMMANDS.join("\n")}
      </pre>
      <p style={{ color: colors.textSecondary }}>{t("readings.backendHint.cors", lang)}</p>
    </div>
  );
}

function ErrorPanel({ error, lang }: { error: ErrorInfo; lang: Language }) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Alert tone="error" title={t(error.key, lang, error.params)}>
        {error.detail ? <span className="break-words">{t("readings.error.detail", lang, { detail: error.detail })}</span> : undefined}
      </Alert>
      {error.backendHint && <BackendStartHint lang={lang} />}
    </div>
  );
}

function Metric({ icon, label, value, badges }: { icon: IconName; label: string; value: string; badges: ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl p-4" style={{ ...PANEL_STYLE, border: "1px solid rgba(16, 185, 129, 0.18)" }}>
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-sm break-words" style={{ color: colors.textSecondary }}>
          {label}
        </p>
        <span className="shrink-0" style={{ color: colors.emeraldLight }} aria-hidden="true">
          <Icon name={icon} size={18} />
        </span>
      </div>
      <p className="mt-2 font-mono text-2xl font-semibold tabular-nums break-words" style={{ color: colors.textPrimary }}>
        {value}
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">{badges}</div>
    </div>
  );
}

/** Formula string returned by the backend, shown as plain text. */
function Formula({ label, formula }: { label: string; formula: unknown }) {
  if (typeof formula !== "string" || formula === "") return null;
  return (
    <p className="min-w-0 text-xs">
      <span style={{ color: colors.textSecondary }}>{label}: </span>
      <code className="break-all font-mono" style={{ color: colors.textPrimary }}>
        {formula}
      </code>
    </p>
  );
}

/** Page header shared by the data screens: icon tile, title, subtitle and main action. */
function PageHeader(props: { icon: IconName; title: string; subtitle: string; action?: ReactNode }) {
  const { icon, title, subtitle, action } = props;
  return (
    <header
      className="relative isolate flex min-w-0 flex-col gap-4 overflow-hidden rounded-2xl px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6"
      style={{
        border: SURFACE_STYLE.border,
        background: `linear-gradient(120deg, rgba(16, 185, 129, 0.08), transparent 55%), ${colors.surface}`,
      }}
    >
      <div className="flex min-w-0 items-start gap-4">
        <span
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl"
          style={{ color: colors.emeraldLight, background: "rgba(16, 185, 129, 0.1)", border: "1px solid rgba(16, 185, 129, 0.3)" }}
          aria-hidden="true"
        >
          <Icon name={icon} size={24} />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-semibold tracking-wide uppercase" style={{ color: colors.emeraldLight }}>
            ENERGIAVIVA AI
          </p>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight break-words" style={{ color: colors.textPrimary }}>
            {title}
          </h1>
          <p className="mt-1 max-w-3xl text-sm break-words" style={{ color: colors.textSecondary }}>
            {subtitle}
          </p>
        </div>
      </div>
      {action && <div className="flex shrink-0 flex-wrap gap-2">{action}</div>}
    </header>
  );
}

/**
 * `Input` inside the design-system `Field`: label, hint and error come from
 * `Field`, the control keeps the shared field style and is linked to the
 * message with `aria-describedby`.
 */
function FieldInput(
  props: Omit<InputHTMLAttributes<HTMLInputElement>, "id"> & { id: string; label: string; hint?: string; error?: string },
) {
  const { id, label, hint, error, className = "", ...rest } = props;
  return (
    <Field label={label} htmlFor={id} hint={hint} error={error}>
      <Input
        {...rest}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${id}-message` : undefined}
        className={`${error ? "ring-1 ring-red-500/70" : ""} ${className}`.trim()}
      />
    </Field>
  );
}

/**
 * Measured / nominal power, shown as information only (Req 3.5, 6.6): going
 * above the nominal power does not confirm a fault.
 */
function LoadRatio({ measuredW, nominalW, lang }: { measuredW: number; nominalW: number | null; lang: Language }) {
  if (nominalW === null) {
    return (
      <p className="text-xs" style={{ color: colors.textSecondary }}>
        {t("readings.ratioUnavailable", lang)}
      </p>
    );
  }
  const ratio = measuredW / nominalW;
  return (
    <div
      className="min-w-0 space-y-1 rounded-lg p-3 text-sm"
      style={{
        ...PANEL_STYLE,
        // Accent as an inset shadow: no `border` / `borderLeft` mix when the ratio changes.
        boxShadow: `inset 3px 0 0 ${ratio > 1 ? colors.warning : colors.petrolLight}`,
      }}
    >
      <p className="break-words">
        <span style={{ color: colors.textSecondary }}>{t("readings.ratioLabel", lang)}: </span>
        <span className="font-mono tabular-nums" style={{ color: colors.textPrimary }}>
          {t("readings.ratioValue", lang, {
            ratio: formatQuantity(ratio, lang),
            pct: formatQuantity(ratio * 100, lang),
            nominal: formatPower(nominalW, lang),
          })}
        </span>
      </p>
      <p className="text-xs" style={{ color: colors.textSecondary }}>
        {t("readings.ratioNote", lang)}
      </p>
    </div>
  );
}

/** Data source labels of a history row (Req 14.4): measured input, backend-calculated results, or synthetic demo. */
function SourceBadges({ reading, lang }: { reading: EnergyReading; lang: Language }) {
  if (isSynthetic(reading)) return <Badge tone="demo">{t("readings.source.demo", lang)}</Badge>;
  if (reading.dataSource === "simulated") return <Badge tone="simulated">{t("readings.source.simulated", lang)}</Badge>;
  const origin =
    reading.dataSource === "csv" || reading.dataSource === "estimated" ? reading.dataSource : "measured";
  return (
    <>
      <Badge tone="measured">{t(`readings.source.${origin}`, lang)}</Badge>
      <Badge tone="calculated">{t("readings.source.calculated", lang)}</Badge>
    </>
  );
}

/** Optional context and physics values of a stored reading, as short labels. */
function readingExtras(reading: EnergyReading, lang: Language): string[] {
  const extras: string[] = [];
  const state = OPERATING_STATES.find((item) => item === reading.operatingState);
  if (state) extras.push(t(`readings.operatingState.${state}`, lang));
  const load = storedNumber(reading.loadLevelPct);
  if (load !== undefined) extras.push(t("readings.extra.load", lang, { value: formatQuantity(load, lang) }));
  const powerFactor = storedNumber(reading.powerFactor);
  if (powerFactor !== undefined) {
    extras.push(t("readings.extra.powerFactor", lang, { value: formatQuantity(powerFactor, lang) }));
  }
  const joule = storedNumber(reading.jouleLossesW);
  if (joule !== undefined) extras.push(t("readings.extra.joule", lang, { value: formatPower(joule, lang) }));
  const useful = storedNumber(reading.usefulOutputW);
  if (useful !== undefined) extras.push(t("readings.extra.usefulOutput", lang, { value: formatPower(useful, lang) }));
  return extras;
}

/** Which variable of a pair is missing when only one was given; null when both or neither are present. */
function missingOfPair(first: number | undefined, second: number | undefined): "first" | "second" | null {
  if (first === undefined && second !== undefined) return "first";
  if (first !== undefined && second === undefined) return "second";
  return null;
}

/** Power factor or Joule losses of the saved reading: value with formula, "not calculated" note, or nothing. */
function DerivedQuantity(props: {
  label: string;
  value: string | null;
  formula: unknown;
  missing: string | null;
  lang: Language;
}) {
  const { label, value, formula, missing, lang } = props;
  if (value !== null) {
    return (
      <div className="min-w-0 space-y-1">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span style={{ color: colors.textSecondary }}>{label}:</span>
          <span className="font-mono tabular-nums" style={{ color: colors.textPrimary }}>
            {value}
          </span>
          <Badge tone="calculated">{t("readings.source.calculated", lang)}</Badge>
        </p>
        <Formula label={t("readings.result.formula", lang)} formula={formula} />
      </div>
    );
  }
  if (missing === null) return null;
  return (
    <p className="text-sm" style={{ color: colors.textSecondary }}>
      {t("readings.result.notComputed", lang, { quantity: label, missing })}
    </p>
  );
}

function ResultCard({ result, lang, onClose }: { result: SavedResult; lang: Language; onClose: () => void }) {
  const { reading, results } = result;
  const currency = storedCurrency(reading);
  const exampleBadge = <Badge tone="example">{t("readings.reference.example", lang)}</Badge>;
  const calculatedBadge = <Badge tone="calculated">{t("readings.source.calculated", lang)}</Badge>;
  const pfMissing = missingOfPair(reading.activePowerW, reading.apparentPowerVA);
  const jouleMissing = missingOfPair(reading.currentA, reading.resistanceOhm);
  const installationName = result.installationName ?? t("readings.unknownInstallation", lang);

  return (
    <Card
      title={t("readings.result.title", lang)}
      subtitle={`${result.equipmentName} · ${installationName} · ${formatDateTime(reading.timestamp, lang)}`}
      icon="check"
    >
      <div className="flex min-w-0 flex-col gap-5">
        {result.scope === "demo" && <Alert tone="info" title={t("readings.result.savedDemo", lang)} />}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Metric
            icon="bolt"
            label={t("readings.result.energy", lang)}
            value={`${formatQuantity(reading.energyKwh, lang)} kWh`}
            badges={calculatedBadge}
          />
          <Metric
            icon="coin"
            label={t("readings.result.cost", lang)}
            value={formatMoney(reading.costUsd, currency, lang)}
            badges={
              <>
                {calculatedBadge}
                {reading.tariffSource === "example" && exampleBadge}
              </>
            }
          />
          <Metric
            icon="leaf"
            label={t("readings.result.carbon", lang)}
            value={`${formatQuantity(reading.carbonKgCo2, lang)} kg CO₂`}
            badges={
              <>
                {calculatedBadge}
                {reading.carbonFactorSource === "example" && exampleBadge}
              </>
            }
          />
        </div>

        <div className="flex min-w-0 flex-col gap-3">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span style={{ color: colors.textSecondary }}>{t("readings.col.power", lang)}:</span>
            <span className="font-mono tabular-nums" style={{ color: colors.textPrimary }}>
              {formatPower(reading.powerW, lang)}
            </span>
            <Badge tone="measured">{t("readings.source.measured", lang)}</Badge>
            <span style={{ color: colors.textSecondary }}>· {t("readings.col.duration", lang)}:</span>
            <span className="font-mono tabular-nums" style={{ color: colors.textPrimary }}>
              {formatQuantity(reading.durationH, lang)} h
            </span>
          </p>
          <LoadRatio measuredW={reading.powerW} nominalW={result.nominalPowerW} lang={lang} />
          {((reading.tariffPerKwh !== undefined && reading.tariffSource !== undefined) ||
            (reading.carbonFactorKgPerKwh !== undefined && reading.carbonFactorSource !== undefined)) && (
            <dl className="min-w-0 divide-y divide-white/5 rounded-lg px-3" style={PANEL_STYLE}>
              {reading.tariffPerKwh !== undefined && reading.tariffSource !== undefined && (
                <ReferenceValue
                  label={t("readings.reference.tariff", lang)}
                  value={reading.tariffPerKwh}
                  unit={`${currency}/kWh`}
                  source={reading.tariffSource}
                  lang={lang}
                />
              )}
              {reading.carbonFactorKgPerKwh !== undefined && reading.carbonFactorSource !== undefined && (
                <ReferenceValue
                  label={t("readings.reference.carbonFactor", lang)}
                  value={reading.carbonFactorKgPerKwh}
                  unit="kg CO₂/kWh"
                  source={reading.carbonFactorSource}
                  lang={lang}
                />
              )}
            </dl>
          )}
          <DerivedQuantity
            label={t("readings.result.powerFactor", lang)}
            value={reading.powerFactor !== undefined ? formatQuantity(reading.powerFactor, lang) : null}
            formula={results.powerFactor?.formula_str}
            missing={
              pfMissing === null
                ? null
                : t(pfMissing === "first" ? "readings.activePower" : "readings.apparentPower", lang)
            }
            lang={lang}
          />
          <DerivedQuantity
            label={t("readings.result.jouleLosses", lang)}
            value={reading.jouleLossesW !== undefined ? formatPower(reading.jouleLossesW, lang) : null}
            formula={results.jouleLosses?.formula_str}
            missing={
              jouleMissing === null
                ? null
                : t(jouleMissing === "first" ? "readings.current" : "readings.resistance", lang)
            }
            lang={lang}
          />
          {reading.usefulOutputW !== undefined && (
            <p className="text-sm tabular-nums" style={{ color: colors.textSecondary }}>
              {t("readings.result.usefulOutput", lang, { value: formatPower(reading.usefulOutputW, lang) })}
            </p>
          )}
        </div>

        <div className="min-w-0 space-y-1 border-t pt-4" style={{ borderColor: DIVIDER_COLOR }}>
          <Formula label={t("readings.result.formulaEnergy", lang)} formula={results.energy.formula_str} />
          <Formula label={t("readings.result.formulaCarbon", lang)} formula={results.carbon.formula_str} />
        </div>

        <div className="flex justify-end">
          <Button variant="ghost" size="sm" onClick={onClose} icon="close">
            {t("common.close", lang)}
          </Button>
        </div>
      </div>
    </Card>
  );
}

interface HistoryRowProps {
  reading: EnergyReading;
  equipment: Equipment | undefined;
  lang: Language;
  /** True while a delete confirmation is open. */
  busy: boolean;
  onAskDelete: (reading: EnergyReading) => void;
}

/** Cell padding of the history table. */
const CELL = "px-3 py-3 align-top";

/** Numeric cell: right-aligned with tabular figures, so the digits line up (Req 3.1). */
const NUM_CELL = `${CELL} whitespace-nowrap text-right font-mono tabular-nums`;

/** One history row. */
function HistoryRow(props: HistoryRowProps) {
  const { reading, equipment, lang, busy, onAskDelete } = props;
  const currency = storedCurrency(reading);
  const nominal = equipment ? nominalOf(equipment) : null;
  const extras = readingExtras(reading, lang);
  const notes = storedText(reading.notes);
  const exampleBadge = <Badge tone="example">{t("readings.reference.example", lang)}</Badge>;

  return (
    <tr className="transition-colors hover:bg-white/[0.02]" style={{ borderTop: `1px solid ${DIVIDER_COLOR}` }}>
      <td className={`${CELL} whitespace-nowrap tabular-nums`} style={{ color: colors.textSecondary }}>
        {formatDateTime(reading.timestamp, lang)}
      </td>
      <td className={`${CELL} min-w-[12rem]`}>
        <p className="font-medium break-words" style={{ color: colors.textPrimary }}>
          {equipment?.name ?? reading.equipmentId}
        </p>
        {nominal !== null && (
          <p className="text-xs tabular-nums" style={{ color: colors.textSecondary }}>
            {t("readings.nominal", lang, { value: formatPower(nominal, lang) })}
          </p>
        )}
        {extras.length > 0 && (
          <p className="mt-1 text-xs break-words" style={{ color: colors.textSecondary }}>
            {extras.join(" · ")}
          </p>
        )}
        {notes !== undefined && (
          <p className="mt-1 max-w-xs truncate text-xs italic" title={notes} style={{ color: colors.textSecondary }}>
            {notes}
          </p>
        )}
      </td>
      <td className={NUM_CELL} style={{ color: colors.textPrimary }}>
        {formatPower(reading.powerW, lang)}
      </td>
      <td className={NUM_CELL} style={{ color: colors.textPrimary }}>
        {formatQuantity(reading.durationH, lang)} h
      </td>
      <td className={NUM_CELL} style={{ color: colors.emeraldLight }}>
        {formatQuantity(reading.energyKwh, lang)}
      </td>
      <td className={NUM_CELL} style={{ color: colors.textPrimary }}>
        {formatMoney(reading.costUsd, currency, lang)}
        {reading.tariffSource === "example" && <div className="mt-1 font-sans">{exampleBadge}</div>}
      </td>
      <td className={NUM_CELL} style={{ color: colors.textPrimary }}>
        {formatQuantity(reading.carbonKgCo2, lang)}
        {reading.carbonFactorSource === "example" && <div className="mt-1 font-sans">{exampleBadge}</div>}
      </td>
      <td className={CELL}>
        <div className="flex flex-wrap gap-1">
          <SourceBadges reading={reading} lang={lang} />
        </div>
      </td>
      <td className={CELL}>
        <div className="flex justify-end">
          {isSynthetic(reading) ? (
            <span className="whitespace-nowrap text-xs" style={{ color: colors.textSecondary }}>
              {t("readings.delete.protected", lang)}
            </span>
          ) : (
            <Button
              size="sm"
              variant="danger"
              onClick={() => onAskDelete(reading)}
              disabled={busy}
              icon="delete"
              aria-label={t("readings.delete.aria", lang, {
                equipment: equipment?.name ?? reading.equipmentId,
                date: formatDateTime(reading.timestamp, lang),
              })}
            >
              {t("common.delete", lang)}
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}

/** Delete confirmation of a reading on the native modal dialog; linked anomalies go with it (Req 19.5). */
function DeleteDialog(props: {
  pending: PendingDelete | null;
  lang: Language;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { pending, lang, onConfirm, onCancel } = props;
  return (
    <Dialog
      open={pending !== null}
      onClose={onCancel}
      title={t("readings.delete.confirm", lang)}
      closeLabel={t("common.close", lang)}
      actions={
        <>
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {t("common.cancel", lang)}
          </Button>
          <Button size="sm" variant="danger" onClick={onConfirm} icon="delete">
            {t("readings.delete.confirmButton", lang)}
          </Button>
        </>
      }
    >
      {pending && (
        <div className="space-y-3">
          {pending.anomalies > 0 && (
            <p className="tabular-nums">{t("readings.delete.cascade", lang, { count: pending.anomalies })}</p>
          )}
          <Alert tone="warning" title={t("readings.delete.irreversible", lang)} />
        </div>
      )}
    </Dialog>
  );
}

// ============================================================================
// Page
// ============================================================================

export default function ReadingsPage() {
  const { lang } = useLanguage();
  const navigate = useNavigation();
  const isBrowser = useIsBrowser();
  const [revision, setRevision] = useState(0);
  const data = useMemo(() => (isBrowser ? readPageData(revision) : null), [isBrowser, revision]);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<ReadingForm>(EMPTY_FORM);
  const [showOptional, setShowOptional] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<Message | null>(null);
  const [submitError, setSubmitError] = useState<ErrorInfo | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [lastResult, setLastResult] = useState<SavedResult | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [filterEquipmentId, setFilterEquipmentId] = useState("all");
  /** Guards against a second submission while one is running. */
  const busyRef = useRef(false);

  if (!data) {
    return (
      <div className="min-w-0 rounded-xl p-5" style={SURFACE_STYLE}>
        <LoadingState label={t("status.loading", lang)} variant="table" />
      </div>
    );
  }

  const busy = phase.kind !== "idle";
  const equipmentById = new Map(data.equipment.map((item) => [item.id, item]));
  const installationById = new Map(data.installations.map((item) => [item.id, item]));
  const installationLabel = (id: string) =>
    installationById.get(id)?.name ?? t("readings.unknownInstallation", lang);
  const equipmentOptions = data.equipment.map((item) => ({
    value: item.id,
    label: `${item.name} · ${installationLabel(item.installationId)}`,
  }));
  const selectedEquipment = equipmentById.get(form.equipmentId);
  const selectedNominal = selectedEquipment ? nominalOf(selectedEquipment) : null;
  const references = selectedEquipment
    ? (data.references[selectedEquipment.installationId] ?? data.defaultReferences)
    : data.defaultReferences;
  const usesExample = references.tariff.isExample || references.carbonFactor.isExample;
  const activeFilter =
    filterEquipmentId !== "all" && equipmentById.has(filterEquipmentId) ? filterEquipmentId : "all";
  const visibleReadings = (
    activeFilter === "all"
      ? [...data.readings]
      : data.readings.filter((reading) => reading.equipmentId === activeFilter)
  ).sort(newestFirst);

  // Live preview of the normalised measured power (Req 3.4) and its ratio to the nominal power.
  const parsedPower = parseNumber(form.power);
  const previewPowerW =
    parsedPower.kind === "ok" && parsedPower.value > 0 ? toWatts(parsedPower.value, form.powerUnit) : null;

  const phaseText =
    phase.kind === "checking"
      ? t("readings.phase.checking", lang)
      : phase.kind === "waking"
        ? t("readings.phase.waking", lang, { attempt: phase.attempt, max: WAKE_MAX_ATTEMPTS })
        : phase.kind === "calculating"
          ? t("readings.phase.calculating", lang)
          : "";

  const fieldError = (field: FieldName): string | undefined => {
    const message = fieldErrors[field];
    return message ? t(message.key, lang, message.params) : undefined;
  };

  const updateField = <K extends FieldName>(field: K, value: ReadingForm[K]) => {
    setForm((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  };

  const openForm = () => {
    const preselected =
      form.equipmentId !== "" && equipmentById.has(form.equipmentId)
        ? form.equipmentId
        : activeFilter !== "all"
          ? activeFilter
          : data.equipment.length === 1
            ? data.equipment[0].id
            : "";
    setForm((current) => ({ ...current, equipmentId: preselected, timestamp: toDateTimeLocalValue(new Date()) }));
    setFieldErrors({});
    setFormError(null);
    setSubmitError(null);
    setNotice(null);
    setShowForm(true);
  };

  const closeForm = () => {
    setShowForm(false);
    setForm((current) => ({ ...EMPTY_FORM, powerUnit: current.powerUnit }));
    setFieldErrors({});
    setFormError(null);
    setSubmitError(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busyRef.current) return;
    setSubmitError(null);
    setFormError(null);
    setNotice(null);

    // Fresh read: another tab may have changed the data since this render.
    const store = getScopedStore(data.scope);
    const current = store.snapshot();
    const check = validateForm(form, current.equipment, lang, Date.now());
    if (!check.ok) {
      setFieldErrors(check.errors);
      setFormError({ key: "validation.summary" });
      if (OPTIONAL_FIELDS.some((field) => check.errors[field] !== undefined)) setShowOptional(true);
      return;
    }
    setFieldErrors({});
    const input = check.value;
    const installation = current.installations.find((item) => item.id === input.equipment.installationId) ?? null;
    const usedReferences = referencesFor(installation);
    const currency = SettingsStorage.getCurrency();

    busyRef.current = true;
    setPhase({ kind: "checking" });
    try {
      const wake = await waitForBackend((attempt) => setPhase({ kind: "waking", attempt }));
      if (wake.outcome === "asleep") {
        setSubmitError({
          key: "readings.error.asleep",
          params: { attempts: WAKE_MAX_ATTEMPTS },
          detail: wake.message,
          backendHint: true,
        });
        return;
      }
      // "unreachable" goes on: the calculation call reports the APIError detail.
      setPhase({ kind: "calculating" });
      const results = await calculateWithBackend(
        input,
        usedReferences.tariff.value,
        usedReferences.carbonFactor.value,
      );
      const existingIds = new Set(store.readings.load().map((reading) => reading.id));
      const reading = buildReading({
        id: newReadingId(existingIds),
        input,
        results,
        currency,
        references: usedReferences,
        createdAt: new Date().toISOString(),
      });
      if (!store.readings.add(reading)) {
        setSubmitError({ key: "readings.error.storage", backendHint: false });
        return;
      }
      setLastResult({
        reading,
        equipmentName: input.equipment.name,
        installationName: installation?.name ?? null,
        nominalPowerW: nominalOf(input.equipment),
        scope: data.scope,
        results,
      });
      // Ready for the next reading of the same equipment.
      setForm((previous) => ({
        ...EMPTY_FORM,
        equipmentId: previous.equipmentId,
        powerUnit: previous.powerUnit,
        timestamp: toDateTimeLocalValue(new Date()),
      }));
      setRevision((value) => value + 1);
    } catch (error) {
      setSubmitError(describeError(error));
    } finally {
      busyRef.current = false;
      setPhase({ kind: "idle" });
    }
  };

  const askDelete = (reading: EnergyReading) => {
    const linkedAnomalies = getScopedStore(data.scope)
      .anomalies.load()
      .filter((anomaly) => anomaly.readingId === reading.id).length;
    setPendingDelete({ id: reading.id, anomalies: linkedAnomalies });
    setNotice(null);
  };

  const confirmDelete = () => {
    if (pendingDelete === null) return;
    const deletedId = pendingDelete.id;
    // Cascade delete of the Storage_Layer: the reading and its anomalies (Req 19.5).
    const outcome = getScopedStore(data.scope).deleteReading(deletedId);
    setPendingDelete(null);
    if (outcome.ok) {
      setNotice(
        outcome.removed.anomalies > 0
          ? { type: "success", key: "readings.delete.doneCascade", params: { count: outcome.removed.anomalies } }
          : { type: "success", key: "readings.delete.done" },
      );
      setLastResult((current) => (current !== null && current.reading.id === deletedId ? null : current));
      setRevision((value) => value + 1);
    } else {
      setNotice({
        type: "error",
        key: "readings.delete.failed",
        reasonKey: `storage.error.${outcome.error ?? "write_failed"}`,
      });
    }
  };

  const noticeText =
    notice === null
      ? ""
      : t(notice.key, lang, {
          ...notice.params,
          reason: notice.reasonKey ? t(notice.reasonKey, lang) : "",
        });
  const numberInput = { type: "number", inputMode: "decimal", step: "any", min: "0", disabled: busy } as const;

  const equipmentError = fieldError("equipmentId");
  const powerError = fieldError("power");

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        icon="readings"
        title={t("readings.title", lang)}
        subtitle={t("readings.subtitle", lang)}
        action={
          !showForm &&
          data.equipment.length > 0 && (
            <Button onClick={openForm} icon="bolt">
              {t("readings.add", lang)}
            </Button>
          )
        }
      />

      {data.scope === "demo" && (
        <Alert tone="info" title={t("readings.demo.title", lang)}>
          {t("readings.demo.notice", lang)}
        </Alert>
      )}

      {data.equipment.length === 0 && (
        <Alert
          tone="warning"
          title={t(data.installations.length === 0 ? "readings.noInstallations" : "readings.noEquipment", lang)}
        >
          <Button
            variant="secondary"
            size="sm"
            className="mt-2"
            icon={data.installations.length === 0 ? "installations" : "equipment"}
            onClick={() => navigate(data.installations.length === 0 ? "/installations" : "/equipment")}
          >
            {t(data.installations.length === 0 ? "readings.goToInstallations" : "readings.goToEquipment", lang)}
          </Button>
        </Alert>
      )}

      {showForm && (
        <Card title={t("readings.formTitle", lang)} subtitle={t("readings.formSubtitle", lang)} icon="readings">
          <form onSubmit={handleSubmit} noValidate className="flex min-w-0 flex-col gap-5">
            <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 2xl:grid-cols-3">
              <Field
                label={t("readings.equipment", lang)}
                htmlFor="reading-equipment"
                error={equipmentError}
                hint={
                  selectedEquipment
                    ? t("readings.nominalInfo", lang, {
                        type: selectedEquipment.type || "—",
                        value: selectedNominal !== null ? formatPower(selectedNominal, lang) : "—",
                      })
                    : undefined
                }
                className="md:col-span-2 2xl:col-span-3"
              >
                <Select
                  id="reading-equipment"
                  value={form.equipmentId}
                  onChange={(event) => updateField("equipmentId", event.target.value)}
                  options={[{ value: "", label: t("readings.selectEquipment", lang) }, ...equipmentOptions]}
                  disabled={busy}
                  aria-invalid={equipmentError ? true : undefined}
                  aria-describedby={equipmentError || selectedEquipment ? "reading-equipment-message" : undefined}
                  className={equipmentError ? "ring-1 ring-red-500/70" : ""}
                />
              </Field>

              <Field
                label={t("readings.measuredPower", lang)}
                htmlFor="reading-power"
                error={powerError}
                hint={t("readings.measuredPowerHint", lang)}
              >
                <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-2">
                  <Input
                    {...numberInput}
                    id="reading-power"
                    value={form.power}
                    onChange={(event) => updateField("power", event.target.value)}
                    placeholder={form.powerUnit === "kW" ? "14.5" : "14500"}
                    aria-invalid={powerError ? true : undefined}
                    aria-describedby="reading-power-message"
                    className={`tabular-nums ${powerError ? "ring-1 ring-red-500/70" : ""}`.trim()}
                  />
                  <Select
                    aria-label={t("readings.powerUnit", lang)}
                    value={form.powerUnit}
                    onChange={(event) => updateField("powerUnit", event.target.value === "kW" ? "kW" : "W")}
                    options={[
                      { value: "W", label: "W" },
                      { value: "kW", label: "kW" },
                    ]}
                    disabled={busy}
                  />
                </div>
              </Field>

              <FieldInput
                {...numberInput}
                id="reading-duration"
                label={t("readings.duration", lang)}
                max={MAX_DURATION_H}
                value={form.durationH}
                onChange={(event) => updateField("durationH", event.target.value)}
                placeholder="8"
                className="tabular-nums"
                error={fieldError("durationH")}
                hint={t("readings.durationHint", lang, { max: formatQuantity(MAX_DURATION_H, lang) })}
              />

              <FieldInput
                type="datetime-local"
                id="reading-timestamp"
                label={t("readings.timestamp", lang)}
                value={form.timestamp}
                onChange={(event) => updateField("timestamp", event.target.value)}
                className="tabular-nums"
                error={fieldError("timestamp")}
                hint={t("readings.timestampHint", lang)}
                disabled={busy}
              />
            </div>

            {previewPowerW !== null && (
              <div className="flex min-w-0 flex-col gap-2">
                <p className="font-mono text-xs tabular-nums" style={{ color: colors.emeraldLight }}>
                  {t("readings.normalized", lang, { value: formatQuantity(previewPowerW, lang) })}
                </p>
                {selectedEquipment && <LoadRatio measuredW={previewPowerW} nominalW={selectedNominal} lang={lang} />}
              </div>
            )}

            <div className="min-w-0 rounded-lg px-4 py-2" style={PANEL_STYLE}>
              <dl className="divide-y divide-white/5">
                <ReferenceValue
                  label={t("readings.reference.tariff", lang)}
                  value={references.tariff.value}
                  unit={`${data.currency}/kWh`}
                  source={references.tariff.source}
                  lang={lang}
                />
                <ReferenceValue
                  label={t("readings.reference.carbonFactor", lang)}
                  value={references.carbonFactor.value}
                  unit="kg CO₂/kWh"
                  source={references.carbonFactor.source}
                  lang={lang}
                />
              </dl>
              {usesExample && (
                <div
                  className="flex flex-wrap items-center justify-between gap-3 border-t py-2"
                  style={{ borderColor: DIVIDER_COLOR }}
                >
                  <p className="min-w-0 text-xs" style={{ color: WARNING_TEXT }}>
                    {t("readings.reference.exampleNote", lang)}
                  </p>
                  <Button type="button" variant="ghost" size="sm" onClick={() => navigate("/settings")} icon="settings">
                    {t("readings.goToSettings", lang)}
                  </Button>
                </div>
              )}
            </div>

            <details
              open={showOptional}
              onToggle={(event) => setShowOptional(event.currentTarget.open)}
              className="group min-w-0 rounded-lg"
              style={PANEL_STYLE}
            >
              <summary
                className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm font-semibold select-none focus-visible:outline-2 focus-visible:outline-emerald-400 [&::-webkit-details-marker]:hidden"
                style={{ color: colors.textPrimary }}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span style={{ color: colors.emeraldLight }} aria-hidden="true">
                    <Icon name="sparkles" size={16} />
                  </span>
                  <span className="min-w-0 break-words">{t("readings.optionalSection", lang)}</span>
                </span>
                <span
                  className="shrink-0 transition-transform duration-200 group-open:rotate-180"
                  style={{ color: colors.textSecondary }}
                  aria-hidden="true"
                >
                  <Icon name="chevron-down" size={16} />
                </span>
              </summary>
              <div className="flex min-w-0 flex-col gap-4 border-t px-4 py-4" style={{ borderColor: DIVIDER_COLOR }}>
                <p className="text-sm" style={{ color: colors.textSecondary }}>
                  {t("readings.optionalHint", lang)}
                </p>
                <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
                  <FieldInput
                    {...numberInput}
                    id="reading-active-power"
                    label={t("readings.activePower", lang)}
                    value={form.activePowerW}
                    onChange={(event) => updateField("activePowerW", event.target.value)}
                    className="tabular-nums"
                    error={fieldError("activePowerW")}
                  />
                  <FieldInput
                    {...numberInput}
                    id="reading-apparent-power"
                    label={t("readings.apparentPower", lang)}
                    value={form.apparentPowerVA}
                    onChange={(event) => updateField("apparentPowerVA", event.target.value)}
                    className="tabular-nums"
                    error={fieldError("apparentPowerVA")}
                  />
                  <p className="flex items-start gap-2 text-xs md:col-span-2" style={{ color: colors.textSecondary }}>
                    <Icon name="info" size={14} className="mt-0.5 shrink-0" />
                    <span className="min-w-0">{t("readings.pfHint", lang)}</span>
                  </p>
                  <FieldInput
                    {...numberInput}
                    id="reading-current"
                    label={t("readings.current", lang)}
                    value={form.currentA}
                    onChange={(event) => updateField("currentA", event.target.value)}
                    className="tabular-nums"
                    error={fieldError("currentA")}
                  />
                  <FieldInput
                    {...numberInput}
                    id="reading-resistance"
                    label={t("readings.resistance", lang)}
                    value={form.resistanceOhm}
                    onChange={(event) => updateField("resistanceOhm", event.target.value)}
                    className="tabular-nums"
                    error={fieldError("resistanceOhm")}
                  />
                  <p className="flex items-start gap-2 text-xs md:col-span-2" style={{ color: colors.textSecondary }}>
                    <Icon name="info" size={14} className="mt-0.5 shrink-0" />
                    <span className="min-w-0">{t("readings.jouleHint", lang)}</span>
                  </p>
                  <FieldInput
                    {...numberInput}
                    id="reading-useful-output"
                    label={t("readings.usefulOutput", lang)}
                    value={form.usefulOutputW}
                    onChange={(event) => updateField("usefulOutputW", event.target.value)}
                    className="tabular-nums"
                    error={fieldError("usefulOutputW")}
                    hint={t("readings.usefulOutputHint", lang)}
                  />
                  <FieldInput
                    {...numberInput}
                    id="reading-load-level"
                    label={t("readings.loadLevel", lang)}
                    max={MAX_LOAD_LEVEL_PCT}
                    value={form.loadLevelPct}
                    onChange={(event) => updateField("loadLevelPct", event.target.value)}
                    className="tabular-nums"
                    error={fieldError("loadLevelPct")}
                    hint={t("readings.loadLevelHint", lang)}
                  />
                  <Field label={t("readings.operatingState", lang)} htmlFor="reading-operating-state">
                    <Select
                      id="reading-operating-state"
                      value={form.operatingState}
                      onChange={(event) => updateField("operatingState", toOperatingState(event.target.value))}
                      options={[
                        { value: "", label: t("readings.operatingState.unset", lang) },
                        ...OPERATING_STATES.map((state) => ({
                          value: state,
                          label: t(`readings.operatingState.${state}`, lang),
                        })),
                      ]}
                      disabled={busy}
                    />
                  </Field>
                  <Field
                    label={t("readings.notes", lang)}
                    htmlFor="reading-notes"
                    error={fieldError("notes")}
                    hint={`${form.notes.length} / ${MAX_NOTES_LENGTH}`}
                    className="md:col-span-2"
                  >
                    <TextArea
                      id="reading-notes"
                      value={form.notes}
                      onChange={(event) => updateField("notes", event.target.value)}
                      placeholder={t("readings.notesPlaceholder", lang)}
                      maxLength={MAX_NOTES_LENGTH}
                      rows={3}
                      disabled={busy}
                      aria-invalid={fieldError("notes") ? true : undefined}
                      aria-describedby="reading-notes-message"
                    />
                  </Field>
                </div>
              </div>
            </details>

            {formError && <Alert tone="warning" title={t(formError.key, lang, formError.params)} />}
            {submitError && <ErrorPanel error={submitError} lang={lang} />}
            <p aria-live="polite" className="text-sm" style={{ color: colors.petrolLight }}>
              {phaseText}
            </p>

            <div className="flex flex-wrap justify-end gap-3 border-t pt-4" style={{ borderColor: DIVIDER_COLOR }}>
              <Button type="button" variant="ghost" onClick={closeForm} disabled={busy}>
                {t("common.cancel", lang)}
              </Button>
              <Button type="submit" icon="save" disabled={busy}>
                {busy ? t("readings.submitting", lang) : t("readings.submit", lang)}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {lastResult && <ResultCard result={lastResult} lang={lang} onClose={() => setLastResult(null)} />}

      <Section
        title={t("readings.history.title", lang)}
        description={t("readings.source.legend", lang)}
        actions={
          <span
            className="rounded-full px-3 py-1 text-xs font-medium tabular-nums"
            style={{ color: colors.textSecondary, border: `1px solid ${DIVIDER_COLOR}`, background: "rgba(255, 255, 255, 0.03)" }}
          >
            {t("readings.history.count", lang, { count: visibleReadings.length })}
          </span>
        }
      >
        <div className="flex min-w-0 flex-col gap-4 rounded-xl p-4 sm:p-5" style={SURFACE_STYLE}>
          <div className="grid grid-cols-1 items-end gap-4 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
            <Field label={t("readings.history.filter", lang)} htmlFor="reading-history-filter">
              <Select
                id="reading-history-filter"
                value={activeFilter}
                onChange={(event) => {
                  setFilterEquipmentId(event.target.value);
                  setPendingDelete(null);
                }}
                options={[{ value: "all", label: t("readings.history.allEquipment", lang) }, ...equipmentOptions]}
              />
            </Field>
            {data.hiddenReadings > 0 && (
              <p className="flex min-w-0 items-start gap-2 text-xs md:justify-self-end" style={{ color: WARNING_TEXT }}>
                <Icon name="warning" size={14} className="mt-0.5 shrink-0" />
                <span className="min-w-0">{t("readings.orphans", lang, { count: data.hiddenReadings })}</span>
              </p>
            )}
          </div>

          {notice && <Alert tone={notice.type} title={noticeText} />}

          {visibleReadings.length === 0 ? (
            <EmptyState
              title={t(activeFilter === "all" ? "readings.history.empty" : "readings.history.emptyFiltered", lang)}
              action={
                data.equipment.length > 0 &&
                !showForm && (
                  <Button size="sm" onClick={openForm} icon="bolt" className="mt-2">
                    {t("readings.history.first", lang)}
                  </Button>
                )
              }
            />
          ) : (
            <Table label={t("readings.history.title", lang)} minWidth={960}>
              <thead>
                <tr
                  className="text-xs tracking-wide uppercase"
                  style={{ color: colors.textSecondary, background: "rgba(255, 255, 255, 0.03)" }}
                >
                  <th scope="col" className="px-3 py-2.5 font-medium">{t("readings.col.date", lang)}</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">{t("readings.col.equipment", lang)}</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">{t("readings.col.power", lang)}</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">{t("readings.col.duration", lang)}</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">{t("readings.col.energy", lang)}</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">{t("readings.col.cost", lang)}</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">{t("readings.col.carbon", lang)}</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">{t("readings.col.source", lang)}</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">{t("common.actions", lang)}</th>
                </tr>
              </thead>
              <tbody>
                {visibleReadings.map((reading) => (
                  <HistoryRow
                    key={reading.id}
                    reading={reading}
                    equipment={equipmentById.get(reading.equipmentId)}
                    lang={lang}
                    busy={pendingDelete !== null}
                    onAskDelete={askDelete}
                  />
                ))}
              </tbody>
            </Table>
          )}
        </div>
      </Section>

      <DeleteDialog
        pending={pendingDelete}
        lang={lang}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
