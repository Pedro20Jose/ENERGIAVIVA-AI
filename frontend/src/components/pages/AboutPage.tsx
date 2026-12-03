"use client";

/**
 * ENERGIAVIVA AI - "About the project" page (V8, task 4.3 reopening).
 *
 * Static, informative page: identity and authorship, mission, the EHDE
 * components, the synthetic validation figures (taken from
 * docs/EHDE_METHOD.md, section 9, seeds 130–159), technologies, development
 * credits and the privacy notes (`id="privacy"`, the footer's anchor). The
 * privacy text describes what lib/storage.ts, lib/api.ts and backend/app
 * actually do. Every string comes from lib/i18n/about.ts.
 */

import type { ReactNode } from "react";
import { useLanguage } from "@/components/Layout";
import Card from "@/components/Card";
import { Icon, type IconName } from "@/components/icons";
import { Alert, Section } from "@/components/ui";
import { CountUp, SpotlightCard } from "@/components/effects";
import { colors } from "@/lib/effects";
import type { Language } from "@/lib/types";
import { DOCS_URL, LICENSE_URL, REPO_URL, tAbout, type AboutKey } from "@/lib/i18n/about";

/** Final evaluation figures: corrected EHDE, revised rule, seeds 130–159. */
interface Metric {
  label: AboutKey;
  value: number;
  decimals: number;
  prefix?: string;
  suffix?: string;
  note?: AboutKey;
}

const METRICS: Metric[] = [
  { label: "about.validation.tests", value: 2628, decimals: 0 },
  { label: "about.validation.seeds", value: 30, decimals: 0 },
  { label: "about.validation.readings", value: 25200, decimals: 0 },
  { label: "about.validation.coverage", value: 99.6, decimals: 1, suffix: " %" },
  { label: "about.validation.precision", value: 62.3, decimals: 1, suffix: " %" },
  { label: "about.validation.recall", value: 92.8, decimals: 1, suffix: " %" },
  { label: "about.validation.f1", value: 74.5, decimals: 1, suffix: " %" },
  { label: "about.validation.fp", value: 77.4, decimals: 1, prefix: "−", suffix: " %", note: "about.validation.vsOriginal" },
  { label: "about.validation.fn", value: 89.9, decimals: 1, prefix: "−", suffix: " %", note: "about.validation.vsOriginal" },
];

const ENGINE: { key: AboutKey; icon: IconName }[] = [
  { key: "about.engine.physics", icon: "bolt" },
  { key: "about.engine.statistics", icon: "readings" },
  { key: "about.engine.ml", icon: "discovery" },
  { key: "about.engine.context", icon: "clock" },
  { key: "about.engine.fusion", icon: "filter" },
  { key: "about.engine.explain", icon: "recommendations" },
  { key: "about.engine.simulation", icon: "simulation" },
  { key: "about.engine.optimization", icon: "optimizer" },
];

/** Checked in backend/requirements.txt (and backend/.python-version) and frontend/package.json. */
const TECH_BACKEND = ["Python", "FastAPI", "NumPy", "Pandas", "SciPy", "scikit-learn"];
const TECH_FRONTEND = ["Next.js", "React", "TypeScript", "Tailwind CSS", "Recharts"];

const PRIVACY: { title: AboutKey; text: AboutKey; extra?: AboutKey; icon: IconName }[] = [
  { title: "about.privacy.storage.title", text: "about.privacy.storage.text", icon: "save" },
  {
    title: "about.privacy.backend.title",
    text: "about.privacy.backend.text",
    extra: "about.privacy.hosting.text",
    icon: "plug",
  },
  { title: "about.privacy.server.title", text: "about.privacy.server.text", icon: "check" },
  { title: "about.privacy.tracking.title", text: "about.privacy.tracking.text", icon: "info" },
];

function ExternalLink({ href, children, lang }: { href: string; children: ReactNode; lang: Language }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="ev-focusable inline-flex items-center gap-1.5 break-all rounded font-medium underline-offset-4 hover:underline"
      style={{ color: colors.emeraldLight }}
    >
      {children}
      <Icon name="external" size={14} aria-hidden="true" />
      <span className="sr-only">{tAbout("common.newTab", lang)}</span>
    </a>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-[0.12em]" style={{ color: "var(--ev-text-faint)" }}>
        {label}
      </dt>
      <dd className="mt-1 break-words text-sm" style={{ color: colors.textPrimary }}>
        {children}
      </dd>
    </div>
  );
}

function TechList({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="min-w-0">
      <p className="mb-2 text-sm font-medium" style={{ color: colors.textSecondary }}>
        {title}
      </p>
      <ul className="flex flex-wrap gap-2">
        {items.map((name) => (
          <li
            key={name}
            className="rounded-full px-3 py-1 text-sm"
            style={{
              color: colors.textPrimary,
              background: "rgba(16, 185, 129, 0.08)",
              border: "1px solid var(--ev-line-emerald)",
            }}
          >
            {name}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function AboutPage() {
  const { lang } = useLanguage();
  const text = (key: AboutKey) => tAbout(key, lang);
  const locale = lang === "es" ? "es-ES" : "en-US";

  return (
    <div className="min-w-0 space-y-8">
      <header className="flex min-w-0 items-start gap-4">
        <span className="ev-card__icon mt-0.5" aria-hidden="true">
          <Icon name="info" size={20} />
        </span>
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight" style={{ color: colors.textPrimary }}>
            {text("about.title")}
          </h1>
          <p className="mt-1 max-w-3xl text-sm" style={{ color: colors.textSecondary }}>
            {text("about.subtitle")}
          </p>
        </div>
      </header>

      {/* Identity and mission */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card title={text("about.identity.title")} icon="installations" className="lg:col-span-2">
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Fact label={text("about.identity.project")}>ENERGIAVIVA AI</Fact>
            <Fact label={text("about.identity.version")}>{text("about.identity.versionValue")}</Fact>
            <Fact label={text("about.identity.author")}>
              <span className="font-medium">Pedro José Silva Ocampos</span>
              <span className="mt-0.5 block" style={{ color: colors.textSecondary }}>
                {text("about.identity.role")}
              </span>
            </Fact>
            <Fact label={text("about.identity.event")}>{text("about.identity.eventValue")}</Fact>
            <Fact label={text("about.identity.license")}>
              <ExternalLink href={LICENSE_URL} lang={lang}>
                {text("about.identity.licenseValue")}
              </ExternalLink>
            </Fact>
            <Fact label={text("about.identity.repo")}>
              <ExternalLink href={REPO_URL} lang={lang}>
                github.com/Pedro20Jose/ENERGIAVIVA-AI
              </ExternalLink>
            </Fact>
          </dl>
          <p className="mt-4 text-sm" style={{ color: colors.textSecondary }}>
            {text("about.identity.notCompany")}
          </p>
        </Card>

        <SpotlightCard className="h-full rounded-xl p-6" style={{ border: "1px solid var(--ev-line-emerald)" }}>
          <div className="mb-3 flex items-center gap-3">
            <span className="ev-card__icon" aria-hidden="true">
              <Icon name="optimizer" size={20} />
            </span>
            <h2 className="text-base font-semibold tracking-tight" style={{ color: colors.textPrimary }}>
              {text("about.mission.title")}
            </h2>
          </div>
          <p className="text-base leading-relaxed" style={{ color: colors.textPrimary }}>
            {text("about.mission.text")}
          </p>
        </SpotlightCard>
      </div>

      {/* EHDE engine */}
      <Section title={text("about.engine.title")} description={text("about.engine.description")}>
        <Card>
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {ENGINE.map((item) => (
              <li key={item.key} className="flex min-w-0 items-start gap-3">
                <span className="mt-0.5 shrink-0" style={{ color: colors.emeraldLight }} aria-hidden="true">
                  <Icon name={item.icon} size={18} />
                </span>
                <span className="min-w-0 text-sm" style={{ color: colors.textSecondary }}>
                  {text(item.key)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </Section>

      {/* Experimental validation */}
      <Section title={text("about.validation.title")} description={text("about.validation.label")}>
        <div className="space-y-4">
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {METRICS.map((metric) => (
              <li key={metric.label} className="min-w-0">
                <SpotlightCard className="h-full rounded-xl p-5" style={{ border: "1px solid var(--ev-line-emerald)" }}>
                  <p className="text-sm font-medium" style={{ color: colors.textSecondary }}>
                    {text(metric.label)}
                  </p>
                  <p
                    className="mt-1 text-3xl font-semibold tracking-tight tabular-nums"
                    style={{ color: colors.emeraldLight }}
                  >
                    <CountUp
                      to={metric.value}
                      decimals={metric.decimals}
                      locale={locale}
                      prefix={metric.prefix}
                      suffix={metric.suffix}
                    />
                  </p>
                  {metric.note && (
                    <p className="mt-1 text-xs" style={{ color: colors.textSecondary }}>
                      {text(metric.note)}
                    </p>
                  )}
                </SpotlightCard>
              </li>
            ))}
          </ul>

          <Card title={text("about.validation.effects")} icon="reports">
            <ul className="space-y-2 text-sm" style={{ color: colors.textSecondary }}>
              <li>{text("about.validation.algorithmic")}</li>
              <li>{text("about.validation.methodological")}</li>
              <li>{text("about.validation.combined")}</li>
            </ul>
          </Card>

          <Alert tone="info" title={text("about.validation.warning")}>
            <p>{text("about.validation.warningText")}</p>
            <p className="mt-2">
              <ExternalLink href={DOCS_URL} lang={lang}>
                {text("about.validation.docs")}
              </ExternalLink>
            </p>
          </Alert>
        </div>
      </Section>

      {/* Technologies and development */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card title={text("about.tech.title")} icon="equipment">
          <div className="space-y-4">
            <TechList title={text("about.tech.backend")} items={TECH_BACKEND} />
            <TechList title={text("about.tech.frontend")} items={TECH_FRONTEND} />
          </div>
        </Card>
        <Card title={text("about.dev.title")} icon="sparkles">
          <div className="space-y-3 text-sm" style={{ color: colors.textSecondary }}>
            <p>{text("about.dev.kiro")}</p>
            <p>{text("about.dev.noSponsor")}</p>
          </div>
        </Card>
      </div>

      {/* Privacy and responsible use: anchor of the footer link */}
      <Section id="privacy" title={text("about.privacy.title")} className="scroll-mt-24">
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {PRIVACY.map((item) => (
              <Card key={item.title} title={text(item.title)} icon={item.icon}>
                <p className="text-sm" style={{ color: colors.textSecondary }}>
                  {text(item.text)}
                </p>
                {item.extra && (
                  <p className="mt-2 text-sm" style={{ color: colors.textSecondary }}>
                    {text(item.extra)}
                  </p>
                )}
              </Card>
            ))}
          </div>
          <Alert tone="info" title={text("about.privacy.notice")}>
            {text("about.privacy.noticeText")}
          </Alert>
        </div>
      </Section>
    </div>
  );
}
