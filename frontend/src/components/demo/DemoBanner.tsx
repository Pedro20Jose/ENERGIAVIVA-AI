"use client";

/**
 * ENERGIAVIVA AI - Permanent "synthetic data" banner of demo mode (Req 16.4, 16.5)
 *
 * Rendered by the Layout under the top bar on every page while demo mode is on.
 * It reuses the Dashboard text `dashboard.demo.banner`, opens the guided tour
 * and resets the demo after an explicit confirmation. Resetting calls
 * `DemoStorage.reset()` (demo keys only) and goes back to the real data, which
 * stays untouched.
 *
 * V8 (task 4.3): a compact strip in normal flow, below the sticky header. It
 * is not sticky and not positioned, so it never covers the header or the page;
 * it scrolls away with the content. Its horizontal padding matches the header.
 */

import { useState } from "react";
import Button from "@/components/Button";
import { Icon } from "@/components/icons";
import { t } from "@/lib/i18n";
import { tV8 } from "@/lib/i18n/v8";
import type { Language } from "@/lib/types";
import { openGuidedTour, resetDemo } from "./demoEvents";

/** Amber text with >= 4.5:1 contrast on the dark shell background. */
const AMBER = "#fcd34d";

export default function DemoBanner({ lang }: { lang: Language }) {
  const [confirming, setConfirming] = useState(false);

  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 sm:px-6 lg:px-8"
      style={{
        background: "linear-gradient(90deg, rgba(245, 158, 11, 0.1), rgba(245, 158, 11, 0.04) 60%, rgba(245, 158, 11, 0.02))",
        borderBottom: "1px solid rgba(245, 158, 11, 0.28)",
      }}
    >
      <p role="status" className="flex min-w-0 flex-1 items-center gap-2.5 text-xs font-medium sm:text-sm" style={{ color: AMBER }}>
        <span
          className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold tracking-[0.14em]"
          style={{ border: "1px solid rgba(245, 158, 11, 0.45)", background: "rgba(245, 158, 11, 0.12)" }}
        >
          <Icon name="warning" size={12} />
          {tV8("demo.tag", lang)}
        </span>
        <span className="min-w-0 break-words">{t("dashboard.demo.banner", lang)}</span>
      </p>
      {confirming ? (
        <div
          className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2"
          role="alertdialog"
          aria-label={t("demo.reset", lang)}
        >
          <p className="min-w-0 text-xs" style={{ color: AMBER }}>
            {t("demo.reset.confirm", lang)}
          </p>
          <div className="flex shrink-0 gap-2">
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => {
                setConfirming(false);
                resetDemo();
              }}
            >
              <Icon name="delete" size={16} />
              {t("demo.reset.yes", lang)}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              {t("demo.reset.cancel", lang)}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex shrink-0 items-center gap-2">
          <Button type="button" size="sm" onClick={openGuidedTour} aria-label={t("demo.tour.open", lang)}>
            <Icon name="sparkles" size={16} />
            <span className="hidden sm:inline">{t("demo.tour.open", lang)}</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setConfirming(true)}
            aria-label={t("demo.reset", lang)}
          >
            <Icon name="refresh" size={16} />
            <span className="hidden sm:inline">{t("demo.reset", lang)}</span>
          </Button>
        </div>
      )}
    </div>
  );
}
