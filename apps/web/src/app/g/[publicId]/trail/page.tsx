import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { DevnetLabel } from "@/components/meme-card";
import { SignInButton } from "@/components/sign-in-status";
import { getTrailView, parseShareParam, type TrailPerson, type TrailStep, type TrailStepStatus, type TrailView } from "@/lib/drops/trail";
import { getDatabase } from "@/lib/server/deps";
import { settlePendingTransactions } from "@/lib/server/settle";
import { currentViewer } from "@/lib/server/viewer";

export const metadata: Metadata = { title: "Follow the meme · Meme Drops", robots: { index: false } };

/**
 * Follow the meme: where the original gift went, step by step. Private to the people in the trail;
 * each sees their own neighbours by name and everyone else as "Someone".
 */
export default function TrailPage({ params, searchParams }: PageProps<"/g/[publicId]/trail">) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-5 py-10">
      <DevnetLabel />
      <Suspense fallback={<p className="text-foreground/70">Loading the trail…</p>}>
        <Trail params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Trail({ params, searchParams }: { params: Promise<{ publicId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { publicId } = await params;
  const share = parseShareParam((await searchParams).share);
  const viewer = await currentViewer();
  if (!viewer) {
    return (
      <Section title="Follow the meme">
        <span className="mb-3 block">The trail is private to the people in it. Sign in with GitHub to see it.</span>
        <SignInButton returnTo={`/g/${publicId}/trail`} label="Sign in with GitHub" />
      </Section>
    );
  }
  // Records any pass that confirmed after its sender left. It reads the chain, never sends.
  await settlePendingTransactions(publicId);
  const trail = await getTrailView(getDatabase(), publicId, viewer, new Date(), { share });
  if (trail === null) notFound();
  if (trail === "private") return <Section title="This trail is private">Only the people in this trail can follow it.</Section>;
  return <TrailBody trail={trail} publicId={publicId} />;
}

function TrailBody({ trail, publicId }: { trail: TrailView; publicId: string }) {
  const { totals, symbol } = trail;
  return (
    <>
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Follow the meme</h1>
        <p className="text-sm text-foreground/70">
          {trail.share
            ? `This follows guest ${trail.share.position}'s share of a Token Rain for ${trail.share.guestCount}: ${totals.funded.display} ${symbol}, sent once.`
            : `${totals.funded.display} ${symbol} were sent once.`}{" "}
          Every step below moves part of that same amount; passing it on adds nothing new.
        </p>
        {trail.share && trail.share.others.length > 0 ? (
          <nav aria-label="Other guests' shares" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {trail.share.others.map((position) => (
              <Link key={position} href={`/g/${publicId}/trail?share=${position}`} className="underline underline-offset-4">
                Follow guest {position}&apos;s share
              </Link>
            ))}
          </nav>
        ) : null}
      </header>

      <ol className="flex flex-col gap-3">
        {trail.steps.map((step) => (
          <li key={step.position} className="flex flex-col gap-1 rounded-2xl border border-foreground/10 p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-foreground/60">
              Step {step.position} · {STATUS_LABEL[step.status]}
            </p>
            <p className="break-words font-medium">&ldquo;{step.caption}&rdquo;</p>
            <p className="text-sm text-foreground/80">{describeStep(step, symbol)}</p>
            {step.publicId ? (
              <Link href={`/g/${step.publicId}`} className="self-start text-sm underline underline-offset-4">
                Open this gift
              </Link>
            ) : null}
          </li>
        ))}
      </ol>

      <section aria-labelledby="totals" className="flex flex-col gap-2 rounded-2xl bg-foreground/5 p-4">
        <h2 id="totals" className="font-semibold">
          Where the {totals.funded.display} {symbol} went
        </h2>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
          <Total label="Funded" amount={totals.funded.display} symbol={symbol} />
          <Total label="Kept" amount={totals.kept.display} symbol={symbol} />
          <Total label="Passed on along the way" amount={totals.passed.display} symbol={symbol} />
          <Total label="Waiting to be claimed" amount={totals.waiting.display} symbol={symbol} />
          {totals.expired.units !== "0" ? <Total label="Expired, refundable" amount={totals.expired.display} symbol={symbol} /> : null}
          {totals.refunded.units !== "0" ? <Total label="Refunded to whoever sent it" amount={totals.refunded.display} symbol={symbol} /> : null}
        </dl>
        <p className="text-sm">
          {totals.balanced ? "Balanced: what was kept, waiting, expired or refunded adds up to what was funded." : "These numbers do not balance yet. Reload in a minute while the network catches up."}
        </p>
      </section>

      <p className="text-xs text-foreground/60">
        Names are shown only for you and the people right before and after you. Transactions on a public blockchain can still be traced, even when this page hides who
        took part.
      </p>
      <Link href={`/g/${publicId}`} className="self-start text-sm underline underline-offset-4">
        Back to the gift
      </Link>
    </>
  );
}

const STATUS_LABEL: Record<TrailStepStatus, string> = {
  kept: "Kept",
  passed: "Kept some, passed the rest",
  waiting: "Waiting to be claimed",
  expired: "Expired, refundable to whoever sent it",
  refunded: "Expired and refunded to whoever sent it",
};

function personLabel(person: TrailPerson): string {
  if (person.kind === "you") return "You";
  if (person.kind === "person" && person.login) return `@${person.login}`;
  return "Someone";
}

function describeStep(step: TrailStep, symbol: string): string {
  const from = personLabel(step.from);
  const to = step.to.kind === "you" ? "you" : personLabel(step.to);
  const share = `${step.share.display} ${symbol}`;
  switch (step.status) {
    case "passed":
      return `${from} sent ${share} to ${to}, who kept ${step.kept.display} and passed ${step.passed.display} on.`;
    case "kept":
      return `${from} sent ${share} to ${to}, who kept all of it.`;
    case "waiting":
      return `${from} sent ${share} to ${to}. Not claimed yet.`;
    case "expired":
      return `${from} sent ${share} to ${to}. It expired unclaimed and can be refunded to ${from === "You" ? "you" : from}.`;
    case "refunded":
      return `${from} sent ${share} to ${to}. It expired unclaimed, and ${step.refunded.display} ${symbol} went back to ${from === "You" ? "you" : from}.`;
  }
}

function Total({ label, amount, symbol }: { label: string; amount: string; symbol: string }) {
  return (
    <>
      <dt className="text-foreground/70">{label}</dt>
      <dd className="text-right font-mono">
        {amount} {symbol}
      </dd>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-3xl border border-foreground/10 p-5">
      <h1 className="text-lg font-semibold">{title}</h1>
      <div className="text-sm text-foreground/80">{children}</div>
    </section>
  );
}
