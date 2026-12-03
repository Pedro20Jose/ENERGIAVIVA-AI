"use client";

/**
 * ENERGIAVIVA AI - Global footer (V8, task 4.3 reopening).
 *
 * Rendered by `Layout` at the end of the content column, in normal flow (no
 * `fixed`/`sticky`), so it never covers the sidebar or the page. It is hidden
 * when printing (`no-print` plus Tailwind's `print:hidden`), so Reports still
 * prints clean.
 *
 * `lang`, `navigate` and the brand mark come from `Layout` as props, like
 * `GuidedTour`: importing `useNavigation` from `Layout` here would create a
 * circular import. `navigate` is the same function `useNavigation` returns.
 */

import type { ReactNode } from "react";
import type { Language } from "@/lib/types";
import { Icon } from "@/components/icons";
import { DOCS_URL, LICENSE_URL, REPO_URL, tAbout, type AboutKey } from "@/lib/i18n/about";

interface AppFooterProps {
  lang: Language;
  /** In-app navigation; accepts `/about#privacy` style anchors. */
  navigate: (path: string) => void;
  /** Logo drawn next to the wordmark. */
  brandMark: ReactNode;
  /** Extra bottom space so the guided-tour pill (demo mode) does not cover the footer. */
  extraBottomSpace?: boolean;
}

const LINK_CLASS =
  "ev-focusable inline-flex items-center gap-1.5 rounded text-sm underline-offset-4 transition-colors hover:underline";

function ExternalLink({ href, label, lang }: { href: string; label: AboutKey; lang: Language }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={LINK_CLASS}
      style={{ color: "var(--ev-text)" }}
    >
      {tAbout(label, lang)}
      <Icon name="external" size={14} aria-hidden="true" />
      <span className="sr-only">{tAbout("common.newTab", lang)}</span>
    </a>
  );
}

function InternalLink({ onClick, label, lang }: { onClick: () => void; label: AboutKey; lang: Language }) {
  return (
    <button type="button" onClick={onClick} className={`${LINK_CLASS} text-left`} style={{ color: "var(--ev-text)" }}>
      {tAbout(label, lang)}
    </button>
  );
}

export default function AppFooter({ lang, navigate, brandMark, extraBottomSpace = false }: AppFooterProps) {
  const text = (key: AboutKey) => tAbout(key, lang);
  return (
    <footer
      aria-label={text("footer.label")}
      className={`no-print print:hidden relative min-w-0 ${extraBottomSpace ? "pb-24" : ""}`}
      style={{ borderTop: "1px solid var(--ev-line)", background: "var(--ev-sidebar-bg)" }}
    >
      <div className="mx-auto grid w-full min-w-0 max-w-[1680px] grid-cols-1 gap-6 px-4 py-6 sm:px-6 md:grid-cols-3 lg:px-8">
        {/* Brand and authorship */}
        <div className="min-w-0 space-y-2">
          <div className="flex items-center gap-2.5">
            {brandMark}
            <span className="flex items-center">
              <span className="ev-wordmark">ENERGIAVIVA</span>
              <span className="ev-wordmark__ai">AI</span>
            </span>
          </div>
          <p className="text-sm" style={{ color: "var(--ev-text-strong)" }}>
            {text("footer.designedBy")}
          </p>
          <p className="text-sm" style={{ color: "var(--ev-text)" }}>
            {text("footer.independent")}
          </p>
        </div>

        {/* Version and context */}
        <ul className="min-w-0 space-y-1.5 text-sm" style={{ color: "var(--ev-text)" }}>
          <li>{text("footer.copyright")}</li>
          <li>{text("footer.version")}</li>
          <li className="inline-flex items-center gap-1.5">
            <span style={{ color: "var(--ev-emerald-light)" }} aria-hidden="true">
              <Icon name="sparkles" size={14} />
            </span>
            {text("footer.builtWith")}
          </li>
          <li>{text("footer.event")}</li>
        </ul>

        {/* Links */}
        <nav aria-label={text("footer.links")} className="min-w-0">
          <p
            className="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em]"
            style={{ color: "var(--ev-text-faint)" }}
          >
            {text("footer.links")}
          </p>
          <ul className="space-y-1.5">
            <li>
              <ExternalLink href={REPO_URL} label="footer.github" lang={lang} />
            </li>
            <li>
              <ExternalLink href={DOCS_URL} label="footer.docs" lang={lang} />
            </li>
            <li>
              <ExternalLink href={LICENSE_URL} label="footer.license" lang={lang} />
            </li>
            <li>
              <InternalLink onClick={() => navigate("/about")} label="footer.about" lang={lang} />
            </li>
            <li>
              <InternalLink onClick={() => navigate("/about#privacy")} label="footer.privacy" lang={lang} />
            </li>
          </ul>
        </nav>
      </div>
    </footer>
  );
}
