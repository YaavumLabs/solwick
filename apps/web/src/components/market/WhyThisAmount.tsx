import type { PriceView } from "../../lib/market/handlers";
import type { SizingPreview } from "../../lib/market/sizing";
import { limitText, sizingFormula, sourceText, staleReasonText } from "./explain";
import { formatUsd, formatUtc } from "./format";
import { CARD, FOCUS_RING } from "./styles";

export interface WhyThisAmountProps {
  /** The devnet token, such as DEMO-BONK. */
  readonly symbol: string;
  /** The mainnet asset whose price is the reference, such as BONK. */
  readonly referenceName: string;
  /** The price the preview used. Null while there is none. */
  readonly price: PriceView | null;
  /** The preview to explain. Null while there is none. */
  readonly preview: SizingPreview | null;
}

/**
 * "Why this amount?": the price behind the preview, where it came from, how old it is, the freshness rules,
 * and the formula with the real numbers. Closed by default; a native disclosure, so it works by keyboard.
 */
export function WhyThisAmount({ symbol, referenceName, price, preview }: WhyThisAmountProps) {
  return (
    <details className={CARD}>
      <summary className={`min-h-11 cursor-pointer rounded-md py-2.5 text-base font-semibold ${FOCUS_RING}`}>
        Why this amount?
      </summary>
      <div className="mt-4 flex flex-col gap-4 text-sm">
        <p className="rounded-xl border border-dashed border-foreground/30 p-3">
          <strong className="font-semibold">
            Mainnet {referenceName} reference, devnet {symbol} test token.
          </strong>{" "}
          {price?.reference.note ?? "The devnet token has no market value."}
        </p>
        {price ? <PriceFacts price={price} /> : <p>No price has loaded yet.</p>}
        {preview ? <Formula preview={preview} symbol={symbol} /> : null}
      </div>
    </details>
  );
}

function PriceFacts({ price }: { readonly price: PriceView }) {
  const { freshness } = price;
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
      <dt className="text-foreground/75">Price</dt>
      <dd className="font-mono break-all">{formatUsd(price.priceUsd, { exact: true })} per token</dd>
      <dt className="text-foreground/75">Source</dt>
      <dd className="break-words">{sourceText(price)}</dd>
      <dt className="text-foreground/75">CoinGecko&rsquo;s time</dt>
      <dd>{price.sourceTime === null ? "Not given" : formatUtc(price.sourceTime)}</dd>
      <dt className="text-foreground/75">We fetched it</dt>
      <dd>{formatUtc(price.retrievedAt)}</dd>
      <dt className="text-foreground/75">Freshness rules</dt>
      <dd>
        Fetched within {limitText(freshness.maxRetrievalAgeSeconds)}, and CoinGecko&rsquo;s time within{" "}
        {limitText(freshness.maxSourceAgeSeconds)}. Otherwise USD entry and recommendations are off.
      </dd>
      <dt className="text-foreground/75">Status</dt>
      <dd>
        {freshness.fresh ? "Fresh when the preview was made." : "Not fresh:"}
        {freshness.fresh ? null : (
          <ul className="list-disc pl-5">
            {freshness.reasons.map((reason) => (
              <li key={reason}>{staleReasonText(reason, price)}</li>
            ))}
          </ul>
        )}
      </dd>
    </dl>
  );
}

function Formula({ preview, symbol }: { readonly preview: SizingPreview; readonly symbol: string }) {
  const lines = sizingFormula(preview, symbol);
  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">The formula, with these numbers</h2>
      <ol className="flex flex-col gap-2">
        {lines.map((line) => (
          <li key={line.label} className="rounded-xl bg-foreground/5 p-3">
            <span className="block font-medium">{line.label}</span>
            <span className="block font-mono text-xs break-all">{line.expression}</span>
            <span className="block font-mono break-all">= {line.result}</span>
          </li>
        ))}
      </ol>
      <p className="text-foreground/75">
        All of this is worked out exactly on the server, in whole base units. The page only displays it.
      </p>
    </div>
  );
}
