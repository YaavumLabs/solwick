/**
 * Market UI parts for the gift composer and the /size calculator. Each takes plain props and reports changes
 * through callbacks; amounts are worked out by the server's market API, never in the browser.
 */

export { AmountEntry, PriceTicker, type AmountEntryProps, type PriceTickerProps } from "./AmountEntry";
export { CoinGeckoAttribution } from "./CoinGeckoAttribution";
export { GroupSizingFields, type GroupSizingFieldsProps } from "./GroupSizingFields";
export { GroupSizingPreview, type BudgetSuggestion, type GroupSizingPreviewProps } from "./GroupSizingPreview";
export { SimulatedBanner, SimulatedStaleControl, type SimulatedStaleControlProps } from "./SimulatedStale";
export { WhyThisAmount, type WhyThisAmountProps } from "./WhyThisAmount";
export { useMarketPrice, type MarketPrice } from "./use-market-price";
export { useSizingPreview, type SizingState } from "./use-sizing-preview";
export type { AmountMode, SizingInput } from "./api";
