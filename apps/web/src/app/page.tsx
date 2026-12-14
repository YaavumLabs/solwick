import { explorerAddressUrl, network, tokens } from "@/lib/config";

/**
 * The setup status page for the first milestone. It shows which network, program and tokens this
 * build points at. The send and claim screens replace it in the next milestones.
 */
export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-8 px-5 py-12">
      <header className="flex flex-col gap-3">
        <p className="w-fit rounded-full border border-foreground/15 px-3 py-1 text-xs font-semibold">
          Devnet · Test tokens
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">Dots Pay · Meme Drops</h1>
        <p className="text-foreground/70">Don&rsquo;t just forward the meme. Forward a piece of the coin.</p>
      </header>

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
        Sending, claiming and passing a gift forward are not built yet. This page only confirms the setup.
      </p>
    </main>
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
            {address}
          </a>
        ) : (
          <span>{value ?? missing}</span>
        )}
        {note ? <span className="mt-1 block text-xs text-foreground/60">{note}</span> : null}
      </dd>
    </div>
  );
}
