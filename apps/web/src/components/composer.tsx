"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { AmountMode } from "@/components/market/api";
import { WalletProviders } from "@/components/wallet-provider";
import { signInHref } from "@/components/sign-in-status";
import { ApiCallError, describeError, getJson, newIdempotencyKey, postJson, signServerTransaction, waitForOperation } from "@/lib/client/api";
import type { CreatedDrop, DropPreview } from "@/lib/drops/create";
import type { OperationView } from "@/lib/drops/operations";
import { MEME_TEMPLATES } from "@/lib/drops/templates";
import { EditStep, type DraftArea } from "./composer-edit";
import { ReviewStep } from "./composer-review";
import { emptyDraft, fundRequest, previewRequest, refreshNotice, restoreDraft, type Draft, type DraftRequest, type TokenOption } from "./composer-state";

export type { TokenOption } from "./composer-state";

type Step = "edit" | "review" | "funding";

const DRAFT_KEY = "meme-drops:draft:v1";
/** Gift and operation ids, as the server hands them out; anything else in storage is ignored. */
const SAVED_ID = /^[A-Za-z0-9_-]{22}$/;
const PENDING_KEY = "meme-drops:pending-fund:v1";

/** The server error fields each part of the form answers. */
const AREA_FIELDS: Record<DraftArea, readonly string[]> = {
  caption: ["caption"],
  templateId: ["templateId"],
  altText: ["altText"],
  guests: ["recipient", "recipients"],
  amount: ["amount", "token"],
};

const subscribeNever = () => () => {};

export interface ComposerProps {
  readonly tokens: TokenOption[];
  /** True only when the server set MARKET_DEMO_CONTROLS=1, so the simulated-stale control is shown. */
  readonly demoControls: boolean;
}

/** The composer reads a saved draft from this browser, so it renders only on the client. */
export function Composer(props: ComposerProps) {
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

function readJson(key: string): unknown {
  const saved = window.localStorage.getItem(key);
  if (!saved) return null;
  try {
    return JSON.parse(saved) as unknown;
  } catch {
    window.localStorage.removeItem(key);
    return null;
  }
}

function readPending(): PendingFunding | null {
  const saved = readJson(PENDING_KEY);
  if (saved === null || typeof saved !== "object") return null;
  const { operationId, publicId } = saved as Record<string, unknown>;
  const valid = (value: unknown): value is string => typeof value === "string" && SAVED_ID.test(value);
  return valid(operationId) && valid(publicId) ? { operationId, publicId } : null;
}

function ComposerSteps({ tokens, demoControls }: ComposerProps) {
  const router = useRouter();
  const { publicKey, signTransaction } = useWallet();
  // A funding interrupted by a refresh or a closed tab is picked up again from its operation.
  const [startup] = useState(readPending);
  const [pending, setPending] = useState<PendingFunding | null>(startup);
  const [draft, setDraft] = useState<Draft>(() =>
    restoreDraft(readJson(DRAFT_KEY), emptyDraft(MEME_TEMPLATES[0].id, tokens[0]?.symbol ?? "")),
  );
  const [simulateChecked, setSimulateChecked] = useState(false);
  const [step, setStep] = useState<Step>(startup ? "funding" : "edit");
  const [preview, setPreview] = useState<DropPreview | null>(null);
  // The exact request the review was made from, so funding sends what was reviewed and nothing edited since.
  const [reviewed, setReviewed] = useState<DraftRequest | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(startup ? "Checking a funding you started earlier…" : null);
  const [notice, setNotice] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [isBusy, setIsBusy] = useState(Boolean(startup));
  const [refreshing, setRefreshing] = useState(false);
  // Counts reviews the server refused field by field, so the form can move focus to the first one.
  const [refusedReviews, setRefusedReviews] = useState(0);
  // Kept until the funding is known to have failed, so a retry after a lost response cannot fund twice.
  const fundKey = useRef<string | null>(null);
  // Each step names where focus lands when it opens, so keyboard and screen reader users are not sent back to the top.
  const stepRoot = useRef<HTMLDivElement>(null);
  const shownStep = useRef<Step>(step);

  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    stepRoot.current?.querySelector<HTMLElement>("[data-step-focus]")?.focus();
  }, [step]);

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

  const updateDraft = (next: Draft, area: DraftArea) => {
    setDraft(next);
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify(next));
    if (AREA_FIELDS[area].some((field) => field in errors)) {
      setErrors((current) => Object.fromEntries(Object.entries(current).filter(([field]) => !AREA_FIELDS[area].includes(field))));
    }
  };

  const review = async (mode: AmountMode) => {
    const request = previewRequest(draft, mode, demoControls && simulateChecked);
    setIsBusy(true);
    setErrors({});
    setMessage(null);
    setNotice(null);
    try {
      const result = await postJson<DropPreview>("/api/drops/preview", request);
      setPreview(result);
      setReviewed(request);
      fundKey.current = null;
      setStep("review");
    } catch (error) {
      if (error instanceof ApiCallError && error.body.fields) {
        setErrors({ ...error.body.fields });
        setRefusedReviews((count) => count + 1);
      }
      setMessage(describeError(error));
    } finally {
      setIsBusy(false);
    }
  };

  /** Asks the server again for the reviewed request. A changed amount is shown and said before any signing. */
  const refreshReview = async (reason: string | null = null) => {
    if (!reviewed || !preview) return;
    setIsBusy(true);
    setRefreshing(true);
    setMessage(null);
    // Cleared first, so the same outcome twice is still announced, and a failure never sits beside an old success.
    setNotice(null);
    try {
      const result = await postJson<DropPreview>("/api/drops/preview", reviewed);
      // A new amount is a new request: it must not reuse the key of an attempt for the old amount.
      if (result.units !== preview.units) fundKey.current = null;
      setPreview(result);
      const outcome = refreshNotice(preview, result, result.token.symbol);
      setNotice(reason && result.units !== preview.units ? `${reason} ${outcome}` : outcome);
    } catch (error) {
      setMessage(describeError(error));
    } finally {
      setRefreshing(false);
      setIsBusy(false);
    }
  };

  const checkAgain = async () => {
    if (isBusy || !pending) return;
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
    if (error instanceof ApiCallError && error.body.code === "price_changed") {
      // Nothing was built for signing: the sender reviews the new amount first.
      setStep("review");
      fundKey.current = null;
      return refreshReview("The price moved since your review.");
    }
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
    if (isBusy || !publicKey || !signTransaction || !reviewed || !preview) return;
    setIsBusy(true);
    setMessage(null);
    setNotice(null);
    let created: CreatedDrop | null = null;
    try {
      fundKey.current ??= newIdempotencyKey();
      created = await postJson<CreatedDrop>("/api/drops", fundRequest(reviewed, preview.amountDisplay, publicKey.toBase58(), fundKey.current));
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

  const token = preview ? tokens.find((candidate) => candidate.symbol === preview.token.symbol) : undefined;
  let body;
  if (step === "funding") {
    body = <FundingStep message={message} needsSignIn={needsSignIn} canCheck={!isBusy && Boolean(pending)} isBusy={isBusy} onCheck={() => void checkAgain()} />;
  } else if (step === "review" && preview) {
    body = (
      <ReviewStep
        preview={preview}
        referenceName={token?.referenceName ?? preview.token.symbol}
        isBusy={isBusy}
        refreshing={refreshing}
        canFund={Boolean(publicKey && signTransaction)}
        message={message}
        notice={notice}
        onFund={() => void fund()}
        onEdit={() => {
          setStep("edit");
          setMessage(null);
          setNotice(null);
        }}
        onRefresh={() => void refreshReview()}
      />
    );
  } else {
    body = (
      <EditStep
      tokens={tokens}
      draft={draft}
      onDraftChange={updateDraft}
      errors={errors}
      isBusy={isBusy}
      message={message}
      demoControls={demoControls}
      simulateChecked={simulateChecked}
      onSimulateChange={setSimulateChecked}
      onReview={(mode) => void review(mode)}
      refusedReviews={refusedReviews}
    />
    );
  }
  return (
    <div ref={stepRoot} className="contents">
      {body}
    </div>
  );
}

interface FundingStepProps {
  readonly message: string | null;
  readonly needsSignIn: boolean;
  readonly canCheck: boolean;
  readonly isBusy: boolean;
  readonly onCheck: () => void;
}

/** Waiting on the network. Focus lands on the heading, which carries the current status as its description. */
function FundingStep({ message, needsSignIn, canCheck, isBusy, onCheck }: FundingStepProps) {
  const statusId = useId();
  return (
    <section aria-labelledby={`${statusId}-title`} className="flex flex-col gap-4 rounded-3xl border border-foreground/15 p-6">
      <h2 id={`${statusId}-title`} tabIndex={-1} data-step-focus aria-describedby={statusId} className="text-xl font-semibold focus:outline-none">
        Funding your gift
      </h2>
      {/* Always present while funding, so each new status is announced. */}
      <p id={statusId} role="status" className="text-foreground/75">
        {message}
      </p>
      {needsSignIn ? (
        <a href={signInHref("/send")} className="w-fit rounded-xl bg-foreground px-4 py-2 text-sm font-semibold text-background">
          Sign in with GitHub
        </a>
      ) : (
        <button
          type="button"
          onClick={canCheck ? onCheck : undefined}
          aria-disabled={!canCheck || undefined}
          className="min-h-11 w-fit rounded-xl border border-foreground/30 px-4 py-2 text-sm font-semibold aria-disabled:opacity-40"
        >
          {isBusy ? "Checking…" : "Check again"}
        </button>
      )}
    </section>
  );
}
