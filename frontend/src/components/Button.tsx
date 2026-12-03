"use client";

import { ReactNode, ButtonHTMLAttributes, CSSProperties } from "react";
import { colors } from "@/lib/effects";
import { Icon, resolveIconName } from "@/components/icons";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  /** Icon name from `components/icons`, or a legacy emoji (mapped to its SVG when known). */
  icon?: string;
}

/** Own SVG spinner for the loading state (rotation slowed under reduced motion). */
function Spinner() {
  return (
    <svg className="ev-spinner" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export default function Button({
  children,
  variant = "primary",
  size = "md",
  loading = false,
  icon,
  disabled,
  className = "",
  ...props
}: ButtonProps) {
  // Filled variants keep white text at >= 4.5:1 (WCAG AA) on their darkest and lightest stops.
  const variants: Record<NonNullable<ButtonProps["variant"]>, CSSProperties> = {
    primary: {
      background: "linear-gradient(135deg, #047857, #065f46)",
      color: "#fff",
      border: "none",
      boxShadow: "inset 0 0 0 1px rgba(52, 211, 153, 0.35), 0 6px 18px -8px rgba(16, 185, 129, 0.6)",
    },
    secondary: {
      background: "rgba(16, 185, 129, 0.06)",
      color: colors.emeraldLight,
      border: "1px solid rgba(16, 185, 129, 0.55)",
    },
    // No inline background, so the `hover:bg-white/5` class can tint it.
    ghost: {
      color: colors.textSecondary,
      border: "none",
    },
    danger: {
      background: "linear-gradient(135deg, #dc2626, #b91c1c)",
      color: "#fff",
      border: "none",
      boxShadow: "inset 0 0 0 1px rgba(248, 113, 113, 0.3)",
    },
  };

  const sizes = {
    sm: "px-3 py-1.5 text-sm",
    md: "px-4 py-2 text-base",
    lg: "px-6 py-3 text-lg",
  };

  const iconName = resolveIconName(icon);
  const iconSize = size === "lg" ? 20 : size === "sm" ? 16 : 18;

  return (
    <button
      className={`
        ev-button rounded-lg font-medium
        inline-flex max-w-full items-center justify-center gap-2 text-center leading-tight
        disabled:opacity-50 disabled:cursor-not-allowed
        hover:bg-white/5
        ${sizes[size]}
        ${className}
      `}
      style={variants[variant]}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? (
        <Spinner />
      ) : (
        <>
          {icon && (iconName ? <Icon name={iconName} size={iconSize} /> : <span aria-hidden="true">{icon}</span>)}
          {children}
        </>
      )}
    </button>
  );
}
