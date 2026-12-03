/**
 * ENERGIAVIVA AI - Visual Effects (CSS-only, React Bits inspired)
 * Premium, futuristic, scientific aesthetic
 * Dark background, emerald green, petrol blue, luminous details
 */

/** Aurora background effect - CSS gradient animation */
export const auroraStyle = {
  background: `
    linear-gradient(
      135deg,
      rgba(16, 185, 129, 0.15) 0%,
      rgba(6, 78, 59, 0.1) 25%,
      rgba(30, 64, 175, 0.1) 50%,
      rgba(6, 78, 59, 0.15) 75%,
      rgba(16, 185, 129, 0.15) 100%
    )
  `,
  animation: "aurora 15s ease-in-out infinite",
};

/** Electric border glow effect */
export const electricBorderStyle = {
  position: "relative" as const,
  border: "1px solid transparent",
  background: `
    linear-gradient(#0a0a0a, #0a0a0a) padding-box,
    linear-gradient(135deg, #10b981, #0ea5e9, #10b981) border-box
  `,
};

/** Spotlight card effect on hover */
export const spotlightCardStyle = {
  position: "relative" as const,
  background: "rgba(10, 10, 10, 0.8)",
  border: "1px solid rgba(16, 185, 129, 0.2)",
  transition: "all 0.3s ease",
  ":hover": {
    borderColor: "rgba(16, 185, 129, 0.5)",
    boxShadow: "0 0 30px rgba(16, 185, 129, 0.1)",
  },
};

/** Glow text effect */
export const glowTextStyle = {
  color: "#10b981",
  textShadow: "0 0 20px rgba(16, 185, 129, 0.5)",
};

/** Glass morphism effect */
export const glassStyle = {
  background: "rgba(10, 10, 10, 0.7)",
  backdropFilter: "blur(10px)",
  border: "1px solid rgba(255, 255, 255, 0.05)",
};

/** Luminous accent colors */
export const colors = {
  emerald: "#10b981",
  emeraldLight: "#34d399",
  emeraldDark: "#059669",
  petrol: "#0c4a6e",
  petrolLight: "#0ea5e9",
  background: "#0a0a0a",
  surface: "#141414",
  surfaceLight: "#1a1a1a",
  textPrimary: "#f5f5f5",
  textSecondary: "#a3a3a3",
  textMuted: "#737373",
  warning: "#f59e0b",
  error: "#ef4444",
  success: "#22c55e",
};

/** CSS class names for effects */
export const effectClasses = {
  aurora: "aurora-bg",
  spotlight: "spotlight-card",
  glow: "glow-text",
  glass: "glass-panel",
  pulse: "pulse-glow",
  slideIn: "slide-in",
  fadeIn: "fade-in",
};
