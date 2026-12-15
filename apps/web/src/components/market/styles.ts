/**
 * Tailwind class strings shared by the market components, in the same utility style as the rest of the app.
 * Focus rings are always visible for keyboard users; motion is limited to `motion-safe:` variants.
 */

export const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground";

export const CARD = "rounded-2xl border border-foreground/15 p-4";

export const BUTTON = [
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-foreground/25 px-4",
  "text-sm font-medium hover:bg-foreground/5 aria-disabled:cursor-not-allowed aria-disabled:opacity-60",
  "disabled:cursor-not-allowed disabled:opacity-60 motion-safe:transition-colors",
  FOCUS_RING,
].join(" ");

export const INPUT = [
  // A /50 border keeps the field's edge at 3:1 or more against the page in both themes (WCAG 1.4.11).
  "min-h-11 w-full rounded-xl border border-foreground/50 bg-background px-3 font-mono text-base",
  "aria-[invalid=true]:border-2 aria-[invalid=true]:border-red-700 dark:aria-[invalid=true]:border-red-400",
  FOCUS_RING,
].join(" ");

export const LABEL = "text-sm font-medium";
export const HINT = "text-sm text-foreground/75";
export const ERROR_TEXT = "text-sm font-medium text-red-700 dark:text-red-400";
/** A note that needs attention. The border pattern and the icon beside it carry the meaning, not the colour. */
export const NOTICE = "flex gap-2 rounded-xl border-2 border-amber-600/70 bg-amber-500/10 p-3 text-sm";
