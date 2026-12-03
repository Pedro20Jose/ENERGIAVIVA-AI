"use client";

/**
 * ENERGIAVIVA AI - Dialog (V8, task 1.2, Req 1.1, 3.1).
 *
 * Modal dialog on the native `<dialog>` element. `showModal()` places it in
 * the browser top layer, so it is the declared full-screen layer: no ancestor
 * `transform`, `filter` or `overflow` can trap or clip it, and it needs no
 * z-index. The browser moves focus into it, makes the page inert and closes
 * it with Escape (reported through `onClose`); focus returns to the opener.
 *
 * The open state is controlled by the parent (`open`); the effect only syncs
 * the DOM element and never sets React state.
 */

import { useEffect, useId, useRef, type ReactNode } from "react";
import { colors } from "@/lib/effects";

export interface DialogProps {
  open: boolean;
  /** Called when the user closes the dialog (Escape, close button or backdrop). */
  onClose: () => void;
  /** Visible heading and accessible name, already translated. */
  title: string;
  /** Accessible label of the close button, already translated. */
  closeLabel: string;
  /** Footer actions (e.g. Buttons). */
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}

export default function Dialog({ open, onClose, title, closeLabel, actions, className = "", children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        // Escape: keep the element in sync with the controlled `open` prop.
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        // A click on the backdrop targets the <dialog> element itself.
        if (event.target === event.currentTarget) onClose();
      }}
      className={`m-auto w-[calc(100vw-2rem)] max-w-lg rounded-xl p-0 backdrop:bg-black/70 ${className}`.trim()}
      style={{ background: colors.surface, color: colors.textPrimary, border: "1px solid rgba(16, 185, 129, 0.3)" }}
    >
      <div className="flex max-h-[85vh] min-w-0 flex-col">
        <div className="flex items-start justify-between gap-3 px-5 pt-5">
          <h2 id={titleId} className="min-w-0 text-lg font-semibold break-words">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="shrink-0 rounded-md px-2 py-1 text-lg leading-none hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-emerald-400"
            style={{ color: colors.textSecondary }}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
        <div className="min-w-0 overflow-y-auto px-5 py-4 text-sm" style={{ color: colors.textSecondary }}>
          {children}
        </div>
        {actions && <div className="flex flex-wrap justify-end gap-2 px-5 pb-5">{actions}</div>}
      </div>
    </dialog>
  );
}
