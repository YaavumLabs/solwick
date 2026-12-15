"use client";

import { useEffect, useId, useRef, type Ref } from "react";
import { CheckIcon, WarningIcon } from "@/components/market/icons";
import { BUTTON, CARD, FOCUS_RING, HINT, NOTICE } from "@/components/market/styles";
import { MAX_RAIN_GUESTS } from "@/lib/drops/compose";
import { errorClass, inputClass } from "./composer-fields";
import { guestInError, type GiftKind } from "./composer-state";

export interface GuestListProps {
  readonly kind: GiftKind;
  readonly guests: readonly string[];
  readonly onKindChange: (kind: GiftKind) => void;
  readonly onGuestChange: (index: number, value: string) => void;
  readonly onAdd: () => void;
  readonly onRemove: (index: number) => void;
  /** The server's reason the list cannot be used, or null. */
  readonly error: string | null;
  /** Shown above the rows after "Change guest list", asking the sender to choose who to remove. */
  readonly notice: string | null;
  /** Focused after "Change guest list", so the sender lands on the rows to trim. */
  readonly listRef?: Ref<HTMLOListElement>;
}

/**
 * Who gets the gift: one person, or a Token Rain guest list of up to four GitHub accounts that share the
 * budget equally. Rows are only ever added or removed by the sender.
 */
export function GuestList(props: GuestListProps) {
  const { kind, guests, onKindChange, error, notice } = props;
  const id = useId();
  const errorId = `${id}-error`;
  const noticeId = `${id}-notice`;

  return (
    <fieldset className={`${CARD} flex flex-col gap-4`}>
      <legend className="px-1 text-base font-semibold">Who gets it</legend>
      <div className="flex flex-wrap gap-2">
        <KindOption name={`${id}-kind`} value="single" label="One person" checked={kind === "single"} onSelect={onKindChange} />
        <KindOption
          name={`${id}-kind`}
          value="rain"
          label={`Token Rain, up to ${MAX_RAIN_GUESTS} guests`}
          checked={kind === "rain"}
          onSelect={onKindChange}
        />
      </div>

      {/* Not a live region: it appears only with "Change guest list", which moves focus to the list it describes. */}
      {notice ? (
        <p id={noticeId} className={NOTICE}>
          <WarningIcon />
          <span>{notice}</span>
        </p>
      ) : null}

      {kind === "single" ? (
        <SingleGuest {...props} errorId={error ? errorId : undefined} />
      ) : (
        <RainGuests
          {...props}
          errorId={error ? errorId : undefined}
          errorRow={guestInError(error, guests)}
          noticeId={notice ? noticeId : undefined}
        />
      )}

      {/* Always present, so a new error is announced as it appears. */}
      <p id={errorId} aria-live="polite" className={error ? errorClass : "sr-only"}>
        {error}
      </p>
    </fieldset>
  );
}

function SingleGuest({ guests, onGuestChange, errorId }: GuestListProps & { readonly errorId?: string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        Recipient&rsquo;s GitHub
      </label>
      <input
        id={id}
        value={guests[0] ?? ""}
        onChange={(event) => onGuestChange(0, event.target.value)}
        placeholder="octocat"
        autoComplete="off"
        spellCheck={false}
        aria-describedby={[`${id}-hint`, errorId].filter(Boolean).join(" ")}
        aria-invalid={errorId ? true : undefined}
        className={inputClass}
        required
      />
      <p id={`${id}-hint`} className={HINT}>
        A username or profile link. Only that account can claim the gift.
      </p>
    </div>
  );
}

interface RainGuestsProps extends GuestListProps {
  /** Set while there is an error to point at. */
  readonly errorId?: string;
  /** The row the error names, or null when it is about the whole list. */
  readonly errorRow: number | null;
  /** Set while the "Change guest list" notice is shown. */
  readonly noticeId?: string;
}

function RainGuests({ guests, onGuestChange, onAdd, onRemove, listRef, errorId, errorRow, noticeId }: RainGuestsProps) {
  const id = useId();
  // An error about the list as a whole describes the list; an error naming one guest marks only that row.
  const listError = errorId !== undefined && errorRow === null;
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const addButton = useRef<HTMLButtonElement>(null);
  // After adding or removing a row, focus moves to where the sender is working, not back to the page top.
  const focusRow = useRef<number | null>(null);
  const full = guests.length >= MAX_RAIN_GUESTS;

  useEffect(() => {
    const row = focusRow.current;
    if (row === null) return;
    focusRow.current = null;
    (inputs.current[row] ?? addButton.current)?.focus();
  }, [guests.length]);

  return (
    <div className="flex flex-col gap-3">
      <p id={`${id}-hint`} className={HINT}>
        Each guest gets an equal share and claims it by signing in with that GitHub account. Nobody else sees who
        is on the list.
      </p>
      <ol
        ref={listRef}
        role="list"
        tabIndex={-1}
        aria-label="Guest list"
        aria-describedby={[`${id}-hint`, noticeId, listError ? errorId : undefined].filter(Boolean).join(" ")}
        data-error-target={listError ? "true" : undefined}
        className={`flex flex-col gap-3 rounded-xl ${FOCUS_RING}`}
      >
        {guests.map((guest, index) => {
          const inputId = `${id}-guest-${index}`;
          const login = guest.trim().replace(/^@/, "");
          const invalid = errorId !== undefined && errorRow === index;
          return (
            <li key={index} className="flex flex-col gap-1">
              <label htmlFor={inputId} className="text-sm font-medium">
                Guest {index + 1}&rsquo;s GitHub
              </label>
              <div className="flex gap-2">
                <input
                  id={inputId}
                  ref={(element) => {
                    inputs.current[index] = element;
                  }}
                  value={guest}
                  onChange={(event) => onGuestChange(index, event.target.value)}
                  placeholder={index === 0 ? "octocat" : undefined}
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby={invalid ? errorId : undefined}
                  aria-invalid={invalid || undefined}
                  className={`${inputClass} flex-1`}
                />
                <button
                  type="button"
                  onClick={() => {
                    onRemove(index);
                    // The last row is only emptied, so the list keeps its length: focus it now, not after a change.
                    if (guests.length > 1) focusRow.current = Math.max(0, index - 1);
                    else inputs.current[0]?.focus();
                  }}
                  aria-label={`Remove guest ${index + 1}${login ? ` (@${login})` : ""}`}
                  className={BUTTON}
                >
                  Remove
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-3">
        <button
          ref={addButton}
          type="button"
          onClick={
            full
              ? undefined
              : () => {
                  onAdd();
                  focusRow.current = guests.length;
                }
          }
          aria-disabled={full || undefined}
          aria-describedby={`${id}-count`}
          className={BUTTON}
        >
          Add a guest
        </button>
        <span id={`${id}-count`} role="status" className={HINT}>
          {guests.length} of {MAX_RAIN_GUESTS} guests{full ? ", the most Token Rain takes" : ""}
        </span>
      </div>
    </div>
  );
}

function KindOption(props: {
  readonly name: string;
  readonly value: GiftKind;
  readonly label: string;
  readonly checked: boolean;
  readonly onSelect: (kind: GiftKind) => void;
}) {
  const { name, value, label, checked, onSelect } = props;
  return (
    <label
      className={[
        "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-foreground/50 px-4 text-sm",
        "has-[:checked]:border-foreground has-[:checked]:bg-foreground has-[:checked]:font-semibold has-[:checked]:text-background",
        "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-foreground",
      ].join(" ")}
    >
      <input type="radio" name={name} value={value} checked={checked} onChange={() => onSelect(value)} className="sr-only" />
      {checked ? <CheckIcon /> : null}
      {label}
    </label>
  );
}
