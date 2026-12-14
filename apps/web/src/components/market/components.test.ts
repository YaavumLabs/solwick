import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PriceView, SizingView } from "../../lib/market/handlers";
import { AmountEntry } from "./AmountEntry";
import { CoinGeckoAttribution } from "./CoinGeckoAttribution";
import { GroupSizingPreview } from "./GroupSizingPreview";
import { describePrice, type PriceState } from "./price-status";
import { SimulatedBanner, SimulatedStaleControl } from "./SimulatedStale";
import { PRICE_VIEW, SIZING_VIEW } from "./test-fixtures";
import type { SizingState } from "./hook-state";
import type { MarketPrice } from "./use-market-price";
import { WhyThisAmount } from "./WhyThisAmount";

/**
 * Server renders of the market parts, checking what assistive technology and keyboard users rely on. The
 * behaviour behind them is tested in the pure modules; these pin the markup.
 */

const REQUESTED_AT = 1_000_000;
const noop = (): void => {};
const html = (element: ReactElement): string => renderToStaticMarkup(element);
/** The whole `<input>` tag for a radio value, whatever order React writes its attributes in. */
const radio = (markup: string, value: string): string =>
  new RegExp(`<input type="radio"[^>]*value="${value}"[^>]*>`).exec(markup)?.[0] ?? "";

function marketPrice(price: PriceView): MarketPrice {
  const state: PriceState = { kind: "loaded", price, requestedAtMs: REQUESTED_AT };
  const description = describePrice(state, REQUESTED_AT);
  return { state, description, refreshing: false, refreshedAtMs: null, refresh: noop };
}

const SIMULATED_PRICE: PriceView = {
  ...PRICE_VIEW,
  simulated: true,
  freshness: { ...PRICE_VIEW.freshness, fresh: false, reasons: ["simulated"], message: "Simulated stale price." },
};

function amountEntry(price: PriceView): string {
  return html(
    createElement(AmountEntry, {
      symbol: "DEMO-BONK",
      referenceName: "BONK",
      price: marketPrice(price),
      mode: "tokens",
      value: "10000000",
      onModeChange: noop,
      onValueChange: noop,
      error: null,
      equivalent: "≈ $18.70 at this price",
    }),
  );
}

function preview(view: SizingView, sizing: SizingState = { kind: "ready", view }): string {
  return html(
    createElement(GroupSizingPreview, {
      symbol: "DEMO-BONK",
      sizing,
      budgetMode: "tokens",
      onChangeGuestList: noop,
      onIncreaseBudget: noop,
      onChangeMinimum: noop,
    }),
  );
}

test("the CoinGecko credit links out safely and says it opens a new tab", () => {
  const markup = html(createElement(CoinGeckoAttribution));
  assert.match(markup, /href="https:\/\/www\.coingecko\.com\/en\/api"/);
  assert.match(markup, /target="_blank"/);
  assert.match(markup, /rel="noopener noreferrer"/);
  assert.match(markup, />Powered by CoinGecko API</);
  assert.match(markup, /class="sr-only"> \(opens in a new tab\)/);
});

test("amount entry labels its field, offers USD while fresh, and announces the price politely", () => {
  const markup = amountEntry(PRICE_VIEW);
  assert.match(markup, /<legend[^>]*>Budget<\/legend>/);
  assert.match(markup, /<label for="[^"]+"[^>]*>Amount in DEMO-BONK<\/label>/);
  assert.notEqual(radio(markup, "usd"), "");
  assert.doesNotMatch(radio(markup, "usd"), /disabled/);
  assert.match(markup, /role="status" aria-live="polite"[^>]*>BONK price \$0\.00000187, fresh\.</);
  assert.match(markup, />Fresh</, "the status has a text label, not just a colour");
  assert.match(markup, />Refresh price</);
});

test("with a stale price, USD entry is off and says why, while exact tokens stay on", () => {
  const markup = amountEntry(SIMULATED_PRICE);
  assert.match(radio(markup, "usd"), /disabled=""/);
  assert.match(radio(markup, "usd"), /aria-describedby="[^"]+"/);
  assert.match(radio(markup, "tokens"), /checked=""/);
  assert.match(markup, /Simulated stale price\./);
  assert.match(markup, />Stale \(simulated\)</);
  assert.match(markup, /\(off\)/);
  assert.match(markup, /stale \(simulated\)\. USD entry is off, so the budget is in DEMO-BONK\.</);
});

test("an amount error sits in a live region that is always present, so it is announced as it appears", () => {
  const markup = amountEntry(PRICE_VIEW);
  assert.match(markup, /<p id="[^"]+-error" aria-live="polite" class="sr-only"><\/p>/);
});

test("the brief's example shows the 18-gift message and three actions with their suggestions", () => {
  const markup = preview(SIZING_VIEW);
  assert.match(markup, /covers up to 18 gifts of about \$1\. You selected 100 people\./);
  for (const label of ["Change guest list", "Increase budget", "Change my minimum"]) {
    assert.match(markup, new RegExp(`<button type="button" aria-describedby="[^"]+"[^>]*>${label}</button>`));
  }
  assert.match(markup, /Suggested: 18 guests/);
  assert.match(markup, /Suggested: 53,475,935\.829 DEMO-BONK/);
  assert.match(markup, /Suggested: \$0\.18/);
  assert.match(markup, /100,000 DEMO-BONK/);
  assert.match(markup, /role="status" aria-live="polite"[^>]*>Each guest gets 100,000 DEMO-BONK\. At this price/);
});

test("while a newer preview loads, the old suggestions stay readable but cannot be taken", () => {
  const markup = preview(SIZING_VIEW, { kind: "loading", previous: SIZING_VIEW });
  assert.match(markup, />Updating…</);
  assert.match(markup, /aria-busy="true"/);
  for (const label of ["Change guest list", "Increase budget", "Change my minimum"]) {
    assert.match(markup, new RegExp(`<button type="button" aria-disabled="true" aria-describedby="[^"]+"[^>]*>${label}<`));
  }
  assert.doesNotMatch(markup, / disabled=""/, "still focusable, so the reason can be read");
  assert.doesNotMatch(markup, /aria-busy="true"[^>]*role="status"/);
});

test("a preview that meets the minimum shows a check and no actions", () => {
  const met: SizingView = {
    ...SIZING_VIEW,
    preview: {
      ...SIZING_VIEW.preview,
      guestCount: 18,
      actions: [],
      message: null,
      suggestions: null,
      usd: SIZING_VIEW.preview.usd && { ...SIZING_VIEW.preview.usd, meetsMinimum: true },
    },
  };
  const markup = preview(met);
  assert.match(markup, /Every share meets your \$1\.00 minimum\./);
  assert.doesNotMatch(markup, /Change guest list/);
});

test("a stale preview keeps the exact token split and turns USD figures off", () => {
  const stale: SizingView = {
    ...SIZING_VIEW,
    preview: { ...SIZING_VIEW.preview, priceStatus: "stale", usd: null, actions: [], message: null, suggestions: null },
  };
  const markup = preview(stale);
  assert.match(markup, /each, an exact token amount/);
  assert.match(markup, /USD values and recommendations are off until the price is fresh\./);
  assert.doesNotMatch(markup, /<button/);
});

test("Why this amount? names the reference, source, times, limits and formula", () => {
  const markup = html(
    createElement(WhyThisAmount, {
      symbol: "DEMO-BONK",
      referenceName: "BONK",
      price: PRICE_VIEW,
      preview: SIZING_VIEW.preview,
    }),
  );
  assert.match(markup, /<details[^>]*><summary[^>]*>Why this amount\?<\/summary>/);
  assert.match(markup, /Mainnet BONK reference, devnet DEMO-BONK test token\./);
  assert.match(markup, /Price reference only\./);
  assert.match(markup, /\$0\.00000187 per token/);
  assert.match(markup, /CoinGecko simple price, by coin ID bonk/);
  assert.match(markup, /2026-12-14 11:59:00 UTC/);
  assert.match(markup, /2026-12-14 11:59:55 UTC/);
  assert.match(markup, /Fetched within 60 s, and CoinGecko.s time within 5 min\./);
  assert.ok((markup.match(/<li /g) ?? []).length >= 3, "the formula has a line per step");
});

test("demo controls are a labelled switch, and the banner says the state is simulated", () => {
  const control = html(createElement(SimulatedStaleControl, { checked: false, onChange: noop }));
  assert.match(control, /<legend[^>]*>Demo controls<\/legend>/);
  assert.match(control, /type="checkbox"/);
  assert.match(control, /<label for="[^"]+"[^>]*>Simulate a stale price<\/label>/);

  const banner = html(createElement(SimulatedBanner));
  assert.match(banner, />Simulated</);
  assert.match(banner, /real and unchanged/);
});
