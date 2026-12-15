import type { PriceView } from "../../lib/market/handlers";
import type { SizingPreview } from "../../lib/market/sizing";
import { formatTokens, formatUsd, groupDigits } from "./format";

/**
 * The words and the formula behind "Why this amount?". Every number is one the server sent; this file
 * only puts them into sentences.
 */

export interface FormulaLine {
  readonly label: string;
  readonly expression: string;
  readonly result: string;
}

const MAX_GUESTS_TEXT = "100";

export function sizingFormula(preview: SizingPreview, symbol: string): FormulaLine[] {
  const total = groupDigits(preview.totalUnits);
  const share = groupDigits(preview.shareUnits);
  const guests = String(preview.guestCount);
  const scale = `10^${preview.decimals}`;
  const usd = preview.usd;

  const budget: FormulaLine =
    preview.budgetKind === "usd" && preview.requestedUsd !== null && usd !== null
      ? {
          label: "Budget",
          expression: `floor(${formatUsd(preview.requestedUsd)} × ${scale} ÷ ${formatUsd(usd.priceUsd, { exact: true })})`,
          result: `${total} base units = ${formatTokens(preview.totalTokens, symbol)}`,
        }
      : { label: "Budget", expression: `${formatTokens(preview.totalTokens, symbol)} × ${scale}`, result: `${total} base units` };

  const lines: FormulaLine[] = [
    budget,
    {
      label: "Each guest's share",
      expression: `floor(${total} ÷ ${guests})`,
      result: `${share} base units = ${formatTokens(preview.shareTokens, symbol)}`,
    },
    {
      label: "Left with you",
      expression: `${total} − ${share} × ${guests}`,
      result: `${groupDigits(preview.remainderUnits)} base units`,
    },
  ];
  if (usd === null) return lines;

  const price = formatUsd(usd.priceUsd, { exact: true });
  lines.push({
    label: "Each share's value",
    expression: `${groupDigits(preview.shareTokens)} × ${price}`,
    result: formatUsd(usd.perGuestUsd, { exact: true }),
  });
  if (usd.minimumUsd !== null && usd.requiredUnitsPerGuest !== null && usd.coveredGuestCeiling !== null) {
    const minimum = formatUsd(usd.minimumUsd);
    const required = groupDigits(usd.requiredUnitsPerGuest);
    lines.push(
      {
        label: `Units for the ${minimum} minimum`,
        expression: `ceil(${minimum} × ${scale} ÷ ${price})`,
        result: `${required} base units`,
      },
      {
        label: "Gifts the budget covers",
        expression: `min(floor(${total} ÷ ${required}), ${MAX_GUESTS_TEXT})`,
        result: String(usd.coveredGuestCeiling),
      },
    );
  }
  return lines;
}

export function sourceText(price: PriceView): string {
  return price.source === "onchain"
    ? `CoinGecko onchain DEX price, by mainnet mint ${price.reference.mainnetMint ?? "unknown"}`
    : `CoinGecko simple price, by coin ID ${price.reference.coingeckoId}`;
}

/** Takes a plain string so a reason added to the API later still reads sensibly. */
export function staleReasonText(reason: string, price: PriceView): string {
  const { maxRetrievalAgeSeconds, maxSourceAgeSeconds } = price.freshness;
  switch (reason) {
    case "retrieval_too_old":
      return `We fetched it more than ${limitText(maxRetrievalAgeSeconds)} ago.`;
    case "source_too_old":
      return `CoinGecko's own time for it is more than ${limitText(maxSourceAgeSeconds)} old.`;
    case "source_time_missing":
      return "CoinGecko sent no time for it.";
    case "retrieval_in_future":
    case "source_in_future":
      return "A time on it is ahead of the server clock.";
    case "simulated":
      return "Simulated for this demo. The real price is unchanged.";
    default:
      return "It did not pass the freshness check.";
  }
}

export function limitText(seconds: number): string {
  return seconds >= 120 && seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`;
}
