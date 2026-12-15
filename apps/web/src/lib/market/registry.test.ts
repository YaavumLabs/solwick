import assert from "node:assert/strict";
import { test } from "node:test";
import { findAsset, isSendable, pricedAssets } from "./registry";

test("the devnet test token is priced by its reviewed mainnet reference from config", () => {
  const asset = findAsset(pricedAssets, "DEMO-BONK");
  assert.ok(asset);
  assert.equal(asset.coingeckoId, "bonk");
  assert.equal(asset.mainnetMint, "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
  assert.equal(asset.decimals, 5);
  assert.equal(asset.isTestToken, true);
  assert.equal(isSendable(asset), true);
});

test("SOL and USDC are reference prices only, not sendable tokens", () => {
  for (const symbol of ["SOL", "USDC"]) {
    const asset = findAsset(pricedAssets, symbol);
    assert.ok(asset, symbol);
    assert.equal(asset.decimals, null);
    assert.equal(isSendable(asset), false);
  }
  assert.equal(findAsset(pricedAssets, "SOL")?.coingeckoId, "solana");
  assert.equal(findAsset(pricedAssets, "USDC")?.coingeckoId, "usd-coin");
});

test("lookups ignore case and surrounding space, and refuse anything not reviewed", () => {
  assert.equal(findAsset(pricedAssets, " demo-bonk ")?.symbol, "DEMO-BONK");
  for (const symbol of ["", "BONK", "bitcoin", "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", "__proto__"]) {
    assert.equal(findAsset(pricedAssets, symbol), null, symbol);
  }
});
