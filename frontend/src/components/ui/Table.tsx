/**
 * ENERGIAVIVA AI - Table (V8, task 1.2, Req 3.1, 3.4).
 *
 * Wrapper for data tables: when the table is wider than its card it scrolls
 * horizontally inside its own container, never the page. The scroll area is
 * focusable and labelled so keyboard users can scroll it too.
 */

import type { ReactNode } from "react";
import { colors } from "@/lib/effects";

export interface TableProps {
  /** Accessible name of the table and of its scroll area. */
  label: string;
  /** Visible caption, optional. */
  caption?: string;
  /** Minimum table width in px before it starts to scroll. Default 640. */
  minWidth?: number;
  className?: string;
  /** `<thead>` / `<tbody>` content. */
  children: ReactNode;
}

export default function Table({ label, caption, minWidth = 640, className = "", children }: TableProps) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className={`w-full min-w-0 max-w-full overflow-x-auto rounded-lg focus-visible:outline-2 focus-visible:outline-emerald-400 ${className}`.trim()}
      style={{ border: "1px solid rgba(255, 255, 255, 0.07)" }}
    >
      <table className="w-full border-collapse text-left text-sm" style={{ minWidth, color: colors.textPrimary }}>
        {caption && (
          <caption className="px-4 py-2 text-left text-xs" style={{ color: colors.textSecondary }}>
            {caption}
          </caption>
        )}
        {children}
      </table>
    </div>
  );
}
