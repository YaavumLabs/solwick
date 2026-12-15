import type { ReactNode } from "react";
import { FOCUS_RING } from "@/components/market/styles";

/** Form pieces shared by the composer's steps. */

/** A field edge at 3:1 or more against the page in both themes (WCAG 1.4.11), with a visible focus ring. */
export const inputClass = [
  "min-h-11 w-full rounded-xl border border-foreground/50 bg-background px-3 py-2 text-base",
  "aria-[invalid=true]:border-2 aria-[invalid=true]:border-red-700 dark:aria-[invalid=true]:border-red-400",
  FOCUS_RING,
].join(" ");

export const errorClass = "text-sm font-medium text-red-700 dark:text-red-300";

export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="flex justify-between gap-3 text-sm font-medium">
        {label}
        {hint ? <span className="font-normal text-foreground/70">{hint}</span> : null}
      </span>
      {children}
      {error ? <span className={errorClass}>{error}</span> : null}
    </label>
  );
}

export function ReviewRow({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3">
      <dt className="text-xs font-medium text-foreground/70">{label}</dt>
      <dd className="break-words">
        {value}
        {note ? <span className="mt-1 block text-xs text-foreground/70">{note}</span> : null}
      </dd>
    </div>
  );
}
