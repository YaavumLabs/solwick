"use client";

import { useId, type Ref } from "react";
import { CARD, ERROR_TEXT, HINT, INPUT, LABEL } from "./styles";

export interface GroupSizingFieldsProps {
  readonly guests: string;
  readonly onGuestsChange: (value: string) => void;
  readonly guestsError: string | null;
  readonly minimum: string;
  readonly onMinimumChange: (value: string) => void;
  readonly minimumError: string | null;
  /** False while the price is not fresh: the minimum is kept but cannot be checked. */
  readonly minimumChecked: boolean;
  readonly guestsRef?: Ref<HTMLInputElement>;
  readonly minimumRef?: Ref<HTMLInputElement>;
}

/** Guest count and an optional USD minimum per guest, for the group sizing preview. */
export function GroupSizingFields(props: GroupSizingFieldsProps) {
  const id = useId();
  return (
    <fieldset className={`${CARD} grid gap-4 sm:grid-cols-2`}>
      <legend className="px-1 text-base font-semibold">Guests</legend>
      <Field
        id={`${id}-guests`}
        label="Number of guests"
        hint="A whole number from 1 to 100."
        value={props.guests}
        onChange={props.onGuestsChange}
        error={props.guestsError}
        inputMode="numeric"
        inputRef={props.guestsRef}
      />
      <Field
        id={`${id}-minimum`}
        label="Minimum per guest in USD (optional)"
        hint={
          props.minimumChecked
            ? "Leave empty for no minimum."
            : "Kept, but only checked while the price is fresh."
        }
        value={props.minimum}
        onChange={props.onMinimumChange}
        error={props.minimumError}
        inputMode="decimal"
        prefix="$"
        inputRef={props.minimumRef}
      />
    </fieldset>
  );
}

interface FieldProps {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly error: string | null;
  readonly inputMode: "numeric" | "decimal";
  readonly prefix?: string;
  readonly inputRef?: Ref<HTMLInputElement>;
}

function Field({ id, label, hint, value, onChange, error, inputMode, prefix, inputRef }: FieldProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <div className="relative">
        {prefix ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-3 flex items-center font-mono"
          >
            {prefix}
          </span>
        ) : null}
        <input
          id={id}
          ref={inputRef}
          type="text"
          inputMode={inputMode}
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${hintId} ${errorId}` : hintId}
          className={prefix ? `${INPUT} pl-7` : INPUT}
        />
      </div>
      <p id={hintId} className={HINT}>
        {hint}
      </p>
      {/* Always present, so a new error is announced as it appears. */}
      <p id={errorId} aria-live="polite" className={error ? ERROR_TEXT : "sr-only"}>
        {error}
      </p>
    </div>
  );
}
