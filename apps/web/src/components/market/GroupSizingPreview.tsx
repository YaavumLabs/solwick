"use client";

import { useId } from "react";
import type { SizingView } from "../../lib/market/handlers";
import type { SizingSuggestions } from "../../lib/market/sizing";
import type { AmountMode } from "./api";
import { formatTokens, formatUnits, formatUsd } from "./format";
import { CheckIcon, WarningIcon } from "./icons";
import { BUTTON, CARD, HINT, NOTICE } from "./styles";
import { shownView, type SizingState } from "./hook-state";
import { useDebouncedValue } from "@/components/use-debounced-value";

/** How long the share must hold still before it is announced, so dragging or typing is not read out step by step. */
const ANNOUNCE_DELAY_MS = 1_000;

export interface BudgetSuggestion {
  readonly tokens: string;
  /** Null when the budget in USD would be over the $1,000,000 limit. */
  readonly usd: string | null;
}

export interface GroupSizingPreviewProps {
  readonly symbol: string;
  readonly sizing: SizingState;
  /** The unit the sender enters the budget in, so the budget suggestion is shown in the same one. */
  readonly budgetMode: AmountMode;
  /** Called with the most guests the budget covers at the minimum. */
  readonly onChangeGuestList: (guestCount: number) => void;
  /** Called with the smallest budget that gives every guest the minimum. */
  readonly onIncreaseBudget: (budget: BudgetSuggestion) => void;
  /** Called with the largest whole-cent minimum that every current share meets. */
  readonly onChangeMinimum: (minimumUsd: string) => void;
}

/**
 * Each guest's share for the budget, from the server's sizing preview. When the shares fall short of the
 * sender's minimum it says how many gifts the budget covers and offers three ways to fix it, each with the
 * server's suggested value. The guest list is never trimmed for the sender.
 */
export function GroupSizingPreview(props: GroupSizingPreviewProps) {
  const { symbol, sizing } = props;
  const headingId = useId();
  const view = shownView(sizing);
  const loading = sizing.kind === "loading";
  const spoken = useDebouncedValue(announcement(sizing, view, symbol), ANNOUNCE_DELAY_MS);

  return (
    <section aria-labelledby={headingId} className={`${CARD} flex flex-col gap-4`}>
      <h2 id={headingId} className="text-base font-semibold">
        Each guest&rsquo;s share
      </h2>
      <div aria-busy={loading || undefined} className="flex flex-col gap-4">
        {sizing.kind === "idle" ? (
          <p className={HINT}>Enter a budget and a guest count to see each share.</p>
        ) : null}
        {sizing.kind === "failed" ? (
          <p className={NOTICE}>
            <WarningIcon />
            <span>{sizing.message}</span>
          </p>
        ) : null}
        {loading ? <p className={HINT}>{view === null ? "Working out each share…" : "Updating…"}</p> : null}
        {view !== null ? <PreviewBody {...props} view={view} updating={loading} /> : null}
      </div>
      {/* Outside the busy region, so screen readers do not hold it back. */}
      <p role="status" aria-live="polite" className="sr-only">
        {spoken}
      </p>
    </section>
  );
}

interface PreviewBodyProps extends GroupSizingPreviewProps {
  readonly view: SizingView;
  /** True while a newer preview loads: the suggestions on screen may no longer fit the inputs. */
  readonly updating: boolean;
}

function PreviewBody(props: PreviewBodyProps) {
  const { symbol, view } = props;
  const { preview } = view;
  const usd = preview.usd;
  const hasRemainder = preview.remainderUnits !== "0";
  const shortfall =
    preview.actions.length > 0 && preview.message !== null && preview.suggestions !== null
      ? { message: preview.message, suggestions: preview.suggestions }
      : null;

  return (
    <div className="flex flex-col gap-4">
      <p className="flex flex-col">
        <span className="font-mono text-2xl font-semibold tracking-tight break-words">
          {formatTokens(preview.shareTokens, symbol)}
        </span>
        <span className="text-sm text-foreground/75">
          {usd ? `each, worth ${formatUsd(usd.perGuestUsd)} at this price` : "each, an exact token amount"}
        </span>
      </p>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-foreground/75">Guests</dt>
        <dd>{preview.guestCount}</dd>
        <dt className="text-foreground/75">Budget</dt>
        <dd className="break-words">
          {formatTokens(preview.totalTokens, symbol)}
          {usd ? ` (${formatUsd(usd.budgetUsd)})` : null}
        </dd>
        <dt className="text-foreground/75">Remainder</dt>
        <dd className="break-words">
          {hasRemainder ? formatUnits(preview.remainderUnits, preview.decimals, symbol) : "None"}
          {hasRemainder ? (
            <span className="block text-xs text-foreground/75">Too small to split evenly, so it stays with you.</span>
          ) : null}
        </dd>
      </dl>

      {preview.priceStatus !== "fresh" ? (
        <p className={NOTICE}>
          <WarningIcon />
          <span>USD values and recommendations are off until the price is fresh. The token split above is exact.</span>
        </p>
      ) : null}

      {usd?.meetsMinimum === true && usd.minimumUsd !== null ? (
        <p className="flex items-center gap-2 text-sm font-medium">
          <CheckIcon />
          Every share meets your {formatUsd(usd.minimumUsd)} minimum.
        </p>
      ) : null}

      {shortfall ? <Shortfall {...props} {...shortfall} /> : null}
    </div>
  );
}

interface ShortfallProps extends PreviewBodyProps {
  readonly message: string;
  readonly suggestions: SizingSuggestions;
}

function Shortfall({ symbol, budgetMode, message, suggestions, updating, ...handlers }: ShortfallProps) {
  const { guestCount, budget, minimumUsd } = suggestions;
  /** No suggestion is taken from a preview that is being replaced. */
  const offer = (take: () => void): (() => void) | null => (updating ? null : take);
  return (
    <div className={`${NOTICE} flex-col gap-3`}>
      <p className="flex items-center gap-2 font-semibold">
        <WarningIcon />
        Shares are below your minimum
      </p>
      <p>{message}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Action
          label="Change guest list"
          suggestion={
            guestCount === null
              ? "The budget does not cover one gift at this minimum."
              : `Suggested: ${guestCount} ${guestCount === 1 ? "guest" : "guests"}`
          }
          onClick={guestCount === null ? null : offer(() => handlers.onChangeGuestList(guestCount))}
        />
        <Action
          label="Increase budget"
          suggestion={budgetSuggestionText(budget, budgetMode, symbol)}
          onClick={
            budget === null ? null : offer(() => handlers.onIncreaseBudget({ tokens: budget.tokens, usd: budget.usd }))
          }
        />
        <Action
          label="Change my minimum"
          suggestion={minimumUsd === null ? "Each share is worth less than one cent." : `Suggested: ${formatUsd(minimumUsd)}`}
          onClick={minimumUsd === null ? null : offer(() => handlers.onChangeMinimum(minimumUsd))}
        />
      </div>
    </div>
  );
}

interface ActionProps {
  readonly label: string;
  readonly suggestion: string;
  /** Null while the action is unavailable. The button stays focusable, so its reason can still be read. */
  readonly onClick: (() => void) | null;
}

function Action({ label, suggestion, onClick }: ActionProps) {
  const suggestionId = useId();
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={onClick ?? undefined}
        aria-disabled={onClick === null || undefined}
        aria-describedby={suggestionId}
        className={`${BUTTON} bg-background`}
      >
        {label}
      </button>
      <span id={suggestionId} className="text-xs break-words">
        {suggestion}
      </span>
    </div>
  );
}

function budgetSuggestionText(budget: SizingSuggestions["budget"], mode: AmountMode, symbol: string): string {
  if (budget === null) return "The budget needed is more than one token account can hold.";
  if (mode === "usd" && budget.usd !== null) return `Suggested: ${formatUsd(budget.usd)}`;
  if (mode === "usd") return `Suggested: ${formatTokens(budget.tokens, symbol)}, over the USD limit`;
  return `Suggested: ${formatTokens(budget.tokens, symbol)}`;
}

/**
 * One message for screen readers. It holds still while the next preview loads, and leaves out the USD worth,
 * which the price announcement already covers, so a price change is not announced twice.
 */
function announcement(sizing: SizingState, view: SizingView | null, symbol: string): string {
  if (sizing.kind === "failed") return sizing.message;
  if (view === null) return "";
  const { preview } = view;
  const outcome = preview.message ?? (preview.usd?.meetsMinimum === true ? "Every share meets your minimum." : "");
  return `Each guest gets ${formatTokens(preview.shareTokens, symbol)}. ${outcome}`.trim();
}
