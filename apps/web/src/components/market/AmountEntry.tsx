"use client";

import { useId, type Ref } from "react";
import type { AmountMode } from "./api";
import { formatAge, formatUsd } from "./format";
import { CheckIcon, RefreshIcon, StatusIcon, WarningIcon } from "./icons";
import { BUTTON, CARD, ERROR_TEXT, HINT, INPUT, LABEL, NOTICE } from "./styles";
import type { MarketPrice } from "./use-market-price";

export interface AmountEntryProps {
  /** The token being sent, such as DEMO-BONK. */
  readonly symbol: string;
  /** The asset whose market price is shown, such as BONK. */
  readonly referenceName: string;
  readonly price: MarketPrice;
  /** The mode in use. Pass `effectiveMode(...)`, so USD falls back to tokens while USD entry is off. */
  readonly mode: AmountMode;
  readonly value: string;
  readonly onModeChange: (mode: AmountMode) => void;
  readonly onValueChange: (value: string) => void;
  /** Why the typed value cannot be used, or null. */
  readonly error: string | null;
  /** The server's figure for the other unit, such as "≈ $18.70 at this price". */
  readonly equivalent: string | null;
  readonly inputRef?: Ref<HTMLInputElement>;
}

const LOADING_NOTE = "USD entry opens once a fresh price has loaded. Exact token amounts work now.";

/**
 * The budget field: exact tokens or US dollars, with the live price beside it. USD entry is offered only
 * while the price is fresh; exact token entry always works.
 */
export function AmountEntry(props: AmountEntryProps) {
  const { symbol, referenceName, price, mode, value, onModeChange, onValueChange, error, equivalent, inputRef } = props;
  const id = useId();
  const inputId = `${id}-amount`;
  const equivalentId = `${id}-equivalent`;
  const errorId = `${id}-error`;
  const usdNoteId = `${id}-usd-note`;
  const { description } = price;
  const usdNote = description.usdAllowed ? null : (description.message ?? LOADING_NOTE);
  const describedBy = [equivalent ? equivalentId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;

  return (
    <fieldset className={`${CARD} flex flex-col gap-4`}>
      <legend className="px-1 text-base font-semibold">Budget</legend>

      <fieldset className="flex flex-col gap-2">
        <legend className={LABEL}>Enter the budget in</legend>
        <div className="flex flex-wrap gap-2">
          <ModeOption
            name={`${id}-mode`}
            value="tokens"
            label={`Exact ${symbol}`}
            checked={mode === "tokens"}
            onSelect={onModeChange}
          />
          <ModeOption
            name={`${id}-mode`}
            value="usd"
            label="US dollars"
            checked={mode === "usd"}
            disabled={!description.usdAllowed}
            describedBy={usdNote ? usdNoteId : undefined}
            onSelect={onModeChange}
          />
        </div>
      </fieldset>

      {usdNote ? (
        <p id={usdNoteId} className={NOTICE}>
          <WarningIcon />
          <span>{usdNote}</span>
        </p>
      ) : null}

      <div className="flex flex-col gap-1">
        <label htmlFor={inputId} className={LABEL}>
          {mode === "tokens" ? `Amount in ${symbol}` : "Amount in US dollars"}
        </label>
        <div className="relative">
          {mode === "usd" ? (
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 flex items-center font-mono">
              $
            </span>
          ) : null}
          <input
            id={inputId}
            ref={inputRef}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(event) => onValueChange(event.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className={mode === "usd" ? `${INPUT} pl-7` : INPUT}
          />
        </div>
        {equivalent ? (
          <p id={equivalentId} className={HINT}>
            {equivalent}
          </p>
        ) : null}
        {/* Always present, so a new error is announced as it appears. */}
        <p id={errorId} aria-live="polite" className={error ? ERROR_TEXT : "sr-only"}>
          {error}
        </p>
      </div>

      <PriceTicker symbol={symbol} referenceName={referenceName} price={price} />
    </fieldset>
  );
}

function ModeOption(props: {
  readonly name: string;
  readonly value: AmountMode;
  readonly label: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly describedBy?: string;
  readonly onSelect: (mode: AmountMode) => void;
}) {
  const { name, value, label, checked, disabled = false, describedBy, onSelect } = props;
  return (
    <label
      className={[
        "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-foreground/50 px-4 text-sm",
        "has-[:checked]:border-foreground has-[:checked]:bg-foreground has-[:checked]:font-semibold has-[:checked]:text-background",
        "has-[:disabled]:cursor-not-allowed has-[:disabled]:border-dashed has-[:disabled]:opacity-60",
        "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-foreground",
      ].join(" ")}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        aria-describedby={describedBy}
        onChange={() => onSelect(value)}
        className="sr-only"
      />
      {checked ? <CheckIcon /> : null}
      {label}
      {disabled ? <span className="text-xs font-normal">(off)</span> : null}
    </label>
  );
}

export interface PriceTickerProps {
  /** The token being sent, named when USD entry is off. */
  readonly symbol: string;
  readonly referenceName: string;
  readonly price: MarketPrice;
}

/**
 * The price, its status and age, and a Refresh button. Price and status changes are announced politely; the
 * age is left out of the announcement, so the clock ticking does not repeat it. A finished Refresh is
 * announced on its own, even when the price did not change.
 */
export function PriceTicker({ symbol, referenceName, price }: PriceTickerProps) {
  const { state, description, refreshing, refreshedAtMs, refresh } = price;
  const priceText = state.kind === "loaded" ? formatUsd(state.price.priceUsd, { exact: true }) : "—";
  const age =
    state.kind !== "loaded"
      ? null
      : description.sourceAgeMs === null
        ? "CoinGecko sent no time"
        : `updated ${formatAge(description.sourceAgeMs)}`;
  const usdOff = state.kind === "loaded" && !description.usdAllowed ? ` USD entry is off, so the budget is in ${symbol}.` : "";
  const announcement =
    state.kind === "loaded"
      ? `${referenceName} price ${priceText}, ${description.label.toLowerCase()}.${usdOff}`
      : `${description.label}.`;
  const refreshNote = refreshedAtMs === null ? "" : `Price refreshed at ${new Date(refreshedAtMs).toLocaleTimeString()}.`;

  return (
    <div className="flex flex-col gap-2 border-t border-foreground/10 pt-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="text-sm">
          <span className="text-foreground/75">{referenceName} price </span>
          <strong className="font-mono text-base">{priceText}</strong>
        </p>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-foreground/25 px-2.5 py-0.5 text-xs font-semibold">
          <StatusIcon status={description.status} />
          {description.label}
        </span>
        {age ? <span className="text-xs text-foreground/75">{age}</span> : null}
        <button
          type="button"
          onClick={refreshing ? undefined : refresh}
          aria-disabled={refreshing || undefined}
          className={`${BUTTON} ml-auto`}
        >
          <RefreshIcon spinning={refreshing} />
          {refreshing ? "Refreshing…" : "Refresh price"}
        </button>
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <p role="status" aria-live="polite" className="sr-only">
        {refreshNote}
      </p>
    </div>
  );
}
