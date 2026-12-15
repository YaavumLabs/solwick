import type { PriceView, SizingView } from "../../lib/market/handlers";

/**
 * The browser side of the market data API. It sends what the visitor typed as text and reads the server's
 * `{ success, data, error }` envelope. Every money figure comes back from the server; nothing here computes
 * one. A response is checked for the fields the screen uses before it is trusted.
 */

export type AmountMode = "tokens" | "usd";

export type ApiResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly code: string; readonly message: string };

export interface SizingInput {
  readonly asset: string;
  readonly mode: AmountMode;
  /** Already checked: tokens or dollars as plain text. */
  readonly amount: string;
  readonly guests: number;
  readonly minimumUsd: string | null;
  /** Ask the server to simulate a stale price. It is ignored unless the server turned demo controls on. */
  readonly simulate: boolean;
}

export interface RequestOptions {
  readonly signal?: AbortSignal;
  /** Defaults to the global fetch. Tests pass their own. */
  readonly fetcher?: typeof fetch;
}

const PRICE_PATH = "/api/market/price";
const SIZING_PATH = "/api/market/sizing";
const BAD_RESPONSE = "The server sent an unexpected response. Try again in a moment.";
const NETWORK_ERROR = "Could not reach the server. Check your connection and try again.";
const ABORTED = "The request was cancelled.";

export function priceUrl(asset: string, simulate: boolean): string {
  const query = new URLSearchParams({ asset });
  if (simulate) query.set("simulate", "stale");
  return `${PRICE_PATH}?${query.toString()}`;
}

export function sizingRequestBody(input: SizingInput): string {
  return JSON.stringify({
    asset: input.asset,
    budget: input.mode === "tokens" ? { tokens: input.amount } : { usd: input.amount },
    guests: input.guests,
    ...(input.minimumUsd === null ? {} : { minimumUsd: input.minimumUsd }),
    ...(input.simulate ? { simulate: "stale" } : {}),
  });
}

export async function requestPrice(
  asset: string,
  options: RequestOptions & { readonly simulate?: boolean } = {},
): Promise<ApiResult<PriceView>> {
  return send(priceUrl(asset, options.simulate === true), { method: "GET" }, "price", options);
}

export async function requestSizing(input: SizingInput, options: RequestOptions = {}): Promise<ApiResult<SizingView>> {
  return requestSizingBody(sizingRequestBody(input), options);
}

/** Posts a body built by `sizingRequestBody`. Lets a caller key its effects on the body text alone. */
export async function requestSizingBody(body: string, options: RequestOptions = {}): Promise<ApiResult<SizingView>> {
  const init: RequestInit = { method: "POST", headers: { "content-type": "application/json" }, body };
  return send(SIZING_PATH, init, "sizing", options);
}

type Kind = "price" | "sizing";
type DataFor<K extends Kind> = K extends "price" ? PriceView : SizingView;

/** Reads the envelope. The data must have the shape the screen relies on, or the response is refused. */
export function readEnvelope<K extends Kind>(json: unknown, kind: K): ApiResult<DataFor<K>> {
  if (!isRecord(json)) return failed("bad_response", BAD_RESPONSE);
  if (json.success === true) {
    const valid = kind === "price" ? isPriceView(json.data) : isSizingView(json.data);
    return valid ? { ok: true, data: json.data as DataFor<K> } : failed("bad_response", BAD_RESPONSE);
  }
  if (json.success === false && isRecord(json.error)) {
    const { code, message } = json.error;
    if (typeof code === "string" && typeof message === "string") return failed(code, message);
  }
  return failed("bad_response", BAD_RESPONSE);
}

async function send<K extends Kind>(
  url: string,
  init: RequestInit,
  kind: K,
  options: RequestOptions,
): Promise<ApiResult<DataFor<K>>> {
  const fetcher = options.fetcher ?? fetch;
  let response: Response;
  try {
    response = await fetcher(url, { ...init, cache: "no-store", signal: options.signal });
  } catch {
    return options.signal?.aborted ? failed("aborted", ABORTED) : failed("network", NETWORK_ERROR);
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    return options.signal?.aborted ? failed("aborted", ABORTED) : failed("bad_response", BAD_RESPONSE);
  }
  return readEnvelope(json, kind);
}

function failed(code: string, message: string): { readonly ok: false; readonly code: string; readonly message: string } {
  return { ok: false, code, message };
}

function isPriceView(value: unknown): value is PriceView {
  if (!isRecord(value)) return false;
  const { freshness, reference, attribution } = value;
  return (
    isString(value.asset) &&
    isString(value.priceUsd) &&
    (value.source === "simple" || value.source === "onchain") &&
    isStringOrNull(value.sourceTime) &&
    isString(value.retrievedAt) &&
    isString(value.servedAt) &&
    isStringOrNull(value.volume24hUsd) &&
    isStringOrNull(value.totalReserveUsd) &&
    typeof value.simulated === "boolean" &&
    isRecord(freshness) &&
    typeof freshness.fresh === "boolean" &&
    Array.isArray(freshness.reasons) &&
    freshness.reasons.every(isString) &&
    typeof freshness.maxRetrievalAgeSeconds === "number" &&
    typeof freshness.maxSourceAgeSeconds === "number" &&
    isStringOrNull(freshness.message) &&
    isRecord(reference) &&
    isString(reference.coingeckoId) &&
    isStringOrNull(reference.mainnetMint) &&
    typeof reference.isTestToken === "boolean" &&
    isStringOrNull(reference.note) &&
    isRecord(attribution) &&
    isString(attribution.text) &&
    isString(attribution.url)
  );
}

const PREVIEW_STRINGS = ["totalUnits", "totalTokens", "shareUnits", "shareTokens", "fundedUnits", "remainderUnits"];
const USD_STRINGS = ["priceUsd", "budgetUsd", "perGuestUsd"];

function isSizingView(value: unknown): value is SizingView {
  if (!isRecord(value) || !(value.price === null || isPriceView(value.price))) return false;
  const preview = value.preview;
  if (!isRecord(preview)) return false;
  return (
    typeof preview.guestCount === "number" &&
    typeof preview.decimals === "number" &&
    (preview.budgetKind === "tokens" || preview.budgetKind === "usd") &&
    isStringOrNull(preview.requestedUsd) &&
    PREVIEW_STRINGS.every((key) => isString(preview[key])) &&
    (preview.priceStatus === "fresh" || preview.priceStatus === "stale" || preview.priceStatus === "unavailable") &&
    (preview.usd === null || isUsdEstimate(preview.usd)) &&
    Array.isArray(preview.actions) &&
    preview.actions.every(isString) &&
    isStringOrNull(preview.message) &&
    (preview.suggestions === null || isSuggestions(preview.suggestions))
  );
}

function isUsdEstimate(value: unknown): boolean {
  return (
    isRecord(value) &&
    USD_STRINGS.every((key) => isString(value[key])) &&
    isStringOrNull(value.minimumUsd) &&
    isStringOrNull(value.requiredUnitsPerGuest) &&
    (value.meetsMinimum === null || typeof value.meetsMinimum === "boolean") &&
    (value.coveredGuestCeiling === null || typeof value.coveredGuestCeiling === "number")
  );
}

function isSuggestions(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const { budget } = value;
  const budgetOk =
    budget === null ||
    (isRecord(budget) && isString(budget.units) && isString(budget.tokens) && isStringOrNull(budget.usd));
  return (value.guestCount === null || typeof value.guestCount === "number") && budgetOk && isStringOrNull(value.minimumUsd);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}
