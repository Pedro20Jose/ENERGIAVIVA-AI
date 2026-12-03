/**
 * ENERGIAVIVA AI - EmptyState (V8, task 1.2, Req 2.5, 3.1).
 *
 * Message shown when a card has no data. With `height` it keeps exactly the
 * space the content would take, so the layout does not jump. It never shows
 * placeholder numbers.
 */

import type { ReactNode } from "react";
import { colors } from "@/lib/effects";

export interface EmptyStateProps {
  /** Main message, already translated. */
  title: string;
  /** Secondary line. */
  description?: string;
  /** Optional action (e.g. a Button). */
  action?: ReactNode;
  /** Fixed height in px; default: natural height. */
  height?: number;
  className?: string;
}

export default function EmptyState({ title, description, action, height, className = "" }: EmptyStateProps) {
  return (
    <div
      role="status"
      className={`flex w-full min-w-0 flex-col items-center justify-center gap-2 overflow-hidden rounded-lg px-4 py-6 text-center ${className}`.trim()}
      style={{
        height,
        border: "1px dashed rgba(255, 255, 255, 0.12)",
        background: "rgba(255, 255, 255, 0.015)",
      }}
    >
      <svg
        aria-hidden="true"
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        stroke={colors.textSecondary}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 3v18h18" />
        <path d="M7 15l3-3 3 2 4-5" strokeDasharray="2 2" />
      </svg>
      <p className="text-sm font-medium break-words" style={{ color: colors.textPrimary }}>
        {title}
      </p>
      {description && (
        <p className="max-w-prose text-sm break-words" style={{ color: colors.textSecondary }}>
          {description}
        </p>
      )}
      {action}
    </div>
  );
}
