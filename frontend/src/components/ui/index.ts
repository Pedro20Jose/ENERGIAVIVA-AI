/**
 * ENERGIAVIVA AI - Design-system primitives (V8, task 1.2, Req 3.1).
 *
 * Usage: `import { Section, Field, Table, EmptyState } from "@/components/ui";`
 * `Card`, `Button` and `Input` stay in `components/` with their props unchanged.
 */

export { default as Section } from "./Section";
export type { SectionProps } from "./Section";

export { default as Field } from "./Field";
export type { FieldProps } from "./Field";

export { default as Select } from "./Select";

export { default as Table } from "./Table";
export type { TableProps } from "./Table";

export { default as Dialog } from "./Dialog";
export type { DialogProps } from "./Dialog";

export { default as Alert } from "./Alert";
export type { AlertProps, AlertTone } from "./Alert";

export { default as EmptyState } from "./EmptyState";
export type { EmptyStateProps } from "./EmptyState";

export { default as LoadingState } from "./LoadingState";
export type { LoadingStateProps } from "./LoadingState";
