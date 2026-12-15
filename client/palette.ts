/**
 * ADHD Precision Craft — "Graphite & Chalk" full color palette.
 * Pure studio monochrome with muted sage, warm sand (75%+), and muted terracotta (90%+ / alert).
 */
export const ADHD_PALETTE = {
  canvas: "#0C0C0E",
  surface: "#131317",
  surfaceHover: "#19191F",
  track: "#1F1F26",
  border: "#24242C",
  rail: "#3F3F46",
  fg: "#F4F4F5",
  secondary: "#A1A1AA",
  muted: "#71717A",
  accent: "#E4E4E7",
  accentFg: "#09090B",
  accentSoft: "rgba(228, 228, 231, 0.09)",
  success: "#7BB68D",
  warn: "#D4B886",
  warnSoft: "rgba(212, 184, 134, 0.32)",
  peak: "#D9826C",
  peakSoft: "rgba(217, 130, 108, 0.36)",
  accentEnvelope: "rgba(228, 228, 231, 0.20)",
  heat: [
    "#18181D", // 0-5%
    "#2B2B33", // 6-17%
    "#4A4A55", // 18-34%
    "#7B7B88", // 35-54%
    "#C8C8D0", // 55-74%
    "#D4B886", // 75-89% (warm sand)
    "#D9826C", // 90-100% (muted terracotta)
  ] as const,
} as const;
