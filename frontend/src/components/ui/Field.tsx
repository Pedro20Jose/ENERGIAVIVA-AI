/**
 * ENERGIAVIVA AI - Field (V8, task 1.2, Req 3.1).
 *
 * Label, hint and error around any form control (native or custom), with the
 * same look as `Input`. Give the control `id={htmlFor}` and
 * `aria-describedby={`${htmlFor}-message`}` when a hint or error is shown.
 */

import type { ReactNode } from "react";
import { colors } from "@/lib/effects";

export interface FieldProps {
  /** Visible label, already translated. */
  label: string;
  /** id of the control the label points to. */
  htmlFor: string;
  /** Help text shown when there is no error. */
  hint?: string;
  /** Error message; replaces the hint. */
  error?: string;
  className?: string;
  children: ReactNode;
}

export default function Field({ label, htmlFor, hint, error, className = "", children }: FieldProps) {
  const messageId = `${htmlFor}-message`;
  return (
    <div className={`min-w-0 space-y-1 ${className}`.trim()}>
      <label htmlFor={htmlFor} className="block text-sm font-medium" style={{ color: colors.textSecondary }}>
        {label}
      </label>
      {children}
      {error ? (
        <p id={messageId} className="text-sm text-red-400">
          {error}
        </p>
      ) : hint ? (
        <p id={messageId} className="text-sm" style={{ color: "#9aa4af" }}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}
