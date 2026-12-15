import { useId, type ReactNode } from "react";
import { FOCUS_RING } from "@/components/market/styles";

/** Form pieces shared by the composer's steps. */

/** A field edge at 3:1 or more against the page in both themes (WCAG 1.4.11), with a visible focus ring. */
export const inputClass = [
  "min-h-11 w-full rounded-xl border border-foreground/50 bg-background px-3 py-2 text-base",
  "aria-[invalid=true]:border-2 aria-[invalid=true]:border-red-700 dark:aria-[invalid=true]:border-red-400",
  FOCUS_RING,
].join(" ");

export const errorClass = "text-sm font-medium text-red-700 dark:text-red-300";

/** What a Field hands its control: the id its label points at, and the hint and error that describe it. */
export interface FieldControl {
  readonly id: string;
  readonly "aria-describedby": string | undefined;
  readonly "aria-invalid": true | undefined;
}

export interface FieldProps {
  readonly label: string;
  readonly error?: string;
  readonly hint?: string;
  readonly children: (control: FieldControl) => ReactNode;
}

/** A labelled control. The hint and the error describe it rather than join its name, so the name stays put. */
export function Field({ label, error, hint, children }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between gap-3 text-sm">
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
        {hint ? (
          <span id={hintId} className="text-foreground/70">
            {hint}
          </span>
        ) : null}
      </div>
      {children({ id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {/* Always present, so a new error is announced as it appears. */}
      <p id={errorId} aria-live="polite" className={error ? errorClass : "sr-only"}>
        {error}
      </p>
    </div>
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
