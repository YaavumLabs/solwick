import { MAX_RAIN_GUESTS } from "../lib/drops/compose";
import type { AmountMode } from "./market/api";
import type { CalculatorFields } from "./market/calculator";

/**
 * The gift composer's form state, kept apart from React so it can be tested. Every edit returns a new draft.
 * Nothing here works out an amount: the server turns the budget into exact units and the split.
 */

export type GiftKind = "single" | "rain";

export interface TokenOption {
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number;
  readonly isTestToken: boolean;
  /** The mainnet asset whose CoinGecko price values this token, such as BONK. Null when it is not priced. */
  readonly referenceName: string | null;
}

export interface Draft {
  readonly caption: string;
  readonly templateId: string;
  readonly altText: string;
  readonly kind: GiftKind;
  /** GitHub logins as typed, one row each. A one-person gift uses the first row only. */
  readonly guests: readonly string[];
  readonly token: string;
  /** The unit the sender chose. USD only applies while a fresh price allows it. */
  readonly amountMode: AmountMode;
  /** The budget in tokens, as typed. */
  readonly amount: string;
  /** The budget in US dollars, as typed. Kept apart from `amount`, so switching back and forth loses nothing. */
  readonly amountUsd: string;
  /** The optional USD minimum per guest, for the sizing preview only. It is never sent with the gift. */
  readonly minimum: string;
}

/** A JSON body for the drops API. */
export type DraftRequest = Readonly<Record<string, unknown>>;

export function emptyDraft(templateId: string, token: string): Draft {
  return {
    caption: "",
    templateId,
    altText: "",
    kind: "single",
    guests: [""],
    token,
    amountMode: "tokens",
    amount: "",
    amountUsd: "",
    minimum: "",
  };
}

const TEXT_FIELDS = ["caption", "templateId", "altText", "token", "amount", "amountUsd", "minimum"] as const;

/**
 * A draft this browser saved earlier, checked field by field: anything missing or of the wrong type keeps
 * its default. A draft saved before guest lists existed keeps its single recipient.
 */
export function restoreDraft(saved: unknown, fallback: Draft): Draft {
  if (saved === null || typeof saved !== "object" || Array.isArray(saved)) return fallback;
  const fields = saved as Record<string, unknown>;
  const text = Object.fromEntries(
    TEXT_FIELDS.map((name) => [name, typeof fields[name] === "string" ? fields[name] : fallback[name]]),
  ) as Pick<Draft, (typeof TEXT_FIELDS)[number]>;

  const listed = Array.isArray(fields.guests) ? fields.guests.filter((entry): entry is string => typeof entry === "string") : [];
  const legacy = typeof fields.recipient === "string" ? [fields.recipient] : [];
  const guests = (listed.length > 0 ? listed : legacy).slice(0, MAX_RAIN_GUESTS);

  return {
    ...text,
    kind: fields.kind === "rain" ? "rain" : "single",
    guests: guests.length > 0 ? guests : fallback.guests,
    amountMode: fields.amountMode === "usd" ? "usd" : "tokens",
  };
}

export function setGuest(draft: Draft, index: number, value: string): Draft {
  if (index < 0 || index >= draft.guests.length) return draft;
  return { ...draft, guests: draft.guests.map((guest, at) => (at === index ? value : guest)) };
}

export function addGuest(draft: Draft): Draft {
  if (draft.guests.length >= MAX_RAIN_GUESTS) return draft;
  return { ...draft, guests: [...draft.guests, ""] };
}

/** Removes one row. The last row is emptied instead, so there is always somewhere to type. */
export function removeGuest(draft: Draft, index: number): Draft {
  if (draft.guests.length <= 1) return { ...draft, guests: [""] };
  return { ...draft, guests: draft.guests.filter((_, at) => at !== index) };
}

/** Token Rain opens a second row to show it takes more than one guest. Switching back keeps the list. */
export function setGiftKind(draft: Draft, kind: GiftKind): Draft {
  const guests = kind === "rain" && draft.guests.length < 2 ? [...draft.guests, ""] : draft.guests;
  return { ...draft, kind, guests };
}

/** The guests that will be sent: the first row for one person, every filled row for Token Rain. */
function guestsToSend(draft: Draft): string[] {
  if (draft.kind === "single") return [draft.guests[0] ?? ""];
  return draft.guests.map((guest) => guest.trim()).filter((guest) => guest.length > 0);
}

/** How many guests share the budget. Never zero, so the share preview can run before the list is filled. */
export function guestCount(draft: Draft): number {
  return Math.max(1, guestsToSend(draft).length);
}

/**
 * The body for `/api/drops/preview`.
 *
 * @param mode  The unit in use, after falling back to tokens while USD entry is off.
 * @param simulate  The demo's simulated stale price. The server ignores it unless demo controls are on.
 */
export function previewRequest(draft: Draft, mode: AmountMode, simulate: boolean): DraftRequest {
  const guests = guestsToSend(draft);
  return {
    caption: draft.caption,
    templateId: draft.templateId,
    altText: draft.altText,
    token: draft.token,
    ...(draft.kind === "single" ? { recipient: guests[0] } : { recipients: guests }),
    amountMode: mode,
    ...(mode === "tokens" ? { amount: draft.amount } : { amountUsd: draft.amountUsd }),
    ...(simulate ? { simulate: "stale" } : {}),
  };
}

/**
 * The body for `/api/drops`: the request that was reviewed, with the exact token amount the review showed.
 * For a USD budget the server checks that a fresh price still gives that amount, so the wallet only ever
 * signs what was on screen.
 */
export function fundRequest(reviewed: DraftRequest, amountDisplay: string, wallet: string, idempotencyKey: string): DraftRequest {
  return { ...reviewed, amount: amountDisplay, wallet, idempotencyKey };
}

/** The draft as the market calculator's fields, so its checks and suggestions apply unchanged. */
export function toCalculatorFields(draft: Draft): CalculatorFields {
  return {
    mode: draft.amountMode,
    tokens: draft.amount,
    usd: draft.amountUsd,
    guests: String(guestCount(draft)),
    minimum: draft.minimum,
  };
}

/** Takes the budget and minimum from the calculator. The guest list is only ever changed by the sender. */
export function withCalculatorFields(draft: Draft, fields: CalculatorFields): Draft {
  return { ...draft, amountMode: fields.mode, amount: fields.tokens, amountUsd: fields.usd, minimum: fields.minimum };
}

const guestsText = (count: number): string => `${count} ${count === 1 ? "guest" : "guests"}`;

/**
 * The guest row a server error names ("@login: reason"), so only that input is marked invalid; null when the
 * error is about the list as a whole.
 */
export function guestInError(error: string | null, guests: readonly string[]): number | null {
  const named = error?.match(/^@([^:\s]+):/)?.[1]?.toLowerCase();
  if (!named) return null;
  const index = guests.findIndex((guest) => guest.trim().replace(/^@/, "").toLowerCase() === named);
  return index === -1 ? null : index;
}

/** "Change guest list" asks the sender to choose who to remove; the app never trims the list itself. */
export function guestListNotice(current: number, suggested: number): string {
  if (suggested >= current) return "Your guest list already fits your budget.";
  return `Your budget covers ${guestsText(suggested)} at your minimum. Remove ${guestsText(current - suggested)} from the list to get down to ${suggested}.`;
}

export interface ReviewedAmount {
  readonly units: string;
  readonly amountDisplay: string;
}

/** What a refreshed review means for the amount the wallet will sign. */
export function refreshNotice(before: ReviewedAmount, after: ReviewedAmount, symbol: string): string {
  if (before.units === after.units) return `Price refreshed. The amount is unchanged: ${after.amountDisplay} ${symbol}.`;
  return `The price moved. Your budget now buys ${after.amountDisplay} ${symbol}, not ${before.amountDisplay}. Check the new amount before funding.`;
}
