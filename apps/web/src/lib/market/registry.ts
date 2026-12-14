import { tokens as configuredTokens, type TokenConfig } from "../config";

/**
 * The reviewed list of assets the market data service may price (brief section 5: "Bind identifiers from
 * the approved asset registry. Never accept a full upstream URL supplied by a visitor.").
 *
 * Sendable tokens come from `config/devnet.json`: a devnet test token is priced by the mainnet asset named
 * in its `referenceMarket`. SOL and USDC are reference prices only, for fees and comparisons.
 */
export interface PricedAsset {
  /** The symbol the app uses, such as DEMO-BONK. */
  readonly symbol: string;
  /** Reviewed CoinGecko coin ID, used with /simple/price. */
  readonly coingeckoId: string;
  /** Reviewed Solana mainnet mint, used with the onchain price endpoint. Null to price by coin ID only. */
  readonly mainnetMint: string | null;
  /** Decimals of the token the app sends. Null for an asset that is a reference price only. */
  readonly decimals: number | null;
  /** True when the sendable token is a devnet test token with no market value of its own. */
  readonly isTestToken: boolean;
  /** Shown next to the price. */
  readonly note: string | null;
}

/** A priced asset the app can also send, so its decimals are known. */
export type SendableAsset = PricedAsset & { readonly decimals: number };

export const REFERENCE_ASSETS: readonly PricedAsset[] = Object.freeze([
  {
    symbol: "SOL",
    coingeckoId: "solana",
    mainnetMint: null,
    decimals: null,
    isTestToken: false,
    note: "Reference price for network costs.",
  },
  {
    symbol: "USDC",
    coingeckoId: "usd-coin",
    mainnetMint: null,
    decimals: null,
    isTestToken: false,
    note: "Reference price for USDC comparisons.",
  },
]);

export function pricedAssetsFromConfig(tokens: ReadonlyArray<TokenConfig & { symbol: string }>): PricedAsset[] {
  return tokens.flatMap((token) => {
    const reference = token.referenceMarket;
    if (!reference || reference.network !== "solana") return [];
    return [
      {
        symbol: token.symbol,
        coingeckoId: reference.coingeckoId,
        mainnetMint: reference.mainnetMint,
        decimals: token.decimals,
        isTestToken: token.isTestToken,
        note: reference.note,
      },
    ];
  });
}

export const pricedAssets: readonly PricedAsset[] = Object.freeze([
  ...pricedAssetsFromConfig(configuredTokens),
  ...REFERENCE_ASSETS,
]);

/** Finds a reviewed asset by symbol, ignoring case and surrounding space. */
export function findAsset(assets: readonly PricedAsset[], symbol: string): PricedAsset | null {
  const wanted = symbol.trim().toUpperCase();
  if (wanted.length === 0) return null;
  return assets.find((asset) => asset.symbol.toUpperCase() === wanted) ?? null;
}

export function isSendable(asset: PricedAsset): asset is SendableAsset {
  return asset.decimals !== null;
}
