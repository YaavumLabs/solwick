/**
 * Exact token amounts in integer base units. No floating point anywhere.
 *
 * M2 kept its own copy until the market data branch merged; it now re-exports `lib/market/amounts.ts`, the one
 * implementation. The file stays so existing imports of "./amount" keep working.
 */
export { MAX_TOKEN_UNITS, formatTokenAmount, parseTokenAmount } from "../market/amounts";
