"use client";

/**
 * ENERGIAVIVA AI - Settings page (Req 3.6, 18.2).
 *
 * Currency, default tariff and default emission factor, stored only through
 * the validators and setters of SettingsStorage. A calculation uses the
 * installation's own value first, then these defaults, then the built-in
 * example values, which the app always labels as examples. Readings already
 * stored keep the values they were calculated with.
 *
 * Hydration: storage is read only in the browser (useSyncExternalStore +
 * useMemo); each field shows the stored value until the user edits it.
 */

import { useMemo, useState, useSyncExternalStore } from "react";
import type { FormEvent, ReactNode } from "react";
import { useLanguage, useNavigation } from "@/components/Layout";
import Card from "@/components/Card";
import Button from "@/components/Button";
import { Icon } from "@/components/icons";
import { Input } from "@/components/Input";
import { Alert, Field, LoadingState, Select } from "@/components/ui";
import {
  DEFAULT_CURRENCY,
  SettingsStorage,
  isValidCarbonFactor,
  isValidCurrencyCode,
  isValidTariff,
} from "@/lib/storage";
import type { EditableValue } from "@/lib/storage";
import { t } from "@/lib/i18n";
import { tAbout } from "@/lib/i18n/about";
import { colors } from "@/lib/effects";
import type { Language } from "@/lib/types";

/** Currencies offered in the list; any other ISO 4217 code can be typed. */
const COMMON_CURRENCIES = ["USD", "PYG", "EUR", "ARS", "BRL"] as const;

/** Select value that reveals the free ISO code field. */
const OTHER_CURRENCY = "other";

type Section = "currency" | "tariff" | "carbon";

interface Feedback {
  type: "success" | "error";
  /** i18n key, translated at render time so it follows language changes. */
  key: string;
}

interface SettingsSnapshot {
  /** Revision that produced this read; it changes after every edit. */
  revision: number;
  /** ISO 4217 code. */
  currency: string;
  /** Default tariff, configured currency per kWh. */
  tariff: EditableValue;
  /** Default emission factor, kg CO2/kWh. */
  carbonFactor: EditableValue;
}

const subscribeToNothing = () => () => {};
const getBrowserSnapshot = () => true;
const getServerSnapshot = () => false;

/** False on the server and during hydration, true afterwards: storage can then be read without a hydration mismatch. */
function useIsBrowser(): boolean {
  return useSyncExternalStore(subscribeToNothing, getBrowserSnapshot, getServerSnapshot);
}

function readSettings(revision: number): SettingsSnapshot {
  return {
    revision,
    currency: SettingsStorage.getCurrency(),
    tariff: SettingsStorage.getTariff(),
    carbonFactor: SettingsStorage.getCarbonFactor(),
  };
}

/** Typed number with "." or "," as decimal separator; NaN when it is not a plain number. */
function parseDecimal(raw: string): number {
  const text = raw.trim();
  if (!/^[+-]?(\d+([.,]\d*)?|[.,]\d+)([eE][+-]?\d+)?$/.test(text)) return Number.NaN;
  return Number(text.replace(",", "."));
}

function isCommonCurrency(code: string): boolean {
  return (COMMON_CURRENCIES as readonly string[]).includes(code);
}

function formatValue(value: number, lang: Language): string {
  return new Intl.NumberFormat(lang === "es" ? "es-AR" : "en-US", { maximumSignificantDigits: 6 }).format(value);
}

type BadgeTone = "example" | "user" | "default";

const BADGE_COLORS: Record<BadgeTone, string> = {
  example: colors.warning,
  user: colors.emeraldLight,
  default: colors.textSecondary,
};

function Badge({ tone, children }: { tone: BadgeTone; children: ReactNode }) {
  const color = BADGE_COLORS[tone];
  return (
    <span
      className="inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium"
      style={{ color, background: `${color}1a`, border: `1px solid ${color}66` }}
    >
      {children}
    </span>
  );
}

/** "Example value" (Req 3.6) or "your value" label of a tariff or emission factor. */
function ValueBadge({ editable, lang }: { editable: EditableValue; lang: Language }) {
  return editable.isExample ? (
    <Badge tone="example">{t("settings.example", lang)}</Badge>
  ) : (
    <Badge tone="user">{t("settings.userValue", lang)}</Badge>
  );
}

/** Current stored value with its badge aligned to the right, plus an optional example note. */
function CurrentValue({
  value,
  badge,
  note,
  lang,
}: {
  value: string;
  badge: ReactNode;
  note?: string;
  lang: Language;
}) {
  return (
    <div
      className="min-w-0 rounded-lg px-4 py-3"
      style={{ background: "rgba(255, 255, 255, 0.025)", border: "1px solid rgba(255, 255, 255, 0.06)" }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em]" style={{ color: "#8b95a1" }}>
            {t("settings.current", lang)}
          </p>
          <p className="mt-1 break-words font-mono text-lg font-semibold" style={{ color: colors.textPrimary }}>
            {value}
          </p>
        </div>
        <div className="shrink-0 pt-0.5">{badge}</div>
      </div>
      {note && (
        <p className="mt-2 text-xs" style={{ color: "#fcd34d" }}>
          {note}
        </p>
      )}
    </div>
  );
}

function FeedbackLine({ feedback, lang }: { feedback: Feedback | undefined; lang: Language }) {
  if (!feedback) return null;
  return <Alert tone={feedback.type} title={t(feedback.key, lang)} />;
}

/** Save and reset buttons, pinned to the bottom of the card so the three cards line up. */
function Actions({ children }: { children: ReactNode }) {
  return (
    <div
      className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-4"
      style={{ borderTop: "1px solid rgba(255, 255, 255, 0.06)" }}
    >
      {children}
    </div>
  );
}

export default function SettingsPage() {
  const { lang } = useLanguage();
  const navigate = useNavigation();
  const isBrowser = useIsBrowser();
  const [revision, setRevision] = useState(0);
  const settings = useMemo(() => (isBrowser ? readSettings(revision) : null), [isBrowser, revision]);
  // Drafts stay null until the user edits a field, so the field shows the stored value.
  const [currencyChoice, setCurrencyChoice] = useState<string | null>(null);
  const [customCurrency, setCustomCurrency] = useState<string | null>(null);
  const [tariffDraft, setTariffDraft] = useState<string | null>(null);
  const [carbonDraft, setCarbonDraft] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Partial<Record<Section, Feedback>>>({});

  if (!settings) {
    return <LoadingState label={t("status.loading", lang)} variant="card" />;
  }

  const storedIsCommon = isCommonCurrency(settings.currency);
  const selectValue = currencyChoice ?? (storedIsCommon ? settings.currency : OTHER_CURRENCY);
  const customValue = customCurrency ?? (storedIsCommon ? "" : settings.currency);
  const tariffValue = tariffDraft ?? String(settings.tariff.value);
  const carbonValue = carbonDraft ?? String(settings.carbonFactor.value);

  const report = (section: Section, next: Feedback | undefined) =>
    setFeedback((current) => ({ ...current, [section]: next }));
  const refresh = () => setRevision((value) => value + 1);

  const saveCurrency = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const code = (selectValue === OTHER_CURRENCY ? customValue : selectValue).trim().toUpperCase();
    if (!isValidCurrencyCode(code)) {
      report("currency", { type: "error", key: "validation.currency" });
      return;
    }
    if (!SettingsStorage.setCurrency(code)) {
      report("currency", { type: "error", key: "settings.saveFailed" });
      return;
    }
    setCurrencyChoice(null);
    setCustomCurrency(null);
    report("currency", { type: "success", key: "settings.saved" });
    refresh();
  };

  const resetCurrency = () => {
    if (!SettingsStorage.setCurrency(DEFAULT_CURRENCY)) {
      report("currency", { type: "error", key: "settings.saveFailed" });
      return;
    }
    setCurrencyChoice(null);
    setCustomCurrency(null);
    report("currency", { type: "success", key: "settings.resetCurrencyDone" });
    refresh();
  };

  const saveTariff = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = parseDecimal(tariffValue);
    if (!isValidTariff(value)) {
      report("tariff", { type: "error", key: "validation.tariff" });
      return;
    }
    if (!SettingsStorage.setTariff(value)) {
      report("tariff", { type: "error", key: "settings.saveFailed" });
      return;
    }
    setTariffDraft(null);
    report("tariff", { type: "success", key: "settings.saved" });
    refresh();
  };

  const resetTariff = () => {
    SettingsStorage.resetTariff();
    setTariffDraft(null);
    report("tariff", { type: "success", key: "settings.resetExampleDone" });
    refresh();
  };

  const saveCarbonFactor = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = parseDecimal(carbonValue);
    if (!isValidCarbonFactor(value)) {
      report("carbon", { type: "error", key: "validation.carbonFactor" });
      return;
    }
    if (!SettingsStorage.setCarbonFactor(value)) {
      report("carbon", { type: "error", key: "settings.saveFailed" });
      return;
    }
    setCarbonDraft(null);
    report("carbon", { type: "success", key: "settings.saved" });
    refresh();
  };

  const resetCarbonFactor = () => {
    SettingsStorage.resetCarbonFactor();
    setCarbonDraft(null);
    report("carbon", { type: "success", key: "settings.resetExampleDone" });
    refresh();
  };

  const currencyOptions = [
    ...COMMON_CURRENCIES.map((code) => ({ value: code, label: t(`settings.currency.${code}`, lang) })),
    { value: OTHER_CURRENCY, label: t("settings.currency.other", lang) },
  ];
  const numberInput = { type: "number", inputMode: "decimal", step: "any", min: "0" } as const;

  return (
    <div className="min-w-0 space-y-6">
      <header className="flex min-w-0 items-start gap-4">
        <span className="ev-card__icon mt-0.5" aria-hidden="true">
          <Icon name="settings" size={20} />
        </span>
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight" style={{ color: colors.textPrimary }}>
            {t("settings.title", lang)}
          </h1>
          <p className="mt-1 max-w-3xl text-sm" style={{ color: colors.textSecondary }}>
            {t("settings.subtitle", lang)}
          </p>
        </div>
      </header>
      <Alert tone="info" title={t("settings.priority", lang)}>
        {t("settings.appliesToNew", lang)}
      </Alert>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
        <Card title={t("settings.currency.title", lang)} icon="coin" className="flex h-full flex-col">
          <form onSubmit={saveCurrency} noValidate className="flex flex-1 flex-col gap-4">
            <CurrentValue
              value={settings.currency}
              badge={
                settings.currency === DEFAULT_CURRENCY ? (
                  <Badge tone="default">{t("settings.currency.default", lang)}</Badge>
                ) : (
                  <Badge tone="user">{t("settings.userValue", lang)}</Badge>
                )
              }
              lang={lang}
            />
            <Field
              label={t("settings.currency.label", lang)}
              htmlFor="settings-currency"
              hint={selectValue === OTHER_CURRENCY ? undefined : t("settings.currency.hint", lang)}
            >
              <Select
                id="settings-currency"
                aria-describedby={selectValue === OTHER_CURRENCY ? undefined : "settings-currency-message"}
                value={selectValue}
                onChange={(event) => {
                  setCurrencyChoice(event.target.value);
                  report("currency", undefined);
                }}
                options={currencyOptions}
              />
            </Field>
            {selectValue === OTHER_CURRENCY && (
              <Field
                label={t("settings.currency.customLabel", lang)}
                htmlFor="settings-currency-custom"
                hint={t("settings.currency.hint", lang)}
              >
                <Input
                  id="settings-currency-custom"
                  aria-describedby="settings-currency-custom-message"
                  value={customValue}
                  onChange={(event) => {
                    setCustomCurrency(event.target.value.toUpperCase());
                    report("currency", undefined);
                  }}
                  maxLength={3}
                  placeholder="CLP"
                  autoComplete="off"
                  spellCheck={false}
                />
              </Field>
            )}
            <FeedbackLine feedback={feedback.currency} lang={lang} />
            <Actions>
              <Button type="submit" icon="save">
                {t("common.save", lang)}
              </Button>
              <Button
                type="button"
                variant="ghost"
                icon="refresh"
                onClick={resetCurrency}
                disabled={settings.currency === DEFAULT_CURRENCY}
              >
                {t("settings.resetCurrency", lang, { code: DEFAULT_CURRENCY })}
              </Button>
            </Actions>
          </form>
        </Card>

        <Card title={t("settings.tariff.title", lang)} icon="coin" className="flex h-full flex-col">
          <form onSubmit={saveTariff} noValidate className="flex flex-1 flex-col gap-4">
            <CurrentValue
              value={`${formatValue(settings.tariff.value, lang)} ${settings.currency}/kWh`}
              badge={<ValueBadge editable={settings.tariff} lang={lang} />}
              note={
                settings.tariff.isExample
                  ? t("settings.exampleNote", lang, { value: formatValue(settings.tariff.value, lang) })
                  : undefined
              }
              lang={lang}
            />
            <Field
              label={t("settings.tariff.label", lang, { currency: settings.currency })}
              htmlFor="settings-tariff"
              hint={t("settings.tariff.hint", lang)}
            >
              <Input
                {...numberInput}
                id="settings-tariff"
                aria-describedby="settings-tariff-message"
                value={tariffValue}
                onChange={(event) => {
                  setTariffDraft(event.target.value);
                  report("tariff", undefined);
                }}
              />
            </Field>
            <FeedbackLine feedback={feedback.tariff} lang={lang} />
            <Actions>
              <Button type="submit" icon="save">
                {t("common.save", lang)}
              </Button>
              <Button
                type="button"
                variant="ghost"
                icon="refresh"
                onClick={resetTariff}
                disabled={settings.tariff.isExample}
              >
                {t("settings.reset", lang)}
              </Button>
            </Actions>
          </form>
        </Card>

        <Card title={t("settings.carbon.title", lang)} icon="leaf" className="flex h-full flex-col">
          <form onSubmit={saveCarbonFactor} noValidate className="flex flex-1 flex-col gap-4">
            <CurrentValue
              value={`${formatValue(settings.carbonFactor.value, lang)} kg CO₂/kWh`}
              badge={<ValueBadge editable={settings.carbonFactor} lang={lang} />}
              note={
                settings.carbonFactor.isExample
                  ? t("settings.exampleNote", lang, { value: formatValue(settings.carbonFactor.value, lang) })
                  : undefined
              }
              lang={lang}
            />
            <Field label={t("settings.carbon.label", lang)} htmlFor="settings-carbon" hint={t("settings.carbon.hint", lang)}>
              <Input
                {...numberInput}
                id="settings-carbon"
                aria-describedby="settings-carbon-message"
                value={carbonValue}
                onChange={(event) => {
                  setCarbonDraft(event.target.value);
                  report("carbon", undefined);
                }}
              />
            </Field>
            <FeedbackLine feedback={feedback.carbon} lang={lang} />
            <Actions>
              <Button type="submit" icon="save">
                {t("common.save", lang)}
              </Button>
              <Button
                type="button"
                variant="ghost"
                icon="refresh"
                onClick={resetCarbonFactor}
                disabled={settings.carbonFactor.isExample}
              >
                {t("settings.reset", lang)}
              </Button>
            </Actions>
          </form>
        </Card>
      </div>

      {/* Discreet link to the "About the project" page */}
      <div
        className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl px-5 py-4"
        style={{ background: "rgba(255, 255, 255, 0.025)", border: "1px solid var(--ev-line)" }}
      >
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 shrink-0" style={{ color: colors.emeraldLight }} aria-hidden="true">
            <Icon name="info" size={18} />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold" style={{ color: colors.textPrimary }}>
              {tAbout("about.title", lang)}
            </p>
            <p className="text-sm" style={{ color: colors.textSecondary }}>
              {tAbout("about.settings.text", lang)}
            </p>
          </div>
        </div>
        <Button type="button" variant="secondary" size="sm" icon="chevron-right" onClick={() => navigate("/about")}>
          {tAbout("about.settings.open", lang)}
        </Button>
      </div>
    </div>
  );
}
