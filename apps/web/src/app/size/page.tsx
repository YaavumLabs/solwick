import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { CoinGeckoAttribution } from "@/components/market/CoinGeckoAttribution";
import { network } from "@/lib/config";
import { demoControlsOn } from "@/lib/market/server";
import { SizeCalculator } from "./SizeCalculator";

export const metadata: Metadata = {
  title: "Group gift calculator · Dots Pay · Meme Drops",
  description: "Split a DEMO-BONK budget across a group, with each share valued at the live mainnet BONK price.",
};

const SYMBOL = "DEMO-BONK";
const REFERENCE_NAME = "BONK";

/**
 * A standalone group gift calculator on live prices: the milestone's fallback if the full composer is not
 * ready, and a place to show the sizing preview on its own.
 */
export default function SizePage() {
  const token = network.tokens[SYMBOL];
  if (!token) throw new Error(`${SYMBOL} is missing from the network config.`);

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-5 py-12">
      <header className="flex flex-col gap-3">
        <p className="w-fit rounded-full border border-foreground/15 px-3 py-1 text-xs font-semibold">
          Devnet · Test tokens
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">Group gift calculator</h1>
        <p className="text-foreground/70">
          Split a {SYMBOL} budget across your guests and see what each share is worth at the live {REFERENCE_NAME}{" "}
          price. {SYMBOL} is a devnet test token with no market value.
        </p>
      </header>

      <Suspense fallback={<p className="text-sm text-foreground/75">Loading the calculator…</p>}>
        <Calculator decimals={token.decimals} />
      </Suspense>

      <footer className="border-t border-foreground/10 pt-4">
        <CoinGeckoAttribution />
      </footer>
    </main>
  );
}

/** Reads the demo flag per request, so turning it on or off needs no rebuild. */
async function Calculator({ decimals }: { readonly decimals: number }) {
  await connection();
  return (
    <SizeCalculator symbol={SYMBOL} referenceName={REFERENCE_NAME} decimals={decimals} demoControls={demoControlsOn()} />
  );
}
