import { ATTRIBUTION } from "../../lib/market/coingecko";
import { FOCUS_RING } from "./styles";

/** The required "Powered by CoinGecko API" credit. Safe to render on the server or the client. */
export function CoinGeckoAttribution({ className = "" }: { readonly className?: string }) {
  return (
    <p className={`text-sm text-foreground/75 ${className}`.trim()}>
      <a
        href={ATTRIBUTION.url}
        target="_blank"
        rel="noopener noreferrer"
        className={`rounded-sm font-medium underline underline-offset-4 hover:text-foreground ${FOCUS_RING}`}
      >
        {ATTRIBUTION.text}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </p>
  );
}
