import { parseGithubHandle } from "../auth/github";
import { parseTokenAmount } from "./amount";
import { defaultAltText, findTemplate } from "./templates";

/**
 * Server-side validation of what the composer sends. The browser checks the same rules for quick
 * feedback, but only this result is trusted.
 */

export const CAPTION_MAX_LENGTH = 120;
export const ALT_TEXT_MAX_LENGTH = 200;
const MAX_CHECK_DECIMALS = 18;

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
  /** Still a login here. The service resolves it to the numeric account ID. */
  readonly recipientLogin: string;
  readonly token: SendableToken & { readonly mint: string };
  readonly units: bigint;
}

export type DraftField = "caption" | "templateId" | "altText" | "recipient" | "amount" | "token";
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

  const recipientLogin = typeof fields.recipient === "string" ? parseGithubHandle(fields.recipient) : null;
  if (recipientLogin === null) errors.recipient = "Enter a GitHub username or profile link.";

  const token = tokens.find((candidate) => candidate.symbol === fields.token);
  const sendable = token && token.mint ? { ...token, mint: token.mint } : null;
  if (!sendable) errors.token = "Pick a supported token.";

  let units: bigint | null = null;
  if (typeof fields.amount !== "string") {
    errors.amount = "Enter an amount.";
  } else {
    // Without a known token, still check the number itself so every mistake shows at once.
    const decimals = sendable ? sendable.decimals : MAX_CHECK_DECIMALS;
    units = parseTokenAmount(fields.amount.trim(), decimals);
    if (units === null) errors.amount = `Enter a plain number with at most ${decimals} decimal places.`;
    else if (units === 0n) errors.amount = "The amount must be more than zero.";
  }

  if (Object.keys(errors).length > 0 || !template || !sendable || units === null || caption === null || recipientLogin === null) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    draft: {
      caption,
      templateId: template.id,
      altText: altInput ? altInput : defaultAltText(template, caption),
      recipientLogin,
      token: sendable,
      units,
    },
  };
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
