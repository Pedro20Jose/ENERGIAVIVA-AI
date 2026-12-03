"use client";

/**
 * ENERGIAVIVA AI - Equipment page, V7 rewrite (Req 3.2, 3.4, 3.5, 3.7, 7.1, 16.5, 19.1, 19.5).
 *
 * Fields
 * - Name, installation, type and Nominal_Power are required. The nominal
 *   power is typed in W or kW and normalised to W before it is stored in
 *   `powerRating` (Req 3.4). It is the nameplate rating, not the measured
 *   power of a reading (Req 3.5).
 * - Optional declared context for the EHDE (Req 7.1): the expected operation
 *   factor (dimensionless, 0 to 1) and the operating schedule (start time, end
 *   time, weekdays), stored as `Equipment.declaredSchedule` and sent to the
 *   backend as `EquipmentContext.declared_schedule`. As in the backend
 *   `DeclaredSchedule`: an end time of 00:00 is midnight at the end of the day
 *   (24 h), an end earlier than the start crosses midnight, and 00:00 to 00:00
 *   is continuous operation. Selecting every weekday stores no `days` (every
 *   day).
 * - Numbers accept "." or "," as decimal separator and must be finite (Req
 *   3.7, 19.1); they are text inputs with a decimal keyboard, so a mistyped
 *   value is reported instead of being read as an empty field.
 *
 * Storage (Req 16.5, 19.5)
 * - Active scope and demo protection as in InstallationsPage. Deleting first
 *   shows how many readings, anomalies and findings depend on the equipment
 *   (getDependents) and asks for confirmation; the scoped cascade delete
 *   (deleteEquipment) then removes them, so no orphan readings are left.
 * - Equipment whose installation no longer exists is listed with a warning so
 *   that it can be moved to another installation or deleted. Moving equipment
 *   to another installation also moves the `installationId` copy of its
 *   readings.
 *
 * Hydration
 * - As in ReadingsPage: storage is read only in the browser
 *   (useSyncExternalStore + useMemo) and read again after each change.
 */

import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent, InputHTMLAttributes, ReactNode } from "react";
import { useLanguage, useNavigation } from "@/components/Layout";
import Card from "@/components/Card";
import Button from "@/components/Button";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons";
import { Input } from "@/components/Input";
import { Alert, Dialog, EmptyState, Field, LoadingState, Select } from "@/components/ui";
import { AnimatedList, SpotlightCard } from "@/components/effects";
import { Badge as ProvenanceBadge } from "@/components/dashboard";
import { getActiveScope, getScopedStore } from "@/lib/storage";
import type { DataScope, RecordCounts, ScopedStore } from "@/lib/storage";
import { isDemoData } from "@/lib/demo-data";
import { t } from "@/lib/i18n";
import type { TranslationParams } from "@/lib/i18n";
import { colors } from "@/lib/effects";
import type { DeclaredSchedule, Equipment, Installation, Language } from "@/lib/types";

// ============================================================================
// Limits and options
// ============================================================================

/** Longest equipment name, characters. */
const MAX_NAME_LENGTH = 120;

/** Longest type, characters: the backend `EquipmentContext.type` accepts up to 64. */
const MAX_TYPE_LENGTH = 64;

/** Longest serial number, characters. */
const MAX_SERIAL_LENGTH = 100;

/**
 * Highest nominal power accepted, W (1 GW): the same bound as the measured
 * power in ReadingsPage. It catches typing errors such as an extra group of
 * zeros; the backend accepts up to 1 TW.
 */
const MAX_NOMINAL_POWER_W = 1_000_000_000;

/** Weekdays, 0 = Monday … 6 = Sunday, as `DeclaredSchedule.days` (Python datetime.weekday()). */
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

/** Props of the number fields: free text with a decimal keyboard, checked by parseNumber. */
const DECIMAL_FIELD = { type: "text", inputMode: "decimal", autoComplete: "off", spellCheck: false } as const;

// ============================================================================
// Types
// ============================================================================

type PowerUnit = "W" | "kW";

/** Raw form values, as typed. */
interface EquipmentForm {
  name: string;
  installationId: string;
  type: string;
  /** Nominal power in `powerUnit`. */
  power: string;
  powerUnit: PowerUnit;
  serialNumber: string;
  /** Expected operation factor, 0 to 1; empty when not declared. */
  operationFactor: string;
  scheduleEnabled: boolean;
  /** Value of <input type="time">, "HH:MM". */
  startTime: string;
  /** Value of <input type="time">, "HH:MM"; "00:00" means 24:00. */
  endTime: string;
  /** Selected weekdays, 0 = Monday … 6 = Sunday, ascending. */
  days: number[];
}

type FieldName = keyof EquipmentForm;

/** An i18n key and its placeholder values, translated at render time so it follows language changes. */
interface Message {
  key: string;
  params?: TranslationParams;
  /** i18n key of a failure reason, filled into `{reason}`. */
  reasonKey?: string;
  /** Records removed by a cascade delete, filled into `{summary}`. */
  removed?: RecordCounts;
}

type FieldErrors = Partial<Record<FieldName, Message>>;

/** Validated input, with the nominal power normalised to W. */
interface ValidEquipment {
  name: string;
  installationId: string;
  type: string;
  /** Nominal_Power, W (> 0). */
  powerW: number;
  serialNumber: string;
  /** Dimensionless, [0, 1]; undefined when not declared. */
  operationFactor?: number;
  /** Undefined when no schedule is declared. */
  schedule?: DeclaredSchedule;
}

type Validation = { ok: true; value: ValidEquipment } | { ok: false; errors: FieldErrors };

/** What the page shows, read from the active scope. */
interface PageData {
  /** Revision that produced this read; it changes after every edit. */
  revision: number;
  scope: DataScope;
  installations: Installation[];
  /** Every equipment of the scope, including the ones whose installation is missing. */
  equipment: Equipment[];
}

interface PendingDelete {
  id: string;
  name: string;
  /** Records that the cascade delete removes with the equipment. */
  dependents: RecordCounts;
}

interface Notice extends Message {
  type: "success" | "error";
}

const EMPTY_FORM: EquipmentForm = {
  name: "",
  installationId: "",
  type: "",
  power: "",
  powerUnit: "W",
  serialNumber: "",
  operationFactor: "",
  scheduleEnabled: false,
  startTime: "",
  endTime: "",
  days: [...WEEKDAYS],
};

/** Fields inside the collapsible context section. */
const CONTEXT_FIELDS: readonly FieldName[] = ["operationFactor", "startTime", "endTime", "days"];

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

/** Scrolls an element into view after the next render; no animation when the user asks for reduced motion. */
function scrollIntoViewSoon(getElement: () => HTMLElement | null): void {
  if (typeof window === "undefined") return;
  window.requestAnimationFrame(() => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    getElement()?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  });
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

/** Power in W below 1 kW, in kW from 1 kW up (display only; values are stored in W). */
function formatPower(powerW: number, lang: Language): string {
  return Math.abs(powerW) >= 1000
    ? `${formatQuantity(powerW / 1000, lang)} kW`
    : `${formatQuantity(powerW, lang)} W`;
}

/** Decimal hours as "HH:MM". For the time input 24 h becomes "00:00"; for display it stays "24:00". */
function formatClock(hours: number, forInput: boolean): string {
  const total = Math.round(hours * 60);
  const minutes = forInput ? total % (24 * 60) : total;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** Declared hours per operating day, h; same rule as `DeclaredSchedule.hours_per_day` in the backend. */
function hoursPerDay(schedule: Pick<DeclaredSchedule, "startHour" | "endHour">): number {
  return schedule.endHour > schedule.startHour
    ? schedule.endHour - schedule.startHour
    : 24 - schedule.startHour + schedule.endHour;
}

function daysText(days: readonly number[] | undefined, lang: Language): string {
  return days === undefined || days.length === WEEKDAYS.length
    ? t("equipment.schedule.everyDay", lang)
    : days.map((day) => t(`weekday.short.${day}`, lang)).join(", ");
}

/** "Horario: 08:00 a 18:00 · Lu, Ma, Mi, Ju, Vi · 10 h/día" */
function scheduleText(schedule: DeclaredSchedule, lang: Language): string {
  return t("equipment.card.schedule", lang, {
    start: formatClock(schedule.startHour, false),
    end: formatClock(schedule.endHour, false),
    days: daysText(schedule.days, lang),
    hours: formatQuantity(hoursPerDay(schedule), lang),
  });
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

/** "HH:MM" (seconds allowed) from <input type="time">, as decimal hours in [0, 24); null when invalid. */
function parseTime(raw: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/.exec(raw.trim());
  return match ? Number(match[1]) + Number(match[2]) / 60 : null;
}

/** An end time of 00:00 is midnight at the end of the day, 24 h. */
function toEndHour(hours: number | null): number | null {
  return hours === 0 ? 24 : hours;
}

/** Distinct weekdays 0-6 in ascending order. */
function normalizeDays(days: readonly number[]): number[] {
  return WEEKDAYS.filter((day) => days.includes(day));
}

interface Check<T> {
  value?: T;
  error?: Message;
}

/** Trimmed text up to `max` characters; an empty optional text is "". */
function checkText(raw: string, max: number, required: boolean): Check<string> {
  const value = raw.trim();
  if (value === "") return required ? { error: { key: "validation.required" } } : { value: "" };
  if (value.length > max) return { error: { key: "validation.maxLength", params: { max } } };
  return { value };
}

/** Required nominal power, normalised to W: finite, > 0 and at most MAX_NOMINAL_POWER_W. */
function checkNominalPower(raw: string, unit: PowerUnit, lang: Language): Check<number> {
  const parsed = parseNumber(raw);
  if (parsed.kind === "empty") return { error: { key: "validation.required" } };
  if (parsed.kind === "invalid") return { error: { key: "validation.number" } };
  if (parsed.kind === "infinite") return { error: { key: "validation.finite" } };
  const watts = toWatts(parsed.value, unit);
  // Checked after the conversion: a tiny kW value can round to 0 W.
  if (watts <= 0) return { error: { key: "validation.positive" } };
  if (watts > MAX_NOMINAL_POWER_W) {
    const max =
      unit === "kW"
        ? `${formatQuantity(MAX_NOMINAL_POWER_W / 1000, lang)} kW`
        : `${formatQuantity(MAX_NOMINAL_POWER_W, lang)} W`;
    return { error: { key: "validation.max", params: { max } } };
  }
  return { value: watts };
}

/** Optional operation factor: undefined when empty, otherwise a finite number in [0, 1]. */
function checkOperationFactor(raw: string): Check<number> {
  const parsed = parseNumber(raw);
  if (parsed.kind === "empty") return {};
  if (parsed.kind === "invalid") return { error: { key: "validation.number" } };
  if (parsed.kind === "infinite") return { error: { key: "validation.finite" } };
  return parsed.value >= 0 && parsed.value <= 1
    ? { value: parsed.value }
    : { error: { key: "validation.operationFactor" } };
}

/** Checks every field against the current installations of the scope. */
function validateForm(form: EquipmentForm, installations: Installation[], lang: Language): Validation {
  const errors: FieldErrors = {};

  const name = checkText(form.name, MAX_NAME_LENGTH, true);
  if (name.error) errors.name = name.error;

  if (form.installationId === "") {
    errors.installationId = { key: "validation.installation" };
  } else if (!installations.some((item) => item.id === form.installationId)) {
    errors.installationId = { key: "validation.installationMissing" };
  }

  const type = checkText(form.type, MAX_TYPE_LENGTH, true);
  if (type.error) errors.type = type.error;

  const power = checkNominalPower(form.power, form.powerUnit, lang);
  if (power.error) errors.power = power.error;

  const serial = checkText(form.serialNumber, MAX_SERIAL_LENGTH, false);
  if (serial.error) errors.serialNumber = serial.error;

  const factor = checkOperationFactor(form.operationFactor);
  if (factor.error) errors.operationFactor = factor.error;

  let schedule: DeclaredSchedule | undefined;
  if (form.scheduleEnabled) {
    const start = parseTime(form.startTime);
    const end = toEndHour(parseTime(form.endTime));
    const days = normalizeDays(form.days);
    if (start === null) {
      errors.startTime = { key: form.startTime.trim() === "" ? "validation.required" : "validation.time" };
    }
    if (end === null) {
      errors.endTime = { key: form.endTime.trim() === "" ? "validation.required" : "validation.time" };
    } else if (start !== null && start === end) {
      errors.endTime = { key: "validation.sameTime" };
    }
    if (days.length === 0) errors.days = { key: "validation.days" };
    if (start !== null && end !== null && start !== end && days.length > 0) {
      // Every weekday selected = no `days` (every day), as in the backend.
      schedule = { startHour: start, endHour: end, ...(days.length < WEEKDAYS.length ? { days } : {}) };
    }
  }

  if (
    Object.keys(errors).length > 0 ||
    name.value === undefined ||
    type.value === undefined ||
    power.value === undefined
  ) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: {
      name: name.value,
      installationId: form.installationId,
      type: type.value,
      powerW: power.value,
      serialNumber: serial.value ?? "",
      operationFactor: factor.value,
      schedule,
    },
  };
}

/** Live description of the typed schedule, or null while it is incomplete or invalid. */
function schedulePreview(form: EquipmentForm, lang: Language): string | null {
  const start = parseTime(form.startTime);
  const end = toEndHour(parseTime(form.endTime));
  if (start === null || end === null || start === end) return null;
  const hours = hoursPerDay({ startHour: start, endHour: end });
  const parts = [t("equipment.schedule.hoursPerDay", lang, { hours: formatQuantity(hours, lang) })];
  if (hours === 24) parts.push(t("equipment.schedule.continuous", lang));
  else if (end < start) parts.push(t("equipment.schedule.crossesMidnight", lang));
  return parts.join(" · ");
}

// ============================================================================
// Stored data (read defensively: localStorage may hold edited records)
// ============================================================================

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Nominal_Power, W; null when the stored rating is not a positive number. */
function nominalOf(equipment: Equipment): number | null {
  return isFiniteNumber(equipment.powerRating) && equipment.powerRating > 0 ? equipment.powerRating : null;
}

/** Stored operation factor, or undefined when missing or out of [0, 1]. */
function storedOperationFactor(value: unknown): number | undefined {
  return isFiniteNumber(value) && value >= 0 && value <= 1 ? value : undefined;
}

/** Stored schedule when it follows the `DeclaredSchedule` rules, else null. */
function storedSchedule(value: unknown): DeclaredSchedule | null {
  if (!isRecord(value)) return null;
  const { startHour, endHour, days } = value;
  if (!isFiniteNumber(startHour) || startHour < 0 || startHour >= 24) return null;
  if (!isFiniteNumber(endHour) || endHour <= 0 || endHour > 24 || endHour === startHour) return null;
  if (days === undefined) return { startHour, endHour };
  if (!Array.isArray(days) || days.length === 0 || days.length > WEEKDAYS.length) return null;
  if (!days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)) return null;
  if (new Set(days).size !== days.length) return null;
  return { startHour, endHour, days: normalizeDays(days) };
}

/** One consistent read of the active scope (browser only). */
function readPageData(revision: number): PageData {
  const scope = getActiveScope();
  const store = getScopedStore(scope);
  return { revision, scope, installations: store.installations.load(), equipment: store.equipment.load() };
}

/** Form values of stored equipment; a nominal power from 1 kW up is shown in kW. */
function formFromEquipment(equipment: Equipment, installations: Installation[]): EquipmentForm {
  const nominal = nominalOf(equipment);
  const inKw = nominal !== null && nominal >= 1000;
  const factor = storedOperationFactor(equipment.operationFactor);
  const schedule = storedSchedule(equipment.declaredSchedule);
  return {
    name: equipment.name,
    // A missing installation leaves the select empty, so the user picks another one.
    installationId: installations.some((item) => item.id === equipment.installationId)
      ? equipment.installationId
      : "",
    type: typeof equipment.type === "string" ? equipment.type : "",
    power: nominal === null ? "" : String(inKw ? Math.round(nominal * 1000) / 1_000_000 : nominal),
    powerUnit: inKw ? "kW" : "W",
    serialNumber: typeof equipment.serialNumber === "string" ? equipment.serialNumber : "",
    operationFactor: factor === undefined ? "" : String(factor),
    scheduleEnabled: schedule !== null,
    startTime: schedule === null ? "" : formatClock(schedule.startHour, true),
    endTime: schedule === null ? "" : formatClock(schedule.endHour, true),
    days: schedule?.days ?? [...WEEKDAYS],
  };
}

/**
 * RFC 4122 version 4 UUID from the Web Crypto API (crypto.randomUUID, or
 * crypto.getRandomValues outside secure contexts).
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
  // Last resort without Web Crypto: newEquipmentId still checks for collisions.
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/** Equipment id that the scope does not use yet. It never starts with the reserved "demo-" prefix. */
function newEquipmentId(existingIds: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = `eq-${randomUuid()}`;
    if (!existingIds.has(id)) return id;
  }
  return `eq-${randomUuid()}-${Date.now().toString(36)}`;
}

/**
 * After equipment moves to another installation, moves the `installationId`
 * copy of its readings too (Req 19.5). Readings without the copy stay as they
 * are. Returns false only when the readings could not be written.
 */
function moveReadingCopies(store: ScopedStore, equipmentId: string, installationId: string): boolean {
  let moved = 0;
  const next = store.readings.load().map((reading) => {
    if (
      reading.equipmentId !== equipmentId ||
      reading.installationId === undefined ||
      reading.installationId === installationId
    ) {
      return reading;
    }
    moved += 1;
    return { ...reading, installationId };
  });
  return moved === 0 || store.readings.save(next);
}

/** Whether a cascade delete removes anything besides the equipment itself. */
function hasDependents(counts: RecordCounts): boolean {
  return counts.readings + counts.anomalies + counts.findings > 0;
}

/** "Lecturas: 14 · Anomalías: 1 · Hallazgos: 0" */
function dependentsSummary(counts: RecordCounts, lang: Language): string {
  return [
    t("dependents.readings", lang, { count: counts.readings }),
    t("dependents.anomalies", lang, { count: counts.anomalies }),
    t("dependents.findings", lang, { count: counts.findings }),
  ].join(" · ");
}

/** Text of a message with its failure reason and cascade summary filled in. */
function messageText(message: Message, lang: Language): string {
  return t(message.key, lang, {
    ...message.params,
    reason: message.reasonKey ? t(message.reasonKey, lang) : "",
    summary: message.removed ? dependentsSummary(message.removed, lang) : "",
  });
}

// ============================================================================
// Presentational pieces
// ============================================================================

/** Card surface shared with the V8 Dashboard (`components/dashboard/parts`). */
const SURFACE_STYLE = { background: colors.surface, border: "1px solid rgba(16, 185, 129, 0.15)" } as const;

/** Inner panel of a card or form section. */
const PANEL_STYLE = { background: "rgba(255, 255, 255, 0.025)", border: "1px solid rgba(255, 255, 255, 0.06)" } as const;

/** Hairline used between the blocks of a card or form. */
const DIVIDER_COLOR = "rgba(255, 255, 255, 0.06)";

type BadgeTone = "info" | "warning";

/** Text colours with >= 4.5:1 on the card surface. */
const BADGE_COLORS: Record<BadgeTone, string> = {
  info: colors.petrolLight,
  warning: "#fcd34d",
};

/**
 * Pill label with the same shape as the Dashboard badge; long free text (the
 * equipment type) is cut with an ellipsis and shown whole in `title`.
 * Synthetic records use the Dashboard `Badge` itself, as on every screen.
 */
function Badge({ tone, title, children }: { tone: BadgeTone; title?: string; children: ReactNode }) {
  const color = BADGE_COLORS[tone];
  return (
    <span
      title={title}
      className="inline-block max-w-full truncate rounded-full px-2 py-0.5 align-middle text-xs font-medium"
      style={{ color, border: `1px solid ${color}80`, background: "rgba(255, 255, 255, 0.03)" }}
    >
      {children}
    </span>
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

/** Cascade delete confirmation on the native modal dialog (top layer, focus managed by the browser). */
function DeleteDialog(props: {
  pending: PendingDelete | null;
  lang: Language;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { pending, lang, onConfirm, onCancel } = props;
  const cascade = pending !== null && hasDependents(pending.dependents);
  return (
    <Dialog
      open={pending !== null}
      onClose={onCancel}
      title={pending ? t("equipment.delete.confirm", lang, { name: pending.name }) : t("common.delete", lang)}
      closeLabel={t("common.close", lang)}
      actions={
        <>
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {t("common.cancel", lang)}
          </Button>
          <Button size="sm" variant="danger" onClick={onConfirm} icon="delete">
            {t("common.confirmDeleteButton", lang)}
          </Button>
        </>
      }
    >
      {pending && (
        <div className="space-y-3">
          <p>{t(cascade ? "common.deleteCascade" : "common.deleteNoDependents", lang)}</p>
          {cascade && (
            <p
              className="rounded-lg px-3 py-2 font-mono text-xs tabular-nums break-words"
              style={{ ...PANEL_STYLE, color: colors.textPrimary }}
            >
              {dependentsSummary(pending.dependents, lang)}
            </p>
          )}
          <Alert tone="warning" title={t("common.irreversible", lang)} />
        </div>
      )}
    </Dialog>
  );
}

interface EquipmentCardProps {
  equipment: Equipment;
  /** Name of its installation; null when the installation no longer exists. */
  installationName: string | null;
  lang: Language;
  /** True while a delete confirmation is open. */
  busy: boolean;
  onEdit: (equipment: Equipment) => void;
  onAskDelete: (equipment: Equipment) => void;
}

function EquipmentCard(props: EquipmentCardProps) {
  const { equipment, installationName, lang, busy, onEdit, onAskDelete } = props;
  const nominal = nominalOf(equipment);
  const factor = storedOperationFactor(equipment.operationFactor);
  const schedule = storedSchedule(equipment.declaredSchedule);
  const type = typeof equipment.type === "string" ? equipment.type.trim() : "";
  const serial = typeof equipment.serialNumber === "string" ? equipment.serialNumber.trim() : "";
  const synthetic = isDemoData(equipment.id);

  return (
    <SpotlightCard className="h-full rounded-xl" style={SURFACE_STYLE}>
      <article className="flex h-full min-w-0 flex-col gap-4 p-5">
        <div className="flex min-w-0 items-start gap-3">
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
            style={{ color: colors.emeraldLight, background: "rgba(16, 185, 129, 0.1)" }}
            aria-hidden="true"
          >
            <Icon name="equipment" size={18} />
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <h3 className="text-base font-semibold tracking-tight break-words" style={{ color: colors.textPrimary }}>
              {equipment.name}
            </h3>
            {installationName !== null ? (
              <p className="flex min-w-0 items-center gap-1.5 text-sm" style={{ color: colors.textSecondary }}>
                <Icon name="installations" size={14} className="shrink-0" />
                <span className="min-w-0 break-words">{installationName}</span>
              </p>
            ) : (
              <div className="space-y-1">
                <Badge tone="warning">{t("equipment.card.installationMissing", lang)}</Badge>
                <p className="text-xs" style={{ color: BADGE_COLORS.warning }}>
                  {t("equipment.card.orphanHint", lang)}
                </p>
              </div>
            )}
          </div>
        </div>

        {(type !== "" || synthetic) && (
          <div className="flex min-w-0 flex-wrap gap-2">
            {type !== "" && (
              <Badge tone="info" title={type}>
                {type}
              </Badge>
            )}
            {synthetic && <ProvenanceBadge kind="synthetic">{t("label.synthetic", lang)}</ProvenanceBadge>}
          </div>
        )}

        <div className="min-w-0 divide-y divide-white/5 rounded-lg px-3 text-sm" style={PANEL_STYLE}>
          <p className="py-2 font-medium tabular-nums break-words" style={{ color: nominal !== null ? colors.textPrimary : BADGE_COLORS.warning }}>
            {nominal !== null
              ? t("equipment.card.nominal", lang, { value: formatPower(nominal, lang) })
              : t("equipment.card.nominalInvalid", lang)}
          </p>
          {factor !== undefined && (
            <p className="py-2 tabular-nums break-words" style={{ color: colors.textSecondary }}>
              {t("equipment.card.operationFactor", lang, { value: formatQuantity(factor, lang) })}
            </p>
          )}
          <p className="flex min-w-0 items-start gap-2 py-2 tabular-nums" style={{ color: colors.textSecondary }}>
            <Icon name="clock" size={14} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">
              {schedule !== null ? scheduleText(schedule, lang) : t("equipment.card.noSchedule", lang)}
            </span>
          </p>
        </div>

        <div
          className="mt-auto flex min-w-0 flex-wrap items-center justify-between gap-3 border-t pt-4"
          style={{ borderColor: DIVIDER_COLOR }}
        >
          <p className="min-w-0 font-mono text-xs break-all" style={{ color: colors.textSecondary }}>
            {serial !== "" ? t("equipment.card.serial", lang, { value: serial }) : t("equipment.card.noSerial", lang)}
          </p>
          {synthetic ? (
            <p className="text-xs" style={{ color: colors.textSecondary }}>
              {t("label.syntheticProtected", lang)}
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="ghost" onClick={() => onEdit(equipment)} disabled={busy} icon="edit">
                {t("common.edit", lang)}
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => onAskDelete(equipment)}
                disabled={busy}
                aria-label={t("equipment.delete.aria", lang, { name: equipment.name })}
                icon="delete"
              >
                {t("common.delete", lang)}
              </Button>
            </div>
          )}
        </div>
      </article>
    </SpotlightCard>
  );
}

// ============================================================================
// Page
// ============================================================================

export default function EquipmentPage() {
  const { lang } = useLanguage();
  const navigate = useNavigation();
  const isBrowser = useIsBrowser();
  const [revision, setRevision] = useState(0);
  const data = useMemo(() => (isBrowser ? readPageData(revision) : null), [isBrowser, revision]);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<EquipmentForm>(EMPTY_FORM);
  const [showContext, setShowContext] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<Message | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const formRef = useRef<HTMLDivElement>(null);

  if (!data) {
    return (
      <div className="min-w-0 rounded-xl p-5" style={SURFACE_STYLE}>
        <LoadingState label={t("status.loading", lang)} variant="card" />
      </div>
    );
  }

  const installationById = new Map(data.installations.map((item) => [item.id, item]));
  const installationOptions = data.installations.map((item) => ({ value: item.id, label: item.name }));
  const parsedPower = parseNumber(form.power);
  const previewPowerW =
    parsedPower.kind === "ok" && parsedPower.value > 0 ? toWatts(parsedPower.value, form.powerUnit) : null;
  const preview = form.scheduleEnabled ? schedulePreview(form, lang) : null;

  const fieldError = (field: FieldName): string | undefined => {
    const message = fieldErrors[field];
    return message ? messageText(message, lang) : undefined;
  };

  const clearErrors = (fields: readonly FieldName[]) => {
    setFieldErrors((current) => {
      if (!fields.some((field) => current[field] !== undefined)) return current;
      const next = { ...current };
      for (const field of fields) delete next[field];
      return next;
    });
  };

  const updateField = <K extends FieldName>(field: K, value: EquipmentForm[K]) => {
    setForm((current) => ({ ...current, [field]: value }));
    clearErrors([field]);
  };

  const toggleDay = (day: number) => {
    setForm((current) => ({
      ...current,
      days: current.days.includes(day)
        ? current.days.filter((selected) => selected !== day)
        : normalizeDays([...current.days, day]),
    }));
    clearErrors(["days"]);
  };

  const openCreate = () => {
    setEditingId(null);
    setForm((current) => ({
      ...EMPTY_FORM,
      powerUnit: current.powerUnit,
      installationId: data.installations.length === 1 ? data.installations[0].id : "",
    }));
    setShowContext(false);
    setFieldErrors({});
    setFormError(null);
    setNotice(null);
    setShowForm(true);
  };

  const openEdit = (equipment: Equipment) => {
    if (isDemoData(equipment.id)) return; // synthetic records are protected
    const values = formFromEquipment(equipment, data.installations);
    setEditingId(equipment.id);
    setForm(values);
    setShowContext(values.operationFactor !== "" || values.scheduleEnabled);
    setFieldErrors({});
    setFormError(null);
    setNotice(null);
    setPendingDelete(null);
    setShowForm(true);
    scrollIntoViewSoon(() => formRef.current);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingId(null);
    setForm((current) => ({ ...EMPTY_FORM, powerUnit: current.powerUnit }));
    setFieldErrors({});
    setFormError(null);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setNotice(null);

    // Fresh read: another tab may have changed the installations since this render.
    const store = getScopedStore(data.scope);
    const check = validateForm(form, store.installations.load(), lang);
    if (!check.ok) {
      setFieldErrors(check.errors);
      setFormError({ key: "validation.summary" });
      if (CONTEXT_FIELDS.some((field) => check.errors[field] !== undefined)) setShowContext(true);
      return;
    }
    setFieldErrors({});
    const { value } = check;
    let saved: boolean;

    if (editingId !== null) {
      if (isDemoData(editingId)) return;
      const stored = store.equipment.load().find((item) => item.id === editingId);
      if (stored === undefined) {
        setFormError({ key: "common.saveFailed", reasonKey: "storage.error.not_found" });
        return;
      }
      // An optional field left empty is set to undefined, which drops it from the stored JSON.
      saved = store.equipment.update(editingId, {
        name: value.name,
        installationId: value.installationId,
        type: value.type,
        powerRating: value.powerW,
        serialNumber: value.serialNumber,
        operationFactor: value.operationFactor,
        declaredSchedule: value.schedule,
      });
      if (saved && stored.installationId !== value.installationId) {
        // The equipment link is the reference; the readings only keep a copy of it.
        moveReadingCopies(store, editingId, value.installationId);
      }
    } else {
      const now = new Date().toISOString();
      const existingIds = new Set(store.equipment.load().map((item) => item.id));
      saved = store.equipment.add({
        id: newEquipmentId(existingIds),
        installationId: value.installationId,
        name: value.name,
        type: value.type,
        powerRating: value.powerW,
        serialNumber: value.serialNumber,
        ...(value.operationFactor !== undefined ? { operationFactor: value.operationFactor } : {}),
        ...(value.schedule !== undefined ? { declaredSchedule: value.schedule } : {}),
        createdAt: now,
        updatedAt: now,
        active: true,
      });
    }

    if (!saved) {
      setFormError({ key: "common.saveFailed", reasonKey: "storage.error.write_failed" });
      return;
    }
    closeForm();
    setNotice({ type: "success", key: "equipment.saved" });
    setRevision((current) => current + 1);
  };

  const askDelete = (equipment: Equipment) => {
    if (isDemoData(equipment.id)) return;
    const dependents = getScopedStore(data.scope).getDependents("equipment", equipment.id);
    setPendingDelete({ id: equipment.id, name: equipment.name, dependents });
    setNotice(null);
  };

  const confirmDelete = () => {
    if (pendingDelete === null) return;
    const deletedId = pendingDelete.id;
    setPendingDelete(null);
    if (isDemoData(deletedId)) return;
    // Cascade delete of the Storage_Layer: its readings, anomalies and findings go too (Req 19.5).
    const outcome = getScopedStore(data.scope).deleteEquipment(deletedId);
    if (outcome.ok) {
      setNotice(
        hasDependents(outcome.removed)
          ? { type: "success", key: "equipment.delete.doneCascade", removed: outcome.removed }
          : { type: "success", key: "equipment.delete.done" },
      );
      if (editingId === deletedId) closeForm();
    } else {
      setNotice({
        type: "error",
        key: "equipment.delete.failed",
        reasonKey: `storage.error.${outcome.error ?? "write_failed"}`,
      });
    }
    // Re-read in both cases: a failed cascade may already have stored part of its writes.
    setRevision((current) => current + 1);
  };

  const installationError = fieldError("installationId");
  const powerError = fieldError("power");

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        icon="equipment"
        title={t("equipment.title", lang)}
        subtitle={t("equipment.subtitle", lang)}
        action={
          !showForm &&
          data.installations.length > 0 && (
            <Button onClick={openCreate} icon="add">
              {t("equipment.add", lang)}
            </Button>
          )
        }
      />

      {data.scope === "demo" && (
        <Alert tone="info" title={t("demo.scopeTitle", lang)}>
          {t("demo.scopeNotice", lang)}
        </Alert>
      )}

      {data.installations.length === 0 && (
        <Alert tone="warning" title={t("equipment.noInstallations", lang)}>
          <Button
            variant="secondary"
            size="sm"
            className="mt-2"
            onClick={() => navigate("/installations")}
            icon="installations"
          >
            {t("equipment.goToInstallations", lang)}
          </Button>
        </Alert>
      )}

      {notice && <Alert tone={notice.type} title={messageText(notice, lang)} />}

      {showForm && (
        <div ref={formRef} className="min-w-0 scroll-mt-24">
          <Card
            title={t(editingId === null ? "equipment.add" : "equipment.edit", lang)}
            subtitle={t("equipment.formSubtitle", lang)}
            icon="equipment"
          >
            <form onSubmit={handleSubmit} noValidate className="flex min-w-0 flex-col gap-5">
              <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 2xl:grid-cols-3">
                <FieldInput
                  id="equipment-name"
                  label={t("equipment.name", lang)}
                  value={form.name}
                  onChange={(event) => updateField("name", event.target.value)}
                  placeholder={t("equipment.namePlaceholder", lang)}
                  maxLength={MAX_NAME_LENGTH}
                  autoComplete="off"
                  error={fieldError("name")}
                />
                <Field label={t("equipment.installation", lang)} htmlFor="equipment-installation" error={installationError}>
                  <Select
                    id="equipment-installation"
                    value={form.installationId}
                    onChange={(event) => updateField("installationId", event.target.value)}
                    options={[{ value: "", label: t("equipment.selectInstallation", lang) }, ...installationOptions]}
                    aria-invalid={installationError ? true : undefined}
                    aria-describedby={installationError ? "equipment-installation-message" : undefined}
                    className={installationError ? "ring-1 ring-red-500/70" : ""}
                  />
                </Field>
                <FieldInput
                  id="equipment-type"
                  label={t("equipment.type", lang)}
                  value={form.type}
                  onChange={(event) => updateField("type", event.target.value)}
                  placeholder={t("equipment.typePlaceholder", lang)}
                  maxLength={MAX_TYPE_LENGTH}
                  autoComplete="off"
                  error={fieldError("type")}
                  hint={t("equipment.typeHint", lang, { max: MAX_TYPE_LENGTH })}
                />
                <Field
                  label={t("equipment.nominalPower", lang)}
                  htmlFor="equipment-power"
                  error={powerError}
                  hint={t("equipment.nominalPowerHint", lang)}
                >
                  <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-2">
                    <Input
                      {...DECIMAL_FIELD}
                      id="equipment-power"
                      value={form.power}
                      onChange={(event) => updateField("power", event.target.value)}
                      placeholder={form.powerUnit === "kW" ? "15" : "15000"}
                      aria-invalid={powerError ? true : undefined}
                      aria-describedby="equipment-power-message"
                      className={`tabular-nums ${powerError ? "ring-1 ring-red-500/70" : ""}`.trim()}
                    />
                    <Select
                      aria-label={t("equipment.powerUnit", lang)}
                      value={form.powerUnit}
                      onChange={(event) => updateField("powerUnit", event.target.value === "kW" ? "kW" : "W")}
                      options={[
                        { value: "W", label: "W" },
                        { value: "kW", label: "kW" },
                      ]}
                    />
                  </div>
                  {previewPowerW !== null && (
                    <p className="font-mono text-xs tabular-nums" style={{ color: colors.emeraldLight }}>
                      {t("equipment.normalized", lang, { value: formatQuantity(previewPowerW, lang) })}
                    </p>
                  )}
                </Field>
                <FieldInput
                  id="equipment-serial"
                  label={t("equipment.serialNumber", lang)}
                  value={form.serialNumber}
                  onChange={(event) => updateField("serialNumber", event.target.value)}
                  placeholder={t("equipment.serialPlaceholder", lang)}
                  maxLength={MAX_SERIAL_LENGTH}
                  autoComplete="off"
                  error={fieldError("serialNumber")}
                />
              </div>

              <details
                open={showContext}
                onToggle={(event) => setShowContext(event.currentTarget.open)}
                className="group min-w-0 rounded-lg"
                style={PANEL_STYLE}
              >
                <summary
                  className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm font-semibold select-none focus-visible:outline-2 focus-visible:outline-emerald-400 [&::-webkit-details-marker]:hidden"
                  style={{ color: colors.textPrimary }}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span style={{ color: colors.emeraldLight }} aria-hidden="true">
                      <Icon name="clock" size={16} />
                    </span>
                    <span className="min-w-0 break-words">{t("equipment.contextSection", lang)}</span>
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
                    {t("equipment.contextHint", lang)}
                  </p>
                  <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
                    <FieldInput
                      {...DECIMAL_FIELD}
                      id="equipment-operation-factor"
                      label={t("equipment.operationFactor", lang)}
                      value={form.operationFactor}
                      onChange={(event) => updateField("operationFactor", event.target.value)}
                      className="tabular-nums"
                      error={fieldError("operationFactor")}
                      hint={t("equipment.operationFactorHint", lang)}
                    />

                    <div className="min-w-0 space-y-1 md:pt-7">
                      <label
                        className="flex cursor-pointer items-center gap-3 text-sm font-medium"
                        style={{ color: colors.textPrimary }}
                      >
                        <input
                          type="checkbox"
                          checked={form.scheduleEnabled}
                          onChange={(event) => {
                            updateField("scheduleEnabled", event.target.checked);
                            clearErrors(["startTime", "endTime", "days"]);
                          }}
                          aria-describedby="equipment-schedule-hint"
                          className="h-4 w-4 shrink-0"
                          style={{ accentColor: colors.emerald }}
                        />
                        <span className="min-w-0">{t("equipment.schedule.enable", lang)}</span>
                      </label>
                      <p id="equipment-schedule-hint" className="text-sm" style={{ color: "#9aa4af" }}>
                        {t("equipment.schedule.hint", lang)}
                      </p>
                    </div>
                  </div>

                  {form.scheduleEnabled && (
                    <div
                      className="flex min-w-0 flex-col gap-4 rounded-lg p-4"
                      style={{ background: "rgba(0, 0, 0, 0.25)", border: `1px solid ${DIVIDER_COLOR}` }}
                    >
                      <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
                        <FieldInput
                          type="time"
                          id="equipment-start-time"
                          label={t("equipment.schedule.start", lang)}
                          value={form.startTime}
                          onChange={(event) => updateField("startTime", event.target.value)}
                          className="tabular-nums"
                          error={fieldError("startTime")}
                        />
                        <FieldInput
                          type="time"
                          id="equipment-end-time"
                          label={t("equipment.schedule.end", lang)}
                          value={form.endTime}
                          onChange={(event) => updateField("endTime", event.target.value)}
                          className="tabular-nums"
                          error={fieldError("endTime")}
                        />
                      </div>
                      <p className="-mt-1 flex items-start gap-2 text-xs" style={{ color: colors.textSecondary }}>
                        <Icon name="info" size={14} className="mt-0.5 shrink-0" />
                        <span className="min-w-0">{t("equipment.schedule.endHint", lang)}</span>
                      </p>
                      <div className="space-y-2" role="group" aria-labelledby="equipment-days-label">
                        <p id="equipment-days-label" className="text-sm font-medium" style={{ color: colors.textSecondary }}>
                          {t("equipment.schedule.days", lang)}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {WEEKDAYS.map((day) => {
                            const selected = form.days.includes(day);
                            return (
                              <Button
                                key={day}
                                type="button"
                                size="sm"
                                variant={selected ? "primary" : "secondary"}
                                aria-pressed={selected}
                                aria-label={t(`weekday.long.${day}`, lang)}
                                title={t(`weekday.long.${day}`, lang)}
                                onClick={() => toggleDay(day)}
                              >
                                {t(`weekday.short.${day}`, lang)}
                              </Button>
                            );
                          })}
                        </div>
                        {form.days.length > 0 && (
                          <p className="text-xs" style={{ color: colors.textSecondary }}>
                            {daysText(normalizeDays(form.days), lang)}
                          </p>
                        )}
                        {fieldError("days") && (
                          <p role="alert" className="text-sm text-red-400">
                            {fieldError("days")}
                          </p>
                        )}
                      </div>
                      {preview !== null && (
                        <p
                          className="rounded-md px-3 py-2 font-mono text-xs tabular-nums"
                          style={{ color: colors.emeraldLight, background: "rgba(16, 185, 129, 0.08)" }}
                        >
                          {preview}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </details>

              {formError && <Alert tone="warning" title={messageText(formError, lang)} />}

              <div className="flex flex-wrap justify-end gap-3 border-t pt-4" style={{ borderColor: DIVIDER_COLOR }}>
                <Button type="button" variant="ghost" onClick={closeForm}>
                  {t("common.cancel", lang)}
                </Button>
                <Button type="submit" icon="save">
                  {t("common.save", lang)}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {data.equipment.length === 0 ? (
        <EmptyState
          title={t("equipment.empty", lang)}
          description={t("equipment.emptyHint", lang)}
          action={
            !showForm &&
            data.installations.length > 0 && (
              <Button size="sm" onClick={openCreate} icon="add" className="mt-2">
                {t("equipment.add", lang)}
              </Button>
            )
          }
        />
      ) : (
        <AnimatedList as="ul" className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {data.equipment.map((equipment) => (
            <EquipmentCard
              key={equipment.id}
              equipment={equipment}
              installationName={installationById.get(equipment.installationId)?.name ?? null}
              lang={lang}
              busy={pendingDelete !== null}
              onEdit={openEdit}
              onAskDelete={askDelete}
            />
          ))}
        </AnimatedList>
      )}

      <DeleteDialog
        pending={pendingDelete}
        lang={lang}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
