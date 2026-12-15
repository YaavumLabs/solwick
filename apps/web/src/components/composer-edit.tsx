"use client";

import { useId, useRef, useState, type RefObject } from "react";
import { AmountEntry } from "@/components/market/AmountEntry";
import type { AmountMode } from "@/components/market/api";
import { checkCalculator, equivalentText, priceKey, takeBudget, takeMinimum, type TakenSuggestion } from "@/components/market/calculator";
import { CoinGeckoAttribution } from "@/components/market/CoinGeckoAttribution";
import { GroupSizingPreview, type BudgetSuggestion } from "@/components/market/GroupSizingPreview";
import { SimulatedBanner, SimulatedStaleControl } from "@/components/market/SimulatedStale";
import { CARD, ERROR_TEXT, HINT, INPUT, LABEL } from "@/components/market/styles";
import { useMarketPrice } from "@/components/market/use-market-price";
import { shownView, useSizingPreview } from "@/components/market/use-sizing-preview";
import { WhyThisAmount } from "@/components/market/WhyThisAmount";
import { MemeCard } from "@/components/meme-card";
import { CAPTION_MAX_LENGTH } from "@/lib/drops/compose";
import { MEME_TEMPLATES } from "@/lib/drops/templates";
import { errorClass, Field, inputClass } from "./composer-fields";
import {
  addGuest,
  guestCount,
  guestListNotice,
  removeGuest,
  setGiftKind,
  setGuest,
  toCalculatorFields,
  withCalculatorFields,
  type Draft,
  type TokenOption,
} from "./composer-state";
import { GuestList } from "./guest-list";

/** Which server error fields an edit makes out of date. */
export type DraftArea = "caption" | "templateId" | "altText" | "guests" | "amount";

export interface EditStepProps {
  readonly tokens: readonly TokenOption[];
  readonly draft: Draft;
  readonly onDraftChange: (next: Draft, area: DraftArea) => void;
  /** Field errors from the server's last answer. */
  readonly errors: Readonly<Record<string, string>>;
  readonly isBusy: boolean;
  readonly message: string | null;
  /** True only when the server set MARKET_DEMO_CONTROLS=1. */
  readonly demoControls: boolean;
  readonly simulateChecked: boolean;
  readonly onSimulateChange: (checked: boolean) => void;
  /** Asks for the review, with the budget unit in use (tokens while USD entry is off). */
  readonly onReview: (mode: AmountMode) => void;
}

/**
 * The composer form: the card, who gets it, and the budget with the live price beside it. The share preview
 * re-reads as the budget, the guest list or the price changes, so a live price visibly moves the advice.
 */
export function EditStep(props: EditStepProps) {
  const { tokens, draft, onDraftChange, errors, isBusy, message, demoControls, simulateChecked, onSimulateChange, onReview } = props;
  const token = tokens.find((candidate) => candidate.symbol === draft.token) ?? tokens[0];
  const symbol = token?.symbol ?? draft.token;
  const referenceName = token?.referenceName ?? symbol;
  const simulate = demoControls && simulateChecked;

  const price = useMarketPrice(symbol, { simulate });
  const usdAllowed = price.description.usdAllowed;
  const fields = toCalculatorFields(draft);
  const check = checkCalculator(fields, { asset: symbol, symbol, decimals: token?.decimals ?? 0, usdAllowed, simulate });
  const sizing = useSizingPreview(check.input, priceKey(price.state));
  const view = shownView(sizing);
  const shownPrice = view?.price ?? (price.state.kind === "loaded" ? price.state.price : null);

  const [notice, setNotice] = useState<string | null>(null);
  const [guestNotice, setGuestNotice] = useState<string | null>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const minimumRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLOListElement>(null);

  const edit = (next: Draft, area: DraftArea) => {
    onDraftChange(next, area);
    setNotice(null);
    if (area === "guests") setGuestNotice(null);
  };

  /** Fills the field, says what changed, and moves focus there, since the button may disappear. */
  const take = (taken: TakenSuggestion, target: RefObject<HTMLInputElement | null>) => {
    onDraftChange(withCalculatorFields(draft, taken.fields), "amount");
    setNotice(taken.notice);
    target.current?.focus();
  };

  const amountText = check.mode === "tokens" ? draft.amount : draft.amountUsd;
  // A field's own check only shows once something is typed; the server's answer always shows.
  const amountError = errors.amount ?? errors.token ?? (amountText.trim() === "" ? null : check.amountError);
  const minimumError = draft.minimum.trim() === "" ? null : check.minimumError;

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        onReview(check.mode);
      }}
    >
      {demoControls ? <SimulatedStaleControl checked={simulateChecked} onChange={onSimulateChange} /> : null}
      {price.state.kind === "loaded" && price.state.price.simulated ? <SimulatedBanner /> : null}

      <MemeCard templateId={draft.templateId} caption={draft.caption} altText={draft.altText} />
      <Field label="Caption" error={errors.caption} hint={`${[...draft.caption].length}/${CAPTION_MAX_LENGTH}`}>
        <textarea
          value={draft.caption}
          onChange={(event) => edit({ ...draft, caption: event.target.value }, "caption")}
          maxLength={CAPTION_MAX_LENGTH * 2}
          rows={2}
          aria-invalid={errors.caption ? true : undefined}
          className={inputClass}
          required
        />
      </Field>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium">Card</legend>
        <div className="grid grid-cols-4 gap-2">
          {MEME_TEMPLATES.map((template) => (
            <label
              key={template.id}
              className={`cursor-pointer rounded-2xl border-2 p-1 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-foreground ${draft.templateId === template.id ? "border-foreground" : "border-transparent"}`}
            >
              <input
                type="radio"
                name="template"
                value={template.id}
                checked={draft.templateId === template.id}
                onChange={() => edit({ ...draft, templateId: template.id }, "templateId")}
                className="sr-only"
              />
              <MemeCard templateId={template.id} caption={template.name} size="small" />
            </label>
          ))}
        </div>
        {errors.templateId ? <p className={errorClass}>{errors.templateId}</p> : null}
      </fieldset>
      <Field label="Image description (optional)" error={errors.altText} hint="Read aloud by screen readers">
        <input value={draft.altText} onChange={(event) => edit({ ...draft, altText: event.target.value }, "altText")} className={inputClass} />
      </Field>

      <GuestList
        kind={draft.kind}
        guests={draft.guests}
        onKindChange={(kind) => edit(setGiftKind(draft, kind), "guests")}
        onGuestChange={(index, value) => edit(setGuest(draft, index, value), "guests")}
        onAdd={() => edit(addGuest(draft), "guests")}
        onRemove={(index) => edit(removeGuest(draft, index), "guests")}
        error={errors.recipients ?? errors.recipient ?? null}
        notice={guestNotice}
        listRef={listRef}
      />

      {tokens.length > 1 ? (
        <Field label="Token" error={errors.token}>
          <select value={draft.token} onChange={(event) => edit({ ...draft, token: event.target.value }, "amount")} className={inputClass}>
            {tokens.map((option) => (
              <option key={option.symbol} value={option.symbol}>
                {option.symbol}
              </option>
            ))}
          </select>
        </Field>
      ) : null}

      <AmountEntry
        symbol={symbol}
        referenceName={referenceName}
        price={price}
        mode={check.mode}
        value={amountText}
        onModeChange={(mode) => edit({ ...draft, amountMode: mode }, "amount")}
        onValueChange={(value) => edit(check.mode === "tokens" ? { ...draft, amount: value } : { ...draft, amountUsd: value }, "amount")}
        error={amountError}
        equivalent={equivalentText(view, check.mode, symbol)}
        inputRef={amountRef}
      />

      <MinimumField
        value={draft.minimum}
        onChange={(value) => edit({ ...draft, minimum: value }, "amount")}
        error={minimumError}
        checked={usdAllowed}
        inputRef={minimumRef}
      />

      <p role="status" aria-live="polite" className={notice ? "text-sm font-medium" : "sr-only"}>
        {notice}
      </p>

      <GroupSizingPreview
        symbol={symbol}
        sizing={sizing}
        budgetMode={check.mode}
        onChangeGuestList={(suggested) => {
          setGuestNotice(guestListNotice(guestCount(draft), suggested));
          listRef.current?.focus();
        }}
        onIncreaseBudget={(budget: BudgetSuggestion) => take(takeBudget(fields, check.mode, budget, symbol), amountRef)}
        onChangeMinimum={(minimumUsd) => take(takeMinimum(fields, minimumUsd), minimumRef)}
      />

      <WhyThisAmount symbol={symbol} referenceName={referenceName} price={shownPrice} preview={view?.preview ?? null} />
      <CoinGeckoAttribution />

      <button type="submit" disabled={isBusy} className="min-h-11 rounded-xl bg-foreground px-5 py-3 font-semibold text-background disabled:opacity-40">
        {isBusy ? "Checking…" : "Review"}
      </button>
      {message ? (
        <p role="alert" className={errorClass}>
          {message}
        </p>
      ) : null}
    </form>
  );
}

interface MinimumFieldProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly error: string | null;
  /** False while the price is not fresh: the minimum is kept but cannot be checked. */
  readonly checked: boolean;
  readonly inputRef: RefObject<HTMLInputElement | null>;
}

/** An optional USD minimum per guest. It only shapes the share preview and its advice; it is never sent. */
function MinimumField({ value, onChange, error, checked, inputRef }: MinimumFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className={`${CARD} flex flex-col gap-1`}>
      <label htmlFor={id} className={LABEL}>
        Minimum per guest in USD (optional)
      </label>
      <div className="relative">
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 flex items-center font-mono">
          $
        </span>
        <input
          id={id}
          ref={inputRef}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${hintId} ${errorId}` : hintId}
          className={`${INPUT} pl-7`}
        />
      </div>
      <p id={hintId} className={HINT}>
        {checked
          ? "Each guest's share is checked against it. Leave empty for no minimum."
          : "Kept, but only checked while the price is fresh."}
      </p>
      {/* Always present, so a new error is announced as it appears. */}
      <p id={errorId} aria-live="polite" className={error ? ERROR_TEXT : "sr-only"}>
        {error}
      </p>
    </div>
  );
}
