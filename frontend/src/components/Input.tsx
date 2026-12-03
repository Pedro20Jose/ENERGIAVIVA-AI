"use client";

import { InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes, useId } from "react";
import { colors } from "@/lib/effects";

/** Shared field look: deep fill, hairline border, emerald focus ring, dark native widgets. */
const FIELD_CLASS = `
  w-full px-4 py-2.5 rounded-lg
  bg-black/40 border transition-colors duration-200
  min-w-0 placeholder:text-gray-400
  focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 focus:border-emerald-500/60
  disabled:opacity-50 disabled:cursor-not-allowed
`;

const FIELD_STYLE = { color: colors.textPrimary, colorScheme: "dark" } as const;

function FieldLabel({ htmlFor, children }: { htmlFor: string; children: string }) {
  return (
    <label htmlFor={htmlFor} className="block text-sm font-medium" style={{ color: colors.textSecondary }}>
      {children}
    </label>
  );
}

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export function Input({ label, error, hint, className = "", ...props }: InputProps) {
  const autoId = useId();
  const id = props.id ?? autoId;
  const messageId = `${id}-message`;
  return (
    <div className="min-w-0 space-y-1">
      {label && <FieldLabel htmlFor={id}>{label}</FieldLabel>}
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? messageId : undefined}
        className={`
          ${FIELD_CLASS}
          ${error ? "border-red-500" : "border-white/10 hover:border-white/20"}
          ${className}
        `}
        style={FIELD_STYLE}
        {...props}
      />
      {error && (
        <p id={messageId} className="text-sm text-red-400">
          {error}
        </p>
      )}
      {hint && !error && (
        <p id={messageId} className="text-sm" style={{ color: "#9aa4af" }}>
          {hint}
        </p>
      )}
    </div>
  );
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  options: Array<{ value: string; label: string }>;
}

export function Select({ label, options, className = "", ...props }: SelectProps) {
  const autoId = useId();
  const id = props.id ?? autoId;
  return (
    <div className="min-w-0 space-y-1">
      {label && <FieldLabel htmlFor={id}>{label}</FieldLabel>}
      <select
        id={id}
        className={`
          ${FIELD_CLASS}
          border-white/10 hover:border-white/20
          ${className}
        `}
        style={FIELD_STYLE}
        {...props}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
}

export function TextArea({ label, className = "", ...props }: TextAreaProps) {
  const autoId = useId();
  const id = props.id ?? autoId;
  return (
    <div className="min-w-0 space-y-1">
      {label && <FieldLabel htmlFor={id}>{label}</FieldLabel>}
      <textarea
        id={id}
        className={`
          ${FIELD_CLASS}
          border-white/10 hover:border-white/20
          ${className}
        `}
        style={FIELD_STYLE}
        {...props}
      />
    </div>
  );
}
