import Link from "next/link";
import { Suspense } from "react";
import { DevnetLabel } from "@/components/meme-card";
import { SignInStatus } from "@/components/sign-in-status";
import { explorerAddressUrl, network, tokens } from "@/lib/config";
import type { Viewer } from "@/lib/auth/session";
import { EnvError } from "@/lib/server/env";
import { currentViewer } from "@/lib/server/viewer";

const SIGN_IN_MESSAGES: Record<string, string> = {
  flow_missing: "That sign-in was started in another browser. Start again here.",
  flow_expired: "That sign-in expired. Start again.",
  state_mismatch: "That sign-in did not match this browser. Start again.",
  github_denied: "GitHub sign-in was cancelled.",
  github_unavailable: "GitHub could not be reached. Try again in a moment.",
  rate_limited: "Too many sign-in attempts. Wait a minute and try again.",
  unavailable: "Sign-in is not available right now. Try again later.",
};

/**
 * The home page: start a gift, see who is signed in, and check which network, program and tokens
 * this build points at.
 */
export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-8 px-5 py-12">
      <header className="flex flex-col gap-3">
        <DevnetLabel />
        <h1 className="text-3xl font-semibold tracking-tight">Dots Pay · Meme Drops</h1>
        <p className="text-foreground/70">Don&rsquo;t just forward the meme. Forward a piece of the coin.</p>
      </header>

      <section className="flex flex-col gap-4">
        <Link href="/send" className="w-fit rounded-xl bg-foreground px-5 py-3 font-semibold text-background">
          Send a meme
        </Link>
        <Suspense fallback={<p className="text-sm text-foreground/60">Checking sign-in…</p>}>
          <Account searchParams={searchParams} />
        </Suspense>
      </section>

      <section aria-labelledby="setup-heading" className="flex flex-col gap-3">
        <h2 id="setup-heading" className="text-sm font-semibold">
          This build
        </h2>
        <dl className="divide-y divide-foreground/10 rounded-2xl border border-foreground/10">
          <Row label="Network" value="Solana devnet" />
          <Row label="Program" address={network.programId} missing="Not set" />
          {tokens.map((token) => (
            <Row
              key={token.symbol}
              label={token.symbol}
              address={token.mint}
              missing="Not created yet"
              note={`${token.decimals} decimals${token.isTestToken ? ", no market value" : ""}`}
            />
          ))}
        </dl>
      </section>

      <p className="text-sm text-foreground/70">
        Gifts go to one GitHub account and are paid out in full when claimed. Passing part of a gift forward comes next.
      </p>
    </main>
  );
}

async function Account({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const { signin } = await searchParams;
  const problem = typeof signin === "string" && Object.hasOwn(SIGN_IN_MESSAGES, signin) ? SIGN_IN_MESSAGES[signin] : undefined;
  let viewer: Viewer | null;
  try {
    viewer = await currentViewer();
  } catch (error) {
    // Without apps/web/.env.local the setup details above still show; sign-in waits for the config.
    if (error instanceof EnvError) return <p className="text-sm text-foreground/70">Sign-in is not set up on this server yet. See the README.</p>;
    throw error;
  }
  return (
    <>
      {problem ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {problem}
        </p>
      ) : null}
      <SignInStatus viewer={viewer} returnTo="/" />
    </>
  );
}

function Row({
  label,
  value,
  address,
  missing,
  note,
}: {
  label: string;
  value?: string;
  address?: string | null;
  missing?: string;
  note?: string;
}) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3">
      <dt className="text-xs font-medium text-foreground/60">{label}</dt>
      <dd className="min-w-0 text-sm">
        {address ? (
          <a
            href={explorerAddressUrl(address)}
            target="_blank"
            rel="noreferrer"
            className="break-all font-mono underline underline-offset-4"
          >
            {address}<span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : (
          <span>{value ?? missing}</span>
        )}
        {note ? <span className="mt-1 block text-xs text-foreground/60">{note}</span> : null}
      </dd>
    </div>
  );
}
