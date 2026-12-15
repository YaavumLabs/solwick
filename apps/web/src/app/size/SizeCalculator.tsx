"use client";

import { useRef, useState, type RefObject } from "react";
import { AmountEntry } from "@/components/market/AmountEntry";
import type { AmountMode } from "@/components/market/api";
import {
  checkCalculator,
  equivalentText,
  priceKey,
  takeBudget,
  takeGuestCount,
  takeMinimum,
  type CalculatorFields,
  type TakenSuggestion,
} from "@/components/market/calculator";
import { GroupSizingFields } from "@/components/market/GroupSizingFields";
import { GroupSizingPreview, type BudgetSuggestion } from "@/components/market/GroupSizingPreview";
import { SimulatedBanner, SimulatedStaleControl } from "@/components/market/SimulatedStale";
import { useMarketPrice } from "@/components/market/use-market-price";
import { shownView, useSizingPreview } from "@/components/market/use-sizing-preview";
import { WhyThisAmount } from "@/components/market/WhyThisAmount";

export interface SizeCalculatorProps {
  readonly symbol: string;
  readonly referenceName: string;
  readonly decimals: number;
  /** True only when the server set MARKET_DEMO_CONTROLS=1. */
  readonly demoControls: boolean;
}

/** The brief's example: 10,000,000 DEMO-BONK across 100 guests with a $1 minimum. */
const EXAMPLE_FIELDS: CalculatorFields = { mode: "tokens", tokens: "10000000", usd: "20", guests: "100", minimum: "1" };

export function SizeCalculator({ symbol, referenceName, decimals, demoControls }: SizeCalculatorProps) {
  const [fields, setFields] = useState(EXAMPLE_FIELDS);
  const [simulate, setSimulate] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const guestsRef = useRef<HTMLInputElement>(null);
  const minimumRef = useRef<HTMLInputElement>(null);

  const simulating = demoControls && simulate;
  const price = useMarketPrice(symbol, { simulate: simulating });
  const usdAllowed = price.description.usdAllowed;
  const check = checkCalculator(fields, { asset: symbol, symbol, decimals, usdAllowed, simulate: simulating });
  const sizing = useSizingPreview(check.input, priceKey(price.state));
  const view = shownView(sizing);
  const shownPrice = view?.price ?? (price.state.kind === "loaded" ? price.state.price : null);

  function edit(change: Partial<CalculatorFields>) {
    setFields((current) => ({ ...current, ...change }));
    setNotice(null);
  }

  /** Fills the field, says what changed, and moves focus there, since the button may disappear. */
  function take(taken: TakenSuggestion, target: RefObject<HTMLInputElement | null>) {
    setFields(taken.fields);
    setNotice(taken.notice);
    target.current?.focus();
  }

  return (
    <div className="flex flex-col gap-6">
      {demoControls ? <SimulatedStaleControl checked={simulate} onChange={setSimulate} /> : null}
      {price.state.kind === "loaded" && price.state.price.simulated ? <SimulatedBanner /> : null}

      <AmountEntry
        symbol={symbol}
        referenceName={referenceName}
        price={price}
        mode={check.mode}
        value={check.mode === "tokens" ? fields.tokens : fields.usd}
        onModeChange={(mode: AmountMode) => edit({ mode })}
        onValueChange={(value) => edit(check.mode === "tokens" ? { tokens: value } : { usd: value })}
        error={check.amountError}
        equivalent={equivalentText(view, check.mode, symbol)}
        inputRef={amountRef}
      />

      <GroupSizingFields
        guests={fields.guests}
        onGuestsChange={(guests) => edit({ guests })}
        guestsError={check.guestsError}
        minimum={fields.minimum}
        onMinimumChange={(minimum) => edit({ minimum })}
        minimumError={check.minimumError}
        minimumChecked={usdAllowed}
        guestsRef={guestsRef}
        minimumRef={minimumRef}
      />

      <p role="status" aria-live="polite" className={notice ? "text-sm font-medium" : "sr-only"}>
        {notice}
      </p>

      <GroupSizingPreview
        symbol={symbol}
        sizing={sizing}
        budgetMode={check.mode}
        onChangeGuestList={(guestCount) => take(takeGuestCount(fields, guestCount), guestsRef)}
        onIncreaseBudget={(budget: BudgetSuggestion) => take(takeBudget(fields, check.mode, budget, symbol), amountRef)}
        onChangeMinimum={(minimumUsd) => take(takeMinimum(fields, minimumUsd), minimumRef)}
      />

      <WhyThisAmount symbol={symbol} referenceName={referenceName} price={shownPrice} preview={view?.preview ?? null} />
    </div>
  );
}
