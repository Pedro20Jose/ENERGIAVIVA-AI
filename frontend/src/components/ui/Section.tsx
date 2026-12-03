/**
 * ENERGIAVIVA AI - Section (V8, task 1.2, Req 3.1).
 *
 * Page section with an optional heading, description and actions. It is a
 * bounded block (`relative isolate min-w-0`), so decorations inside it cannot
 * invade the next section and its grid children can shrink.
 */

import { useId, type ReactNode } from "react";
import { colors } from "@/lib/effects";

export interface SectionProps {
  /** Visible heading, already translated. */
  title?: string;
  /** Secondary line under the heading. */
  description?: string;
  /** Buttons or links aligned with the heading. */
  actions?: ReactNode;
  /** Anchor id of the `<section>`. */
  id?: string;
  className?: string;
  children: ReactNode;
}

export default function Section({ title, description, actions, id, className = "", children }: SectionProps) {
  const headingId = useId();
  const hasHeader = Boolean(title || description || actions);
  return (
    <section
      id={id}
      aria-labelledby={title ? headingId : undefined}
      className={`relative isolate min-w-0 ${className}`.trim()}
    >
      {hasHeader && (
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            {title && (
              <h2 id={headingId} className="text-lg font-semibold tracking-tight break-words" style={{ color: colors.textPrimary }}>
                {title}
              </h2>
            )}
            {description && (
              <p className="mt-1 text-sm break-words" style={{ color: colors.textSecondary }}>
                {description}
              </p>
            )}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
