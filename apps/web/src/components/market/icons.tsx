import type { PriceStatus } from "./price-status";

/**
 * Small decorative icons. Each status has its own shape, so it reads without colour, and every icon sits
 * beside a text label: they are hidden from assistive technology.
 */

const SVG_PROPS = {
  width: 16,
  height: 16,
  viewBox: "0 0 16 16",
  "aria-hidden": true,
  focusable: false,
  className: "shrink-0",
} as const;

/** Fresh: a circle with a tick. Stale or expired: a triangle with "!". Unavailable or error: a square with "×". */
export function StatusIcon({ status }: { readonly status: PriceStatus }) {
  if (status === "fresh") {
    return (
      <svg {...SVG_PROPS}>
        <circle cx="8" cy="8" r="7" fill="currentColor" />
        <path d="M4.5 8.2l2.3 2.3 4.7-4.9" fill="none" stroke="var(--background)" strokeWidth="1.8" />
      </svg>
    );
  }
  if (status === "stale" || status === "expired") return <WarningIcon />;
  if (status === "loading") {
    return (
      <svg {...SVG_PROPS}>
        <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="3 2.5" />
      </svg>
    );
  }
  return (
    <svg {...SVG_PROPS}>
      <rect x="1.5" y="1.5" width="13" height="13" rx="2" fill="currentColor" />
      <path d="M5.2 5.2l5.6 5.6M10.8 5.2l-5.6 5.6" stroke="var(--background)" strokeWidth="1.8" />
    </svg>
  );
}

export function WarningIcon() {
  return (
    <svg {...SVG_PROPS}>
      <path d="M8 1.2L15.2 14.4H0.8Z" fill="currentColor" />
      <path d="M8 5.6v4.4" stroke="var(--background)" strokeWidth="1.8" />
      <circle cx="8" cy="12.2" r="1" fill="var(--background)" />
    </svg>
  );
}

export function CheckIcon() {
  return (
    <svg {...SVG_PROPS}>
      <path d="M3 8.4l3.2 3.2L13 4.6" fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

export function RefreshIcon({ spinning }: { readonly spinning: boolean }) {
  return (
    <svg {...SVG_PROPS} className={spinning ? "shrink-0 motion-safe:animate-spin" : "shrink-0"}>
      <path d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M12.6 1.4v3.4H9.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}
