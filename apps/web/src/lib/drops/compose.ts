import { parseGithubHandle } from "../auth/github";
import { MAX_USD } from "../market/amounts";
import { compareDecimal, parseDecimal, type Decimal } from "../market/decimal";
import { parseTokenAmount } from "./amount";
import { defaultAltText, findTemplate } from "./templates";

/**
 * Server-side validation of what the composer sends. The browser checks the same rules for quick
 * feedback, but only this result is trusted.
 */

export const CAPTION_MAX_LENGTH = 120;
export const ALT_TEXT_MAX_LENGTH = 200;
const MAX_CHECK_DECIMALS = 18;
/**
 * Token Rain guests per gift. The program allows 100 slots; the hackathon build caps a guest list at four
 * (MILESTONES.md, M4: "Token Rain with four slots") until a larger roster has been tested.
 */
export const MAX_RAIN_GUESTS = 4;
/** Dollars and at most two decimal places, no sign, exponent or separators. Same rule as the market API. */
const USD_TEXT = /^\d{1,7}(?:\.\d{1,2})?$/;

export type AmountMode = "tokens" | "usd";

export interface SendableToken {
  readonly symbol: string;
  readonly name: string;
  readonly mint: string | null;
  readonly decimals: number;
  readonly isTestToken: boolean;
}

export interface ValidDraft {
  readonly caption: string;
  readonly templateId: string;
  readonly altText: string;
  /** Still logins here, in the order given. The service resolves each to its numeric account ID. */
  readonly recipientLogins: readonly string[];
  /** The first guest, for callers that handle one-person gifts. */
  readonly recipientLogin: string;
  readonly token: SendableToken & { readonly mint: string };
  /** Whether the sender entered the budget in exact tokens or in US dollars. */
  readonly amountMode: AmountMode;
  /**
   * The whole budget in exact base units. Required for a token budget. With a USD budget it is the amount the
   * sender reviewed, sent back when funding so the server can check the price still gives it; null before review.
   */
  readonly units: bigint | null;
  /** The USD budget as typed, for a USD budget only. Turned into units on the server from a fresh price. */
  readonly amountUsd: Decimal | null;
}

export type DraftField = "caption" | "templateId" | "altText" | "recipient" | "recipients" | "amount" | "token";
export type DraftResult = { ok: true; draft: ValidDraft } | { ok: false; errors: Partial<Record<DraftField, string>> };

// Control characters, and invisible format characters such as direction overrides, except the
// zero-width joiner that emoji sequences need.
const FORBIDDEN = /[\p{Cc}\p{Co}\p{Cn}]|(?!‍)\p{Cf}/u;

export function validateDraft(input: unknown, tokens: readonly SendableToken[]): DraftResult {
  const fields = input !== null && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const errors: Partial<Record<DraftField, string>> = {};

  const checked = checkCaption(fields.caption);
  const caption = checked.ok ? checked.caption : null;
  if (!checked.ok) errors.caption = checked.error;

  const template = typeof fields.templateId === "string" ? findTemplate(fields.templateId) : undefined;
  if (!template) errors.templateId = "Pick a meme card.";

  const altInput = fields.altText === undefined ? "" : cleanText(fields.altText);
  if (altInput === null) errors.altText = "The description must be text.";
  else if ([...altInput].length > ALT_TEXT_MAX_LENGTH) errors.altText = `Keep the description to ${ALT_TEXT_MAX_LENGTH} characters.`;
  else if (FORBIDDEN.test(altInput)) errors.altText = "The description contains characters that cannot be shown.";

  const recipients = readRecipients(fields);
  if (!recipients.ok) errors[recipients.field] = recipients.message;

  const token = tokens.find((candidate) => candidate.symbol === fields.token);
  const sendable = token && token.mint ? { ...token, mint: token.mint } : null;
  if (!sendable) errors.token = "Pick a supported token.";

  // Without a known token, still check the number itself so every mistake shows at once.
  const budget = readBudget(fields, sendable ? sendable.decimals : MAX_CHECK_DECIMALS);
  if (!budget.ok) errors.amount = budget.message;

  if (Object.keys(errors).length > 0 || !template || !sendable || !budget.ok || caption === null || !recipients.ok) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    draft: {
      caption,
      templateId: template.id,
      altText: altInput ? altInput : defaultAltText(template, caption),
      recipientLogins: recipients.logins,
      recipientLogin: recipients.logins[0],
      token: sendable,
      amountMode: budget.mode,
      units: budget.units,
      amountUsd: budget.amountUsd,
    },
  };
}

type Recipients = { ok: true; logins: readonly string[] } | { ok: false; field: "recipient" | "recipients"; message: string };

/**
 * A guest list of one to four GitHub logins in `recipients`, or a single `recipient` for a one-person gift.
 * The same account twice is refused here by login; the service refuses it again by numeric ID.
 */
function readRecipients(fields: Record<string, unknown>): Recipients {
  if (fields.recipients === undefined) {
    const login = typeof fields.recipient === "string" ? parseGithubHandle(fields.recipient) : null;
    return login === null ? { ok: false, field: "recipient", message: "Enter a GitHub username or profile link." } : { ok: true, logins: [login] };
  }

  const list = fields.recipients;
  if (!Array.isArray(list) || list.length === 0) return { ok: false, field: "recipients", message: "Add at least one guest." };
  if (list.length > MAX_RAIN_GUESTS) return { ok: false, field: "recipients", message: `Token Rain takes up to ${MAX_RAIN_GUESTS} guests.` };

  const logins: string[] = [];
  const seen = new Set<string>();
  for (const [index, entry] of list.entries()) {
    const login = typeof entry === "string" ? parseGithubHandle(entry) : null;
    if (login === null) return { ok: false, field: "recipients", message: `Guest ${index + 1} is not a GitHub username or profile link.` };
    if (seen.has(login.toLowerCase())) return { ok: false, field: "recipients", message: `@${login} is on the guest list more than once.` };
    seen.add(login.toLowerCase());
    logins.push(login);
  }
  return { ok: true, logins };
}

type Budget = { ok: true; mode: AmountMode; units: bigint | null; amountUsd: Decimal | null } | { ok: false; message: string };

/** `amountMode` "tokens" (the default) needs `amount`; "usd" needs `amountUsd` and may carry the reviewed `amount`. */
function readBudget(fields: Record<string, unknown>, decimals: number): Budget {
  const mode = fields.amountMode ?? "tokens";
  if (mode !== "tokens" && mode !== "usd") return { ok: false, message: "Choose tokens or US dollars." };

  let units: bigint | null = null;
  if (typeof fields.amount === "string") {
    units = parseTokenAmount(fields.amount.trim(), decimals);
    if (units === null) return { ok: false, message: `Enter a plain number with at most ${decimals} decimal places.` };
    if (units === 0n) return { ok: false, message: "The amount must be more than zero." };
  } else if (fields.amount !== undefined || mode === "tokens") {
    return { ok: false, message: "Enter an amount." };
  }
  if (mode === "tokens") return { ok: true, mode, units, amountUsd: null };

  const usdText = typeof fields.amountUsd === "string" ? fields.amountUsd.trim() : null;
  const amountUsd = usdText !== null && USD_TEXT.test(usdText) ? parseDecimal(usdText) : null;
  if (amountUsd === null) return { ok: false, message: "Enter dollars and cents, such as 5 or 5.25." };
  if (amountUsd.units === 0n) return { ok: false, message: "The amount must be more than zero." };
  if (compareDecimal(amountUsd, MAX_USD) > 0) return { ok: false, message: `Enter at most $${MAX_USD.units.toLocaleString("en-US")}.` };
  return { ok: true, mode, units, amountUsd };
}

/** The caption rules, shared by a new gift and a gift passed on. Returns the cleaned caption or why it is refused. */
export function checkCaption(value: unknown): { ok: true; caption: string } | { ok: false; error: string } {
  const caption = cleanText(value);
  if (caption === null || caption.length === 0) return { ok: false, error: "Write a caption." };
  if ([...caption].length > CAPTION_MAX_LENGTH) return { ok: false, error: `Keep the caption to ${CAPTION_MAX_LENGTH} characters.` };
  if (FORBIDDEN.test(caption)) return { ok: false, error: "The caption contains characters that cannot be shown." };
  return { ok: true, caption };
}

/** Trims, joins whitespace runs into single spaces and normalizes to NFC. Null for anything but a string. */
function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.normalize("NFC").replace(/\s+/gu, " ").trim();
}
