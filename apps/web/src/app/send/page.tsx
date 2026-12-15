import type { Metadata } from "next";
import { Suspense } from "react";
import { Composer } from "@/components/composer";
import { DevnetLabel } from "@/components/meme-card";
import { SignInButton, SignInStatus } from "@/components/sign-in-status";
import { demoControlsOn } from "@/lib/market/server";
import { sendableTokens } from "@/lib/server/deps";
import { currentViewer } from "@/lib/server/viewer";

export const metadata: Metadata = { title: "Send a meme · Meme Drops" };

export default function SendPage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-5 py-10">
      <header className="flex flex-col gap-3">
        <DevnetLabel />
        <h1 className="text-3xl font-semibold tracking-tight">Send a meme</h1>
        <p className="text-foreground/70">
          Pick a card, write a caption and add test tokens for a friend on GitHub, or rain them on up to four friends. Budgets can be
          set in tokens or in US dollars at the live CoinGecko price.
        </p>
      </header>
      <Suspense fallback={<p className="text-foreground/70">Loading…</p>}>
        <SendForm />
      </Suspense>
    </main>
  );
}

async function SendForm() {
  const viewer = await currentViewer();
  if (!viewer) {
    return (
      <section className="flex flex-col gap-3">
        <p className="text-foreground/70">Sign in with GitHub first. The gift is sent from your account.</p>
        <SignInButton returnTo="/send" />
      </section>
    );
  }
  // A test token is valued by the mainnet asset its reviewed CoinGecko ID names, such as "bonk" for DEMO-BONK.
  const tokens = sendableTokens().map(({ symbol, name, decimals, isTestToken, marketId }) => ({
    symbol,
    name,
    decimals,
    isTestToken,
    referenceName: marketId ? marketId.toUpperCase() : null,
  }));
  return (
    <>
      <SignInStatus viewer={viewer} returnTo="/send" />
      <Composer tokens={tokens} demoControls={demoControlsOn()} />
    </>
  );
}
