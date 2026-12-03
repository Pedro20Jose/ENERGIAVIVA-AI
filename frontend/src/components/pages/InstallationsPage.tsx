"use client";

/**
 * ENERGIAVIVA AI - Installations page, V7 rewrite (Req 3.1, 3.6, 3.7, 16.5, 19.1, 19.5).
 *
 * Fields
 * - Name and location are required. Type (residential, commercial,
 *   industrial), tariff (configured currency per kWh) and emission factor
 *   (kg CO2/kWh) are optional. An empty tariff or factor falls back to the
 *   default from Settings, then to the built-in example (resolveTariff /
 *   resolveCarbonFactor). Each card shows the value that new readings of the
 *   installation will use and labels example values (Req 3.6).
 * - Numbers accept "." or "," as decimal separator and must be finite; the
 *   Storage_Layer validators (isValidTariff, isValidCarbonFactor) decide what
 *   is stored (Req 3.7, 19.1). The number fields are text inputs with a
 *   decimal keyboard, so a mistyped value is reported instead of being read
 *   as an empty field.
 *
 * Storage (Req 16.5, 19.5)
 * - The page works on the active scope: the user's real data, or the demo
 *   scope while demo mode is on. Synthetic records ("demo-" ids, isDemoData)
 *   cannot be edited or deleted.
 * - Deleting first shows how many equipment, readings, anomalies and findings
 *   depend on the installation (getDependents) and asks for confirmation; the
 *   scoped cascade delete (deleteInstallation) then removes all of them, so no
 *   orphans are left behind.
 *
 * Hydration
 * - As in ReadingsPage: the server render and hydration show the loading
 *   state; storage is read only in the browser (useSyncExternalStore +
 *   useMemo) and read again after each change through a revision counter.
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
import {
  SettingsStorage,
  getActiveScope,
  getScopedStore,
  isValidCarbonFactor,
  isValidTariff,
  resolveCarbonFactor,
  resolveTariff,
} from "@/lib/storage";
import type { DataScope, RecordCounts, ResolvedValue, ValueSource } from "@/lib/storage";
import { isDemoData } from "@/lib/demo-data";
import { t } from "@/lib/i18n";
import type { TranslationParams } from "@/lib/i18n";
import { colors } from "@/lib/effects";
import type { Installation, InstallationType, Language } from "@/lib/types";

// ============================================================================
// Limits and options
// ============================================================================

/** Longest installation name, characters. */
const MAX_NAME_LENGTH = 120;

/** Longest location, characters. */
const MAX_LOCATION_LENGTH = 200;

/** Installation types offered in the form, in display order (Req 3.1). */
const INSTALLATION_TYPES: readonly InstallationType[] = ["residential", "commercial", "industrial"];

/** Unit of the emission factor. */
const CARBON_UNIT = "kg CO₂/kWh";

/** Props of the number fields: free text with a decimal keyboard, checked by parseNumber. */
const DECIMAL_FIELD = { type: "text", inputMode: "decimal", autoComplete: "off", spellCheck: false } as const;

// ============================================================================
// Types
// ============================================================================

/** Raw form values, as typed. */
interface InstallationForm {
  name: string;
  location: string;
  type: InstallationType | "";
  /** Tariff, configured currency per kWh. Empty: Settings default or example. */
  tariff: string;
  /** Emission factor, kg CO2/kWh. Empty: Settings default or example. */
  carbonFactor: string;
}

type FieldName = keyof InstallationForm;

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

/** Validated input; an optional field left empty is undefined. */
interface ValidInstallation {
  name: string;
  location: string;
  type?: InstallationType;
  /** Configured currency per kWh (> 0). */
  tariff?: number;
  /** kg CO2/kWh (>= 0). */
  carbonFactor?: number;
}

type Validation = { ok: true; value: ValidInstallation } | { ok: false; errors: FieldErrors };

/** Tariff and emission factor that new readings of an installation use. */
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
  /** Configured currency, ISO 4217. */
  currency: string;
  /** Values that new readings use, per installation id. */
  references: Record<string, ReferencePair>;
  /** Values used when an installation leaves a field empty: Settings default or example. */
  fallback: ReferencePair;
}

interface PendingDelete {
  id: string;
  name: string;
  /** Records that the cascade delete removes with the installation. */
  dependents: RecordCounts;
}

interface Notice extends Message {
  type: "success" | "error";
}

const EMPTY_FORM: InstallationForm = { name: "", location: "", type: "", tariff: "", carbonFactor: "" };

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

/** Tariff or factor with up to six significant digits, so small values do not round to zero. */
function formatValue(value: number, lang: Language): string {
  return new Intl.NumberFormat(localeOf(lang), { maximumSignificantDigits: 6 }).format(value);
}

function formatDate(iso: string, lang: Language): string {
  const time = Date.parse(iso);
  return Number.isNaN(time) ? "—" : new Intl.DateTimeFormat(localeOf(lang), { dateStyle: "medium" }).format(time);
}

// ============================================================================
// Parsing and validation (Req 3.7, 19.1)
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

interface Check<T> {
  value?: T;
  error?: Message;
}

/** Required text, trimmed, up to `max` characters. */
function checkText(raw: string, max: number): Check<string> {
  const value = raw.trim();
  if (value === "") return { error: { key: "validation.required" } };
  if (value.length > max) return { error: { key: "validation.maxLength", params: { max } } };
  return { value };
}

/**
 * Optional tariff or emission factor: undefined when the field is empty,
 * otherwise a finite number that `isValid` (a Storage_Layer validator) accepts.
 */
function checkReference(
  raw: string,
  isValid: (value: unknown) => value is number,
  invalidKey: string,
): Check<number> {
  const parsed = parseNumber(raw);
  if (parsed.kind === "empty") return {};
  if (parsed.kind === "invalid") return { error: { key: "validation.number" } };
  if (parsed.kind === "infinite") return { error: { key: "validation.finite" } };
  return isValid(parsed.value) ? { value: parsed.value } : { error: { key: invalidKey } };
}

function toInstallationType(value: unknown): InstallationType | "" {
  return INSTALLATION_TYPES.find((type) => type === value) ?? "";
}

function validateForm(form: InstallationForm): Validation {
  const name = checkText(form.name, MAX_NAME_LENGTH);
  const location = checkText(form.location, MAX_LOCATION_LENGTH);
  const tariff = checkReference(form.tariff, isValidTariff, "validation.tariff");
  const carbonFactor = checkReference(form.carbonFactor, isValidCarbonFactor, "validation.carbonFactor");

  const errors: FieldErrors = {};
  if (name.error) errors.name = name.error;
  if (location.error) errors.location = location.error;
  if (tariff.error) errors.tariff = tariff.error;
  if (carbonFactor.error) errors.carbonFactor = carbonFactor.error;
  if (name.value === undefined || location.value === undefined || Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  const type = toInstallationType(form.type);
  return {
    ok: true,
    value: {
      name: name.value,
      location: location.value,
      type: type === "" ? undefined : type,
      tariff: tariff.value,
      carbonFactor: carbonFactor.value,
    },
  };
}

// ============================================================================
// Stored data
// ============================================================================

function referencesFor(installation: Installation | null): ReferencePair {
  return { tariff: resolveTariff(installation), carbonFactor: resolveCarbonFactor(installation) };
}

/** One consistent read of the active scope and the settings (browser only). */
function readPageData(revision: number): PageData {
  const scope = getActiveScope();
  const installations = getScopedStore(scope).installations.load();
  const references: Record<string, ReferencePair> = {};
  for (const installation of installations) {
    references[installation.id] = referencesFor(installation);
  }
  return {
    revision,
    scope,
    installations,
    currency: SettingsStorage.getCurrency(),
    references,
    fallback: referencesFor(null),
  };
}

/** Form values of a stored installation; stored numbers that are not valid show as empty fields. */
function formFromInstallation(installation: Installation): InstallationForm {
  return {
    name: installation.name,
    location: typeof installation.location === "string" ? installation.location : "",
    type: toInstallationType(installation.type),
    tariff: isValidTariff(installation.tariff) ? String(installation.tariff) : "",
    carbonFactor: isValidCarbonFactor(installation.carbonFactor) ? String(installation.carbonFactor) : "",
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
  // Last resort without Web Crypto: newInstallationId still checks for collisions.
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/** Installation id that the scope does not use yet. It never starts with the reserved "demo-" prefix. */
function newInstallationId(existingIds: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = `inst-${randomUuid()}`;
    if (!existingIds.has(id)) return id;
  }
  return `inst-${randomUuid()}-${Date.now().toString(36)}`;
}

/** Whether a cascade delete removes anything besides the installation itself. */
function hasDependents(counts: RecordCounts): boolean {
  return counts.equipment + counts.readings + counts.anomalies + counts.findings > 0;
}

/** "Equipos: 2 · Lecturas: 14 · Anomalías: 1 · Hallazgos: 0" */
function dependentsSummary(counts: RecordCounts, lang: Language): string {
  return [
    t("dependents.equipment", lang, { count: counts.equipment }),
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

/** Inner panel of a card (applied values, reference fields). */
const PANEL_STYLE = { background: "rgba(255, 255, 255, 0.025)", border: "1px solid rgba(255, 255, 255, 0.06)" } as const;

type BadgeTone = "own" | "default" | "info" | "neutral";

/** Text colours with >= 4.5:1 on the card surface. */
const BADGE_COLORS: Record<BadgeTone, string> = {
  own: colors.emeraldLight,
  default: colors.textSecondary,
  info: colors.petrolLight,
  neutral: colors.textSecondary,
};

/**
 * Pill label with the same shape as the Dashboard badge. Example values and
 * synthetic records use the Dashboard `Badge` itself, so those labels look the
 * same on every screen (Req 3.6).
 */
function Badge({ tone, children }: { tone: BadgeTone; children: ReactNode }) {
  const color = BADGE_COLORS[tone];
  return (
    <span
      className="inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium"
      style={{ color, border: `1px solid ${color}80`, background: "rgba(255, 255, 255, 0.03)" }}
    >
      {children}
    </span>
  );
}

/** Badge of a value origin; example values use the shared example badge (Req 3.6). */
function SourceBadge({ source, lang }: { source: ValueSource; lang: Language }) {
  const text = t(`installations.source.${source}`, lang);
  if (source === "example") return <ProvenanceBadge kind="example">{text}</ProvenanceBadge>;
  return <Badge tone={source === "installation" ? "own" : "default"}>{text}</Badge>;
}

/** Tariff or emission factor that new readings will use, with its origin (Req 3.6). */
function AppliedValue(props: { label: string; resolved: ResolvedValue; unit: string; lang: Language }) {
  const { label, resolved, unit, lang } = props;
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2 text-sm">
      <dt className="min-w-0" style={{ color: colors.textSecondary }}>
        {label}
      </dt>
      <dd className="flex min-w-0 flex-wrap items-center justify-end gap-2">
        <span className="font-mono tabular-nums break-all" style={{ color: colors.textPrimary }}>
          {formatValue(resolved.value, lang)} {unit}
        </span>
        <SourceBadge source={resolved.source} lang={lang} />
      </dd>
    </div>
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

/** Hint of an optional reference field: its rule, then the value used when it is left empty. */
function referenceHint(ruleKey: string, fallback: ResolvedValue, unit: string, lang: Language): string {
  const value = `${formatValue(fallback.value, lang)} ${unit}`;
  const usesKey = fallback.isExample ? "installations.emptyUses.example" : "installations.emptyUses.settings";
  return `${t(ruleKey, lang)} ${t(usesKey, lang, { value })}`;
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
      title={pending ? t("installations.delete.confirm", lang, { name: pending.name }) : t("common.delete", lang)}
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

interface InstallationCardProps {
  installation: Installation;
  references: ReferencePair;
  currency: string;
  lang: Language;
  /** True while a delete confirmation is open. */
  busy: boolean;
  onEdit: (installation: Installation) => void;
  onAskDelete: (installation: Installation) => void;
}

function InstallationCard(props: InstallationCardProps) {
  const { installation, references, currency, lang, busy, onEdit, onAskDelete } = props;
  const type = toInstallationType(installation.type);
  const synthetic = isDemoData(installation.id);

  return (
    <SpotlightCard className="h-full rounded-xl" style={SURFACE_STYLE}>
      <article className="flex h-full min-w-0 flex-col gap-4 p-5">
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
              style={{ color: colors.emeraldLight, background: "rgba(16, 185, 129, 0.1)" }}
              aria-hidden="true"
            >
              <Icon name="installations" size={18} />
            </span>
            <div className="min-w-0">
              <h3 className="text-base font-semibold tracking-tight break-words" style={{ color: colors.textPrimary }}>
                {installation.name}
              </h3>
              <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-sm" style={{ color: colors.textSecondary }}>
                <Icon name="language" size={14} className="shrink-0" />
                <span className="min-w-0 break-words">{installation.location || "—"}</span>
              </p>
            </div>
          </div>
          <Badge tone={installation.active ? "own" : "neutral"}>
            {t(installation.active ? "installations.active" : "installations.inactive", lang)}
          </Badge>
        </div>

        {(type !== "" || synthetic) && (
          <div className="flex flex-wrap gap-2">
            {type !== "" && <Badge tone="info">{t(`installations.type.${type}`, lang)}</Badge>}
            {synthetic && <ProvenanceBadge kind="synthetic">{t("label.synthetic", lang)}</ProvenanceBadge>}
          </div>
        )}

        <dl className="divide-y divide-white/5 rounded-lg px-3" style={PANEL_STYLE}>
          <AppliedValue
            label={t("installations.applied.tariff", lang)}
            resolved={references.tariff}
            unit={`${currency}/kWh`}
            lang={lang}
          />
          <AppliedValue
            label={t("installations.applied.carbonFactor", lang)}
            resolved={references.carbonFactor}
            unit={CARBON_UNIT}
            lang={lang}
          />
        </dl>

        <div
          className="mt-auto flex min-w-0 flex-wrap items-center justify-between gap-3 border-t pt-4"
          style={{ borderColor: "rgba(255, 255, 255, 0.06)" }}
        >
          <p className="flex items-center gap-1.5 text-xs" style={{ color: colors.textSecondary }}>
            <Icon name="calendar" size={14} className="shrink-0" />
            {t("installations.created", lang, { date: formatDate(installation.createdAt, lang) })}
          </p>
          {synthetic ? (
            <p className="text-xs" style={{ color: colors.textSecondary }}>
              {t("label.syntheticProtected", lang)}
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="ghost" onClick={() => onEdit(installation)} disabled={busy} icon="edit">
                {t("common.edit", lang)}
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => onAskDelete(installation)}
                disabled={busy}
                aria-label={t("installations.delete.aria", lang, { name: installation.name })}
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

export default function InstallationsPage() {
  const { lang } = useLanguage();
  const navigate = useNavigation();
  const isBrowser = useIsBrowser();
  const [revision, setRevision] = useState(0);
  const data = useMemo(() => (isBrowser ? readPageData(revision) : null), [isBrowser, revision]);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<InstallationForm>(EMPTY_FORM);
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

  const tariffUnit = `${data.currency}/kWh`;
  const usesExample = data.installations.some((installation) => {
    const references = data.references[installation.id];
    return references !== undefined && (references.tariff.isExample || references.carbonFactor.isExample);
  });
  const typeOptions = [
    { value: "", label: t("installations.type.unset", lang) },
    ...INSTALLATION_TYPES.map((type) => ({ value: type, label: t(`installations.type.${type}`, lang) })),
  ];

  const fieldError = (field: FieldName): string | undefined => {
    const message = fieldErrors[field];
    return message ? messageText(message, lang) : undefined;
  };

  const updateField = <K extends FieldName>(field: K, value: InstallationForm[K]) => {
    setForm((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  };

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFieldErrors({});
    setFormError(null);
    setNotice(null);
    setShowForm(true);
  };

  const openEdit = (installation: Installation) => {
    if (isDemoData(installation.id)) return; // synthetic records are protected
    setEditingId(installation.id);
    setForm(formFromInstallation(installation));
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
    setForm(EMPTY_FORM);
    setFieldErrors({});
    setFormError(null);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setNotice(null);
    const check = validateForm(form);
    if (!check.ok) {
      setFieldErrors(check.errors);
      setFormError({ key: "validation.summary" });
      return;
    }
    setFieldErrors({});
    const { value } = check;
    const store = getScopedStore(data.scope);
    let saved: boolean;

    if (editingId !== null) {
      if (isDemoData(editingId)) return;
      if (!store.installations.load().some((item) => item.id === editingId)) {
        setFormError({ key: "common.saveFailed", reasonKey: "storage.error.not_found" });
        return;
      }
      // An optional field left empty is set to undefined, which drops it from the stored JSON:
      // the installation then falls back to Settings or the example again.
      saved = store.installations.update(editingId, {
        name: value.name,
        location: value.location,
        type: value.type,
        tariff: value.tariff,
        carbonFactor: value.carbonFactor,
      });
    } else {
      const now = new Date().toISOString();
      const existingIds = new Set(store.installations.load().map((item) => item.id));
      saved = store.installations.add({
        id: newInstallationId(existingIds),
        name: value.name,
        location: value.location,
        ...(value.type !== undefined ? { type: value.type } : {}),
        ...(value.tariff !== undefined ? { tariff: value.tariff } : {}),
        ...(value.carbonFactor !== undefined ? { carbonFactor: value.carbonFactor } : {}),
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
    setNotice({ type: "success", key: "installations.saved" });
    setRevision((current) => current + 1);
  };

  const askDelete = (installation: Installation) => {
    if (isDemoData(installation.id)) return;
    const dependents = getScopedStore(data.scope).getDependents("installation", installation.id);
    setPendingDelete({ id: installation.id, name: installation.name, dependents });
    setNotice(null);
  };

  const confirmDelete = () => {
    if (pendingDelete === null) return;
    const deletedId = pendingDelete.id;
    setPendingDelete(null);
    if (isDemoData(deletedId)) return;
    // Cascade delete of the Storage_Layer: its equipment, readings, anomalies and findings go too (Req 19.5).
    const outcome = getScopedStore(data.scope).deleteInstallation(deletedId);
    if (outcome.ok) {
      setNotice(
        hasDependents(outcome.removed)
          ? { type: "success", key: "installations.delete.doneCascade", removed: outcome.removed }
          : { type: "success", key: "installations.delete.done" },
      );
      if (editingId === deletedId) closeForm();
    } else {
      setNotice({
        type: "error",
        key: "installations.delete.failed",
        reasonKey: `storage.error.${outcome.error ?? "write_failed"}`,
      });
    }
    // Re-read in both cases: a failed cascade may already have stored part of its writes.
    setRevision((current) => current + 1);
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        icon="installations"
        title={t("installations.title", lang)}
        subtitle={t("installations.subtitle", lang)}
        action={
          !showForm && (
            <Button onClick={openCreate} icon="add">
              {t("installations.add", lang)}
            </Button>
          )
        }
      />

      {data.scope === "demo" && (
        <Alert tone="info" title={t("demo.scopeTitle", lang)}>
          {t("demo.scopeNotice", lang)}
        </Alert>
      )}

      {notice && <Alert tone={notice.type} title={messageText(notice, lang)} />}

      {showForm && (
        <div ref={formRef} className="min-w-0 scroll-mt-24">
          <Card
            title={t(editingId === null ? "installations.add" : "installations.edit", lang)}
            subtitle={t("installations.formSubtitle", lang)}
            icon="installations"
          >
            <form onSubmit={handleSubmit} noValidate className="flex min-w-0 flex-col gap-5">
              <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
                <FieldInput
                  id="installation-name"
                  label={t("installations.name", lang)}
                  value={form.name}
                  onChange={(event) => updateField("name", event.target.value)}
                  placeholder={t("installations.namePlaceholder", lang)}
                  maxLength={MAX_NAME_LENGTH}
                  autoComplete="off"
                  error={fieldError("name")}
                />
                <FieldInput
                  id="installation-location"
                  label={t("installations.location", lang)}
                  value={form.location}
                  onChange={(event) => updateField("location", event.target.value)}
                  placeholder={t("installations.locationPlaceholder", lang)}
                  maxLength={MAX_LOCATION_LENGTH}
                  autoComplete="off"
                  error={fieldError("location")}
                />
                <Field label={t("installations.type", lang)} htmlFor="installation-type" className="sm:col-span-2 xl:col-span-1">
                  <Select
                    id="installation-type"
                    value={form.type}
                    onChange={(event) => updateField("type", toInstallationType(event.target.value))}
                    options={typeOptions}
                  />
                </Field>
              </div>

              <fieldset className="min-w-0 rounded-lg p-4" style={PANEL_STYLE}>
                <legend className="px-1 text-sm font-semibold" style={{ color: colors.textPrimary }}>
                  {t("installations.referenceSection", lang)}
                </legend>
                <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
                  <FieldInput
                    {...DECIMAL_FIELD}
                    id="installation-tariff"
                    label={t("installations.tariff", lang, { currency: data.currency })}
                    value={form.tariff}
                    onChange={(event) => updateField("tariff", event.target.value)}
                    className="tabular-nums"
                    error={fieldError("tariff")}
                    hint={referenceHint("installations.tariffHint", data.fallback.tariff, tariffUnit, lang)}
                  />
                  <FieldInput
                    {...DECIMAL_FIELD}
                    id="installation-carbon-factor"
                    label={t("installations.carbonFactor", lang)}
                    value={form.carbonFactor}
                    onChange={(event) => updateField("carbonFactor", event.target.value)}
                    error={fieldError("carbonFactor")}
                    hint={referenceHint(
                      "installations.carbonFactorHint",
                      data.fallback.carbonFactor,
                      CARBON_UNIT,
                      lang,
                    )}
                  />
                </div>
                <p className="mt-4 flex items-start gap-2 text-xs" style={{ color: colors.textSecondary }}>
                  <Icon name="info" size={14} className="mt-0.5 shrink-0" />
                  <span className="min-w-0">{t("installations.referenceOrder", lang)}</span>
                </p>
              </fieldset>

              {formError && <Alert tone="warning" title={messageText(formError, lang)} />}

              <div
                className="flex flex-wrap justify-end gap-3 border-t pt-4"
                style={{ borderColor: "rgba(255, 255, 255, 0.06)" }}
              >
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

      {usesExample && (
        <Alert tone="warning" title={t("installations.exampleNotice", lang)}>
          <Button variant="secondary" size="sm" className="mt-2" onClick={() => navigate("/settings")} icon="settings">
            {t("common.goToSettings", lang)}
          </Button>
        </Alert>
      )}

      {data.installations.length === 0 ? (
        <EmptyState
          title={t("installations.empty", lang)}
          description={t("installations.emptyHint", lang)}
          action={
            !showForm && (
              <Button size="sm" onClick={openCreate} icon="add" className="mt-2">
                {t("installations.add", lang)}
              </Button>
            )
          }
        />
      ) : (
        <AnimatedList as="ul" className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {data.installations.map((installation) => (
            <InstallationCard
              key={installation.id}
              installation={installation}
              references={data.references[installation.id] ?? data.fallback}
              currency={data.currency}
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
