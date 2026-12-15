import { programErrorName } from "../solana/chain";

/** Errors the gift services report to the person using the site. Messages are safe to show. */

export type DropErrorCode =
  | "invalid_input"
  | "not_found"
  | "wrong_account"
  | "already_claimed"
  | "expired"
  | "not_funded"
  | "conflict"
  | "insufficient_balance"
  | "recipient_not_found"
  | "recipient_not_user"
  | "self_send"
  | "transaction_mismatch"
  | "github_unavailable"
  | "chain_unavailable"
  | "claim_limit"
  | "claims_paused"
  | "duplicate_recipient"
  | "price_unavailable"
  | "price_stale"
  | "price_changed"
  | "max_depth"
  | "not_expired"
  | "already_refunded"
  | "nothing_to_refund";

const STATUS: Record<DropErrorCode, number> = {
  invalid_input: 400,
  not_found: 404,
  wrong_account: 403,
  already_claimed: 409,
  expired: 410,
  not_funded: 409,
  conflict: 409,
  insufficient_balance: 422,
  recipient_not_found: 422,
  recipient_not_user: 422,
  self_send: 422,
  transaction_mismatch: 400,
  github_unavailable: 503,
  chain_unavailable: 503,
  claim_limit: 429,
  claims_paused: 503,
  duplicate_recipient: 422,
  price_unavailable: 503,
  price_stale: 503,
  price_changed: 409,
  max_depth: 409,
  not_expired: 409,
  already_refunded: 409,
  nothing_to_refund: 409,
};

export class DropError extends Error {
  readonly status: number;

  constructor(
    readonly code: DropErrorCode,
    message: string,
    readonly fields?: Readonly<Record<string, string>>,
  ) {
    super(message);
    this.name = "DropError";
    this.status = STATUS[code];
  }
}

const PROGRAM_MESSAGES: Record<string, string> = {
  SlotAlreadyClaimed: "This gift was already claimed.",
  DropExpired: "This gift has expired.",
  InvalidExpiry: "The gift's deadline was not accepted. Start again.",
  WrongApprover: "The gift's approver did not match.",
  InsufficientFunds: "The wallet does not hold enough of the token.",
  AccountAlreadyInUse: "This gift already exists on chain.",
  MaxDepthReached: "This gift has been passed on as many times as allowed. Keep it instead.",
  InvalidSplit: "That split was not accepted. Keep part and pass on the rest, or keep all of it.",
  AlreadyRefunded: "This gift was already refunded.",
  DropNotExpired: "This gift has not expired yet, so it cannot be refunded.",
  NothingToRefund: "Every share was claimed, so there is nothing to refund.",
  WrongRefundWallet: "A refund can only go to the wallet that funded the gift.",
};

/** A plain reason for a refused transaction, from the program's logs. Never echoes raw logs. */
export function chainRefusalReason(logs: readonly string[], message = ""): string {
  const name = programErrorName(logs);
  if (name && PROGRAM_MESSAGES[name]) return PROGRAM_MESSAGES[name];
  const text = `${message} ${logs.join(" ")}`;
  if (/no record of a prior credit|insufficient lamports/i.test(text)) return "The wallet needs a little devnet SOL for network fees.";
  if (/blockhash not found/i.test(text)) return "The approval took too long. Start again.";
  return "The network refused the transaction.";
}
