/**
 * ENERGIAVIVA AI - Map a legacy `icon` string to an own SVG icon (V7, task 10.3, Req 15.2).
 *
 * `Card`, `StatCard` and `Button` take `icon?: string`, and several pages still
 * pass emoji glyphs there. Rather than changing those public props, the shared
 * components resolve the string here: an `IconName` is used as is, a known
 * emoji maps to its SVG equivalent, and anything else returns null so the
 * caller can fall back to rendering the original text.
 */

import { ICON_NAMES, type IconName } from "./Icon";

const NAME_SET: ReadonlySet<string> = new Set(ICON_NAMES);

/** Emoji glyphs used across the pages, keyed without variation selectors. */
const EMOJI_TO_ICON: Readonly<Record<string, IconName>> = {
  "📊": "dashboard",
  "📈": "dashboard",
  "🏭": "installations",
  "⚙": "equipment",
  "⚡": "bolt",
  "🔍": "search",
  "🧪": "simulation",
  "🎯": "optimizer",
  "💡": "recommendations",
  "📑": "reports",
  "📄": "reports",
  "🗂": "reports",
  "📋": "reports",
  "🛠": "settings",
  "🔧": "settings",
  "➕": "add",
  "✏": "edit",
  "🗑": "delete",
  "💾": "save",
  "✕": "close",
  "✖": "close",
  "❌": "error",
  "✅": "check",
  "✔": "check",
  "⚠": "warning",
  "ℹ": "info",
  "🔄": "refresh",
  "📥": "download",
  "⬇": "download",
  "🖨": "print",
  "📤": "upload",
  "⬆": "upload",
  "🌍": "language",
  "🌐": "language",
  "🔌": "plug",
  "🌱": "leaf",
  "🌿": "leaf",
  "💰": "coin",
  "💲": "coin",
  "💱": "coin",
  "💵": "coin",
  "⏱": "clock",
  "🕐": "clock",
  "📅": "calendar",
  "✨": "sparkles",
  "🧮": "readings",
  "▶": "demo",
};

/** Resolve `value` to an icon name, or null when it has no SVG equivalent. */
export function resolveIconName(value: string | undefined | null): IconName | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (NAME_SET.has(trimmed)) return trimmed as IconName;
  // Drop emoji variation selectors (U+FE0E / U+FE0F) before the lookup.
  const glyph = trimmed.replace(/[\uFE0E\uFE0F]/g, "");
  return EMOJI_TO_ICON[glyph] ?? null;
}
