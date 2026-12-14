"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { DevnetLabel, MemeCard } from "@/components/meme-card";
import { WalletButton, WalletProviders } from "@/components/wallet-provider";
import { signInHref } from "@/components/sign-in-status";
import { ApiCallError, describeError, getJson, newIdempotencyKey, postJson, signServerTransaction, waitForOperation } from "@/lib/client/api";
import type { CreatedDrop, DropPreview } from "@/lib/drops/create";
import type { OperationView } from "@/lib/drops/operations";
import { CAPTION_MAX_LENGTH } from "@/lib/drops/compose";
import { MEME_TEMPLATES } from "@/lib/drops/templates";

export interface TokenOption {
  symbol: string;
  name: string;
  decimals: number;
  isTestToken: boolean;
}

interface Draft {
  caption: string;
  templateId: string;
  altText: string;
  recipient: string;
  amount: string;
  token: string;
}

type Step = "edit" | "review" | "funding";

const DRAFT_KEY = "meme-drops:draft:v1";
const PENDING_KEY = "meme-drops:pending-fund:v1";

const subscribeNever = () => () => {};

/** The composer reads a saved draft from this browser, so it renders only on the client. */
export function Composer(props: { tokens: TokenOption[] }) {
  const isClient = useSyncExternalStore(subscribeNever, () => true, () => false);
  if (!isClient) return <p className="text-foreground/70">Loading the composer…</p>;
  return (
    <WalletProviders>
      <ComposerSteps {...props} />
    </WalletProviders>
  );
}

interface PendingFunding {
  operationId: string;
  publicId: string;
}

function readJson<T>(key: string): T | null {
  const saved = window.localStorage.getItem(key);
  if (!saved) return null;
  try {
    return JSON.parse(saved) as T;
  } catch {
    window.localStorage.removeItem(key);
    return null;
  }
}

function ComposerSteps({ tokens }: { tokens: TokenOption[] }) {
  const router = useRouter();
  const { publicKey, signTransaction } = useWallet();
  // A funding interrupted by a refresh or a closed tab is picked up again from its operation.
  const [startup] = useState(() => readJson<PendingFunding>(PENDING_KEY));
  const [pending, setPending] = useState<PendingFunding | null>(startup);
  const [draft, setDraft] = useState<Draft>(() => ({
    caption: "",
    templateId: MEME_TEMPLATES[0].id,
    altText: "",
    recipient: "",
    amount: "",
    token: tokens[0]?.symbol ?? "",
    ...readJson<Partial<Draft>>(DRAFT_KEY),
  }));
  const [step, setStep] = useState<Step>(startup ? "funding" : "edit");
  const [preview, setPreview] = useState<DropPreview | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(startup ? "Checking a funding you started earlier…" : null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [isBusy, setIsBusy] = useState(Boolean(startup));
  // Kept until the funding is known to have failed, so a retry after a lost response cannot fund twice.
  const fundKey = useRef<string | null>(null);

  const remember = (next: PendingFunding | null) => {
    setPending(next);
    if (next) window.localStorage.setItem(PENDING_KEY, JSON.stringify(next));
    else window.localStorage.removeItem(PENDING_KEY);
  };

  /** Back to the review (or the form, after a reload) with a fresh request for the next attempt. */
  const startOver = (text: string) => {
    remember(null);
    fundKey.current = null;
    setStep(preview ? "review" : "edit");
    setMessage(text);
  };

  const finishFunding = (view: OperationView, publicId: string) => {
    if (view.state === "confirmed") {
      remember(null);
      window.localStorage.removeItem(DRAFT_KEY);
      router.push(`/drops/${publicId}`);
      return;
    }
    if (view.state === "failed") return startOver(view.failureReason ?? "The funding did not go through. Try again.");
    if (view.state === "prepared") return startOver("The funding was not sent. Review it and try again.");
    setStep("funding");
    setMessage("Still waiting for the network to confirm. Check again in a moment, or come back to this page later.");
  };

  /** A failed check leaves the funding remembered; only a request the server does not know is dropped. */
  const checkFailed = (error: unknown) => {
    if (error instanceof ApiCallError && error.status === 404) return startOver("That funding was not found. Start again.");
    if (error instanceof ApiCallError && error.status === 401) {
      setNeedsSignIn(true);
      setMessage("Your sign-in expired. Sign in again to check on this funding.");
      return;
    }
    setMessage("The funding could not be checked just now. Check again in a moment.");
  };

  useEffect(() => {
    if (!startup) return;
    waitForOperation(startup.operationId)
      .then((view) => finishFunding(view, startup.publicId), checkFailed)
      .finally(() => setIsBusy(false));
    // Runs once, for the funding found when the page opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startup]);

  const update = (field: keyof Draft, value: string) => {
    const next = { ...draft, [field]: value };
    setDraft(next);
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify(next));
  };

  const review = async () => {
    setIsBusy(true);
    setErrors({});
    setMessage(null);
    try {
      const result = await postJson<DropPreview>("/api/drops/preview", draft);
      setPreview(result);
      fundKey.current = null;
      setStep("review");
    } catch (error) {
      if (error instanceof ApiCallError && error.body.fields) setErrors({ ...error.body.fields });
      setMessage(describeError(error));
    } finally {
      setIsBusy(false);
    }
  };

  const checkAgain = async () => {
    if (!pending) return;
    setIsBusy(true);
    try {
      finishFunding(await waitForOperation(pending.operationId, 3), pending.publicId);
    } catch (error) {
      checkFailed(error);
    } finally {
      setIsBusy(false);
    }
  };

  /** After an error mid-funding, finds out what actually happened before offering a new attempt. */
  const recoverFunding = async (error: unknown, created: CreatedDrop | null) => {
    if (error instanceof ApiCallError && error.body.code === "conflict") return startOver(describeError(error));
    if (!created) {
      // Nothing was handed out, or the response was lost: retrying with the same key returns the same gift.
      setStep("review");
      setMessage(describeError(error));
      return;
    }
    try {
      const view = await getJson<OperationView>(`/api/operations/${encodeURIComponent(created.operationId)}`);
      if (view.state === "prepared") return startOver(describeError(error));
      finishFunding(view, created.publicId);
    } catch (checkError) {
      setStep("funding");
      checkFailed(checkError);
    }
  };

  const fund = async () => {
    if (!publicKey || !signTransaction) return;
    setIsBusy(true);
    setMessage(null);
    let created: CreatedDrop | null = null;
    try {
      fundKey.current ??= newIdempotencyKey();
      created = await postJson<CreatedDrop>("/api/drops", { ...draft, wallet: publicKey.toBase58(), idempotencyKey: fundKey.current });
      const signed = await signServerTransaction(created.transaction, signTransaction);
      remember({ operationId: created.operationId, publicId: created.publicId });
      setStep("funding");
      setMessage("Waiting for the network to confirm…");
      const submitted = await postJson<OperationView>(`/api/operations/${created.operationId}/submit`, { transaction: signed });
      const view = submitted.state === "submitted" ? await waitForOperation(created.operationId) : submitted;
      finishFunding(view, created.publicId);
    } catch (error) {
      await recoverFunding(error, created);
    } finally {
      setIsBusy(false);
    }
  };

  if (step === "funding") {
    return (
      <section aria-live="polite" className="flex flex-col gap-4 rounded-3xl border border-foreground/10 p-6">
        <h2 className="text-xl font-semibold">Funding your gift</h2>
        <p className="text-foreground/70">{message}</p>
        {needsSignIn ? (
          <a href={signInHref("/send")} className="w-fit rounded-xl bg-foreground px-4 py-2 text-sm font-semibold text-background">
            Sign in with GitHub
          </a>
        ) : (
          <button type="button" onClick={checkAgain} disabled={isBusy || !pending} className="w-fit rounded-xl border border-foreground/20 px-4 py-2 text-sm font-semibold disabled:opacity-40">
            {isBusy ? "Checking…" : "Check again"}
          </button>
        )}
      </section>
    );
  }

  if (step === "review" && preview) {
    return (
      <section className="flex flex-col gap-5">
        <DevnetLabel />
        <MemeCard templateId={preview.templateId} caption={preview.caption} altText={preview.altText} />
        <dl className="divide-y divide-foreground/10 rounded-2xl border border-foreground/10 text-sm">
          <ReviewRow label="To" value={`@${preview.recipient.login} on GitHub`} />
          <ReviewRow label="Amount" value={`${preview.amountDisplay} ${preview.token.symbol}`} note={preview.token.isTestToken ? "Devnet test token with no market value" : undefined} />
          <ReviewRow label="Claimable until" value={new Date(preview.expiresAt).toLocaleString()} />
        </dl>
        <p className="text-sm text-foreground/70">
          Only @{preview.recipient.login} can claim it, after signing in with that GitHub account. The link stays private until the gift is funded.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <WalletButton />
          <button type="button" onClick={fund} disabled={!publicKey || !signTransaction || isBusy} className="rounded-xl bg-foreground px-5 py-3 font-semibold text-background disabled:opacity-40">
            {isBusy ? "Waiting for wallet…" : "Fund gift"}
          </button>
          <button type="button" onClick={() => setStep("edit")} disabled={isBusy} className="text-sm underline underline-offset-4">
            Edit
          </button>
        </div>
        {message ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {message}
          </p>
        ) : null}
      </section>
    );
  }

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void review();
      }}
    >
      <MemeCard templateId={draft.templateId} caption={draft.caption} altText={draft.altText} />
      <Field label="Caption" error={errors.caption} hint={`${[...draft.caption].length}/${CAPTION_MAX_LENGTH}`}>
        <textarea value={draft.caption} onChange={(event) => update("caption", event.target.value)} maxLength={CAPTION_MAX_LENGTH * 2} rows={2} className={inputClass} required />
      </Field>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium">Card</legend>
        <div className="grid grid-cols-4 gap-2">
          {MEME_TEMPLATES.map((template) => (
            <label key={template.id} className={`cursor-pointer rounded-2xl border-2 p-1 ${draft.templateId === template.id ? "border-foreground" : "border-transparent"}`}>
              <input type="radio" name="template" value={template.id} checked={draft.templateId === template.id} onChange={() => update("templateId", template.id)} className="sr-only" />
              <MemeCard templateId={template.id} caption={template.name} size="small" />
            </label>
          ))}
        </div>
        {errors.templateId ? <p className="text-sm text-red-700 dark:text-red-300">{errors.templateId}</p> : null}
      </fieldset>
      <Field label="Image description (optional)" error={errors.altText} hint="Read aloud by screen readers">
        <input value={draft.altText} onChange={(event) => update("altText", event.target.value)} className={inputClass} />
      </Field>
      <Field label="Recipient's GitHub" error={errors.recipient} hint="A username or profile link">
        <input value={draft.recipient} onChange={(event) => update("recipient", event.target.value)} placeholder="octocat" autoComplete="off" className={inputClass} required />
      </Field>
      <Field label="Amount" error={errors.amount ?? errors.token}>
        <div className="flex gap-2">
          <input value={draft.amount} onChange={(event) => update("amount", event.target.value)} inputMode="decimal" placeholder="10" className={`${inputClass} flex-1`} required />
          <select value={draft.token} onChange={(event) => update("token", event.target.value)} className={inputClass} aria-label="Token">
            {tokens.map((token) => (
              <option key={token.symbol} value={token.symbol}>
                {token.symbol}
              </option>
            ))}
          </select>
        </div>
      </Field>
      <button type="submit" disabled={isBusy} className="rounded-xl bg-foreground px-5 py-3 font-semibold text-background disabled:opacity-40">
        {isBusy ? "Checking…" : "Review"}
      </button>
      {message ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {message}
        </p>
      ) : null}
    </form>
  );
}

const inputClass = "rounded-xl border border-foreground/15 bg-transparent px-3 py-2";

function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="flex justify-between text-sm font-medium">
        {label}
        {hint ? <span className="font-normal text-foreground/60">{hint}</span> : null}
      </span>
      {children}
      {error ? <span className="text-sm text-red-700 dark:text-red-300">{error}</span> : null}
    </label>
  );
}

function ReviewRow({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3">
      <dt className="text-xs font-medium text-foreground/60">{label}</dt>
      <dd>
        {value}
        {note ? <span className="mt-1 block text-xs text-foreground/60">{note}</span> : null}
      </dd>
    </div>
  );
}

