/**
 * ENERGIAVIVA AI - Alert (V8, task 1.2, Req 3.1, 3.3).
 *
 * Inline message inside a card or form. Errors and warnings use
 * `role="alert"`; info and success use `role="status"`. Text colours keep at
 * least 4.5:1 on the dark surface.
 */

import type { ReactNode } from "react";
import { colors } from "@/lib/effects";
import { Icon, type IconName } from "@/components/icons";

export type AlertTone = "info" | "success" | "warning" | "error";

export interface AlertProps {
  tone?: AlertTone;
  /** Main message, already translated. */
  title: string;
  /** Extra detail or actions. */
  children?: ReactNode;
  className?: string;
}

const TONES: Record<AlertTone, { bg: string; border: string; text: string; icon: IconName }> = {
  info: { bg: "rgba(14, 165, 233, 0.08)", border: "#0ea5e9", text: "#7dd3fc", icon: "info" },
  success: { bg: "rgba(34, 197, 94, 0.08)", border: "#22c55e", text: "#86efac", icon: "check" },
  warning: { bg: "rgba(245, 158, 11, 0.08)", border: "#f59e0b", text: "#fcd34d", icon: "warning" },
  error: { bg: "rgba(239, 68, 68, 0.08)", border: "#ef4444", text: "#fca5a5", icon: "error" },
};

export default function Alert({ tone = "info", title, children, className = "" }: AlertProps) {
  const style = TONES[tone];
  return (
    <div
      role={tone === "error" || tone === "warning" ? "alert" : "status"}
      className={`flex min-w-0 items-start gap-3 rounded-lg p-4 ${className}`.trim()}
      style={{ background: style.bg, border: `1px solid ${style.border}26`, borderLeft: `3px solid ${style.border}` }}
    >
      <span className="mt-0.5 shrink-0" style={{ color: style.text }} aria-hidden="true">
        <Icon name={style.icon} size={20} />
      </span>
      <div className="min-w-0 break-words">
        <p className="font-medium" style={{ color: style.text }}>
          {title}
        </p>
        {children && (
          <div className="mt-1 text-sm" style={{ color: colors.textSecondary }}>
            {children}
          </div>
        )}
      </div>
    </div>
  );
}
