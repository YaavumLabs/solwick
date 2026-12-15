import type { SizingView } from "../../lib/market/handlers";
import type { AmountMode, SizingInput } from "./api";
import { formatTokens, formatUsd } from "./format";
import { checkGuests, checkMinimum, checkTokenAmount, checkUsdAmount, type Checked } from "./inputs";
import type { PriceState } from "./price-status";
import { effectiveMode } from "./price-status";

/**
 * The group gift calculator's form logic, kept apart from React so it can be tested. It only checks text
 * and passes it on: every amount is worked out by the server.
 */

/** What the visitor has typed. Each unit keeps its own text, so switching back and forth loses nothing. */
export interface CalculatorFields {
  /** The unit the visitor chose. USD only applies while USD entry is allowed. */
  readonly mode: AmountMode;
  readonly tokens: string;
  readonly usd: string;
  readonly guests: string;
  readonly minimum: string;
}

export interface CalculatorContext {
  readonly asset: string;
  readonly symbol: string;
  readonly decimals: number;
  readonly usdAllowed: boolean;
  readonly simulate: boolean;
}

export interface CalculatorCheck {
  /** The unit in use, after falling back to tokens while USD entry is off. */
  readonly mode: AmountMode;
  /** A request to send, or null while any field is unusable. */
  readonly input: SizingInput | null;
  readonly amountError: string | null;
  readonly guestsError: string | null;
  readonly minimumError: string | null;
}

export interface TakenSuggestion {
  readonly fields: CalculatorFields;
  /** Said aloud and shown, so the change is never silent. */
  readonly notice: string;
}

export function checkCalculator(fields: CalculatorFields, context: CalculatorContext): CalculatorCheck {
  const mode = effectiveMode(fields.mode, context.usdAllowed);
  const amount =
    mode === "tokens" ? checkTokenAmount(fields.tokens, context.decimals, context.symbol) : checkUsdAmount(fields.usd);
  const guests = checkGuests(fields.guests);
  const minimum = checkMinimum(fields.minimum);

  const input: SizingInput | null =
    amount.ok && guests.ok && minimum.ok
      ? {
          asset: context.asset,
          mode,
          amount: amount.value,
          guests: guests.value,
          minimumUsd: minimum.value,
          simulate: context.simulate,
        }
      : null;

  return {
    mode,
    input,
    amountError: errorOf(amount),
    guestsError: errorOf(guests),
    minimumError: errorOf(minimum),
  };
}

/** The server's figure for the budget in the other unit, when the preview is for the same kind of budget. */
export function equivalentText(view: SizingView | null, mode: AmountMode, symbol: string): string | null {
  if (view === null || view.preview.budgetKind !== mode) return null;
  const { preview } = view;
  if (mode === "usd") return `Buys ${formatTokens(preview.totalTokens, symbol)} at this price`;
  return preview.usd === null ? null : `≈ ${formatUsd(preview.usd.budgetUsd)} at this price`;
}

/** Changes whenever the price behind a preview may have changed, so the preview is asked for again. */
export function priceKey(state: PriceState): string {
  if (state.kind === "loading") return "loading";
  if (state.kind === "failed") return `failed:${state.code}`;
  const { price } = state;
  return `${price.retrievedAt}|${price.freshness.fresh}|${price.simulated}`;
}

export function takeGuestCount(fields: CalculatorFields, guestCount: number): TakenSuggestion {
  return { fields: { ...fields, guests: String(guestCount) }, notice: `Guest count set to ${guestCount}.` };
}

export function takeMinimum(fields: CalculatorFields, minimumUsd: string): TakenSuggestion {
  return { fields: { ...fields, minimum: minimumUsd }, notice: `Minimum per guest set to ${formatUsd(minimumUsd)}.` };
}

/**
 * @param mode  The unit in use (after any fallback), so the suggestion lands in the field on screen.
 */
export function takeBudget(
  fields: CalculatorFields,
  mode: AmountMode,
  budget: { readonly tokens: string; readonly usd: string | null },
  symbol: string,
): TakenSuggestion {
  if (mode === "usd" && budget.usd !== null) {
    return { fields: { ...fields, usd: budget.usd }, notice: `Budget set to ${formatUsd(budget.usd)}.` };
  }
  const tokensNotice = `Budget set to ${formatTokens(budget.tokens, symbol)}.`;
  if (mode === "usd") {
    // USD is in use but the suggestion has no USD figure (over the limit): switch to tokens and say so.
    return {
      fields: { ...fields, mode: "tokens", tokens: budget.tokens },
      notice: `${tokensNotice} That is over the USD limit, so it is entered in tokens.`,
    };
  }
  // Tokens are in use. A USD choice that is only paused while the price is not fresh is kept.
  return { fields: { ...fields, tokens: budget.tokens }, notice: tokensNotice };
}

function errorOf<T>(checked: Checked<T>): string | null {
  return checked.ok ? null : checked.message;
}
