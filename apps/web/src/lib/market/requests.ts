import { MAX_GUESTS, parseTokenAmount } from "./amounts";
import { compareDecimal, parseDecimal, type Decimal } from "./decimal";
import { findAsset, isSendable, type PricedAsset, type SendableAsset } from "./registry";
import type { Budget } from "./sizing";

/**
 * Validation for the market data API inputs. Everything a visitor sends is checked here, against the
 * reviewed registry, before the service or the sizing math sees it.
 */

/** Largest USD figure accepted for a budget or a minimum. */
export const MAX_USD: Decimal = { units: 1_000_000n, scale: 0 };
/** Dollars and at most two decimal places, no exponent. */
const USD_TEXT = /^\d{1,7}(?:\.\d{1,2})?$/;
const MAX_SYMBOL_LENGTH = 32;

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

export interface SizingRequest {
  readonly asset: SendableAsset;
  readonly budget: Budget;
  readonly guestCount: number;
  readonly minimumUsd: Decimal | null;
}

/**
 * There is deliberately no way for a visitor to force a refetch: the 20 s cache already keeps readings
 * well inside the 60 s freshness limit, and a refresh switch would let anyone spend CoinGecko's rate limit.
 */
export interface PriceQuery {
  readonly asset: PricedAsset;
}

/** Body: `{ asset, budget: { tokens } | { usd }, guests, minimumUsd? }`, amounts as strings. */
export function parseSizingRequest(body: unknown, assets: readonly PricedAsset[]): Parsed<SizingRequest> {
  if (!isRecord(body)) return fail("The request body must be a JSON object.");

  const symbol = ownValue(body, "asset");
  const asset = typeof symbol === "string" ? lookUp(symbol, assets) : null;
  if (!asset) return fail("asset must be a supported token symbol.");
  if (!isSendable(asset)) return fail(`${asset.symbol} is a reference price only and cannot be sent.`);

  const budget = readBudget(ownValue(body, "budget"), asset.decimals);
  if (!budget.ok) return budget;

  const guests = ownValue(body, "guests");
  if (typeof guests !== "number" || !Number.isInteger(guests) || guests < 1 || guests > MAX_GUESTS) {
    return fail(`guests must be a whole number from 1 to ${MAX_GUESTS}.`);
  }

  const minimum = ownValue(body, "minimumUsd");
  let minimumUsd: Decimal | null = null;
  if (minimum !== undefined && minimum !== null) {
    const parsed = readUsd(minimum, "minimumUsd");
    if (!parsed.ok) return parsed;
    minimumUsd = parsed.value;
  }

  return { ok: true, value: { asset, budget: budget.value, guestCount: guests, minimumUsd } };
}

/** Query: `?asset=SYMBOL`. Other parameters are ignored. */
export function parsePriceQuery(params: URLSearchParams, assets: readonly PricedAsset[]): Parsed<PriceQuery> {
  const symbol = params.get("asset");
  const asset = symbol === null ? null : lookUp(symbol, assets);
  if (!asset) return fail("asset must be a supported token symbol.");
  return { ok: true, value: { asset } };
}

function readBudget(value: unknown, decimals: number): Parsed<Budget> {
  if (!isRecord(value)) return fail("budget must be an object with either tokens or usd.");
  const tokens = ownValue(value, "tokens");
  const usd = ownValue(value, "usd");
  if ((tokens === undefined) === (usd === undefined)) return fail("budget must have exactly one of tokens or usd.");

  if (tokens !== undefined) {
    const units = typeof tokens === "string" ? parseTokenAmount(tokens, decimals) : null;
    if (units === null) return fail(`budget.tokens must be a number in text with at most ${decimals} decimal places.`);
    if (units === 0n) return fail("budget.tokens must be greater than zero.");
    return { ok: true, value: { kind: "tokens", units } };
  }

  const amount = readUsd(usd, "budget.usd");
  return amount.ok ? { ok: true, value: { kind: "usd", amountUsd: amount.value } } : amount;
}

function readUsd(value: unknown, field: string): Parsed<Decimal> {
  const amount = typeof value === "string" && USD_TEXT.test(value) ? parseDecimal(value) : null;
  if (amount === null) return fail(`${field} must be a dollar amount in text, with at most two decimal places.`);
  if (amount.units === 0n) return fail(`${field} must be greater than zero.`);
  if (compareDecimal(amount, MAX_USD) > 0) return fail(`${field} must be at most $${MAX_USD.units}.`);
  return { ok: true, value: amount };
}

function lookUp(symbol: string, assets: readonly PricedAsset[]): PricedAsset | null {
  return symbol.length <= MAX_SYMBOL_LENGTH ? findAsset(assets, symbol) : null;
}

function fail(message: string): { readonly ok: false; readonly message: string } {
  return { ok: false, message };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function ownValue(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}
