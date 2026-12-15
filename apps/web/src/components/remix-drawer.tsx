"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { announce } from "@/components/announcer";
import { useDebouncedValue } from "@/components/use-debounced-value";
import { ApiCallError, describeError, newIdempotencyKey, postJson, signServerTransaction, waitForOperation } from "@/lib/client/api";
import type { OperationView } from "@/lib/drops/operations";
import type { PassPreview, PassSplitView, PreparedPass } from "@/lib/drops/pass";

interface RemixDrawerProps {
  publicId: string;
  caption: string;
  amountDisplay: string;
  symbol: string;
}

type Mode = "percent" | "amount";
type Step = "edit" | "review";
type KeepFields = { keepPercent: number } | { keepAmount: string };

/** What the person reviewed, kept together so that signing sends exactly the request they saw. */
interface Reviewed {
  readonly preview: PassPreview;
  readonly keep: KeepFields;
}

const DEFAULT_KEEP_PERCENT = 50;
const SPLIT_DEBOUNCE_MS = 250;
/** The split is spoken once the slider or amount settles, not after every step. */
const ANNOUNCE_DELAY_MS = 1_000;
const IN_FLIGHT = "We're checking the transfer. You don't need to send again.";

/**
 * "Keep some, pass the rest". The slider (or the exact amount field) asks the server for the split, and
 * only the server's numbers are shown. Review resolves the next person's GitHub account; signing sends one
 * transaction that pays the kept part and creates the new gift. The new link appears only once confirmed.
 */
export function RemixDrawer({ publicId, caption: initialCaption, amountDisplay, symbol }: RemixDrawerProps) {
  const router = useRouter();
  const { publicKey, signTransaction } = useWallet();
  const sliderId = useId();
  const amountId = useId();
  const captionId = useId();
  const recipientId = useId();
  const panelId = useId();
  const walletHintId = useId();

  const [isOpen, setIsOpen] = useState(false);
  const [step, setStep] = useState<Step>("edit");
  const [mode, setMode] = useState<Mode>("percent");
  const [percent, setPercent] = useState(DEFAULT_KEEP_PERCENT);
  const [amountText, setAmountText] = useState("");
  const [split, setSplit] = useState<PassSplitView | null>(null);
  const [isSplitLoading, setIsSplitLoading] = useState(false);
  const [caption, setCaption] = useState(initialCaption);
  const [recipient, setRecipient] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [reviewed, setReviewed] = useState<Reviewed | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sequence = useRef(0);
  // Bumped by every edit, so a review answer that arrives after an edit is dropped instead of shown.
  const reviewTicket = useRef(0);
  // One key per reviewed pass: retrying after closing the wallet reuses the same prepared transaction.
  const idempotencyKey = useRef<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const reviewRef = useRef<HTMLDivElement>(null);
  // Where focus goes after the next render: the heading when the drawer opens, the button when it closes,
  // and the summary when the review appears. Otherwise focus would fall back to the top of the page.
  const pendingFocus = useRef<"heading" | "trigger" | "review" | null>(null);

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    const element = target === "heading" ? headingRef.current : target === "trigger" ? triggerRef.current : reviewRef.current;
    element?.focus();
  });

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const keepFields = (): KeepFields => (mode === "percent" ? { keepPercent: percent } : { keepAmount: amountText.trim() });

  const requestSplit = (fields: KeepFields, delay: number) => {
    if (timer.current) clearTimeout(timer.current);
    const ticket = ++sequence.current;
    setIsSplitLoading(true);
    timer.current = setTimeout(async () => {
      try {
        const result = await postJson<PassSplitView>(`/api/drops/${publicId}/pass/split`, fields);
        if (ticket !== sequence.current) return;
        setSplit(result);
        setErrors((current) => withoutField(current, "keep"));
      } catch (error) {
        if (ticket !== sequence.current) return;
        setSplit(null);
        setErrors((current) => ({ ...current, keep: fieldError(error, "keep") }));
      } finally {
        if (ticket === sequence.current) setIsSplitLoading(false);
      }
    }, delay);
  };

  const backToEdit = () => {
    reviewTicket.current += 1;
    setStep("edit");
    setReviewed(null);
    idempotencyKey.current = null;
  };

  const open = () => {
    pendingFocus.current = "heading";
    setIsOpen(true);
    setMessage(null);
    if (mode === "amount" && amountText.trim() === "") return;
    requestSplit(keepFields(), 0);
  };

  const close = () => {
    pendingFocus.current = "trigger";
    setIsOpen(false);
  };

  const onPercent = (value: number) => {
    setMode("percent");
    setPercent(value);
    backToEdit();
    requestSplit({ keepPercent: value }, SPLIT_DEBOUNCE_MS);
  };

  const onAmount = (value: string) => {
    setMode("amount");
    setAmountText(value);
    backToEdit();
    if (value.trim() === "") {
      sequence.current += 1;
      setSplit(null);
      setIsSplitLoading(false);
      return;
    }
    requestSplit({ keepAmount: value.trim() }, SPLIT_DEBOUNCE_MS);
  };

  const review = async () => {
    const ticket = ++reviewTicket.current;
    const keep = keepFields();
    setIsBusy(true);
    setMessage(null);
    try {
      const result = await postJson<PassPreview>(`/api/drops/${publicId}/pass/preview`, { ...keep, caption, recipient });
      if (ticket !== reviewTicket.current) return;
      setReviewed({ preview: result, keep });
      setSplit(result.split);
      setErrors({});
      idempotencyKey.current = newIdempotencyKey();
      pendingFocus.current = "review";
      setStep("review");
    } catch (error) {
      if (ticket !== reviewTicket.current) return;
      if (error instanceof ApiCallError && error.body.fields) setErrors({ ...error.body.fields });
      setMessage(describeError(error));
    } finally {
      setIsBusy(false);
    }
  };

  const send = async () => {
    if (!publicKey || !signTransaction || !reviewed || !idempotencyKey.current) return;
    const { preview, keep } = reviewed;
    setIsBusy(true);
    setMessage(null);
    try {
      const prepared = await postJson<PreparedPass>(`/api/drops/${publicId}/pass`, {
        ...keep,
        caption: preview.caption,
        recipient: preview.recipient.login,
        wallet: publicKey.toBase58(),
        idempotencyKey: idempotencyKey.current,
      });
      const signed = await signServerTransaction(prepared.transaction, signTransaction);
      setMessage("Waiting for the network to confirm…");
      const submitted = await postJson<OperationView>(`/api/operations/${prepared.operationId}/submit`, { transaction: signed });
      const view = submitted.state === "submitted" || submitted.state === "cosigning" ? await waitForOperation(prepared.operationId) : submitted;
      if (view.state === "confirmed" && view.childPublicId) {
        announce("Passed on. Opening the link for the new gift.");
        router.push(`/drops/${view.childPublicId}`);
        return;
      }
      if (view.state === "failed") {
        idempotencyKey.current = newIdempotencyKey();
        setMessage(view.failureReason ?? "The transfer did not go through. Nothing was sent.");
        return;
      }
      setMessage(IN_FLIGHT);
      router.refresh();
    } catch (error) {
      // A conflict means this request can no longer be used; a later try starts a new one.
      if (error instanceof ApiCallError && error.body.code === "conflict") idempotencyKey.current = newIdempotencyKey();
      setMessage(describeError(error));
    } finally {
      setIsBusy(false);
    }
  };

  const canSign = Boolean(publicKey && signTransaction);
  const preview = reviewed?.preview ?? null;
  const shownPercent = mode === "percent" ? percent : (split?.keepPercent ?? percent);
  const cannotReview = isBusy || isSplitLoading || !split;
  const cannotSend = !canSign || isBusy;
  const splitSpeech = errors.keep ?? (split ? `You keep ${split.keepDisplay} ${split.symbol}. The next person gets ${split.passDisplay} ${split.symbol}.` : "");
  const spokenSplit = useDebouncedValue(isOpen ? splitSpeech : "", ANNOUNCE_DELAY_MS);
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={isOpen}
        aria-controls={isOpen ? panelId : undefined}
        onClick={isOpen ? close : open}
        className="self-start rounded-xl border border-foreground/20 px-5 py-3 font-semibold"
      >
        Keep some, pass the rest
      </button>
      {isOpen ? (
        <section id={panelId} aria-labelledby={`${panelId}-title`} className="flex flex-col gap-4 rounded-2xl border border-foreground/15 p-4">
          <div className="flex items-baseline justify-between gap-3">
            <h3 id={`${panelId}-title`} ref={headingRef} tabIndex={-1} className="font-semibold focus:outline-none">
              Keep some, pass the rest
            </h3>
            <button type="button" onClick={close} className="text-sm underline underline-offset-4">
              Close
            </button>
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor={sliderId} className="text-sm font-medium">
              How much of your {amountDisplay} {symbol} to keep
            </label>
            <input
              id={sliderId}
              type="range"
              min={0}
              max={99}
              step={1}
              value={shownPercent}
              onChange={(event) => onPercent(Number(event.currentTarget.value))}
              aria-valuetext={`Keep ${shownPercent} percent`}
              disabled={isBusy}
              className="w-full accent-foreground"
            />
            <label htmlFor={amountId} className="text-sm">
              Or type the exact amount to keep
            </label>
            <input
              id={amountId}
              inputMode="decimal"
              autoComplete="off"
              value={amountText}
              placeholder={split ? split.keepDisplay : "0"}
              onChange={(event) => onAmount(event.currentTarget.value)}
              aria-invalid={errors.keep ? true : undefined}
              aria-describedby={`${amountId}-split`}
              disabled={isBusy}
              className="rounded-xl border border-foreground/50 bg-transparent px-3 py-2 font-mono text-sm"
            />
            <SplitSummary id={`${amountId}-split`} split={split} isLoading={isSplitLoading} error={errors.keep} />
            <p aria-live="polite" className="sr-only">
              {spokenSplit}
            </p>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={captionId} className="text-sm font-medium">
              Your caption for the next person
            </label>
            <input
              id={captionId}
              value={caption}
              maxLength={120}
              onChange={(event) => {
                setCaption(event.currentTarget.value);
                backToEdit();
              }}
              aria-invalid={errors.caption ? true : undefined}
              aria-describedby={errors.caption ? `${captionId}-error` : undefined}
              disabled={isBusy}
              className="rounded-xl border border-foreground/50 bg-transparent px-3 py-2 text-sm"
            />
            <p id={`${captionId}-error`} aria-live="polite" className="text-sm text-red-700 dark:text-red-300">
              {errors.caption ?? ""}
            </p>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={recipientId} className="text-sm font-medium">
              Pass it to (GitHub username)
            </label>
            <input
              id={recipientId}
              value={recipient}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="username"
              onChange={(event) => {
                setRecipient(event.currentTarget.value);
                backToEdit();
              }}
              aria-invalid={errors.recipient ? true : undefined}
              aria-describedby={errors.recipient ? `${recipientId}-error` : undefined}
              disabled={isBusy}
              className="rounded-xl border border-foreground/50 bg-transparent px-3 py-2 text-sm"
            />
            <p id={`${recipientId}-error`} aria-live="polite" className="text-sm text-red-700 dark:text-red-300">
              {errors.recipient ?? ""}
            </p>
          </div>

          {step === "review" && preview ? (
            <div ref={reviewRef} tabIndex={-1} className="flex flex-col gap-2 rounded-xl bg-foreground/5 p-3 text-sm">
              <p>
                You keep{" "}
                <strong>
                  {preview.split.keepDisplay} {preview.split.symbol}
                </strong>
                .
              </p>
              <p>
                @{preview.recipient.login} gets{" "}
                <strong>
                  {preview.split.passDisplay} {preview.split.symbol}
                </strong>{" "}
                with your caption.
              </p>
              <p className="text-foreground/70">
                If @{preview.recipient.login} does not claim it by {new Date(preview.expiresAt).toUTCString()}, it comes back to the wallet you sign with.
              </p>
              <button
                type="button"
                onClick={cannotSend ? undefined : send}
                aria-disabled={cannotSend || undefined}
                aria-describedby={canSign ? undefined : walletHintId}
                className="mt-1 self-start rounded-xl bg-foreground px-5 py-3 font-semibold text-background aria-disabled:opacity-40"
              >
                {isBusy ? "Passing it on…" : "Sign and pass it on"}
              </button>
              {!canSign ? (
                <p id={walletHintId} className="text-foreground/70">
                  Connect a wallet above first.
                </p>
              ) : null}
            </div>
          ) : (
            <button
              type="button"
              onClick={cannotReview ? undefined : review}
              aria-disabled={cannotReview || undefined}
              className="self-start rounded-xl bg-foreground px-5 py-3 font-semibold text-background aria-disabled:opacity-40"
            >
              {isBusy ? "Checking…" : "Review"}
            </button>
          )}

          <p role="status" aria-live="polite" className="text-sm">
            {message ?? ""}
          </p>
        </section>
      ) : null}
    </>
  );
}

function SplitSummary({ id, split, isLoading, error }: { id: string; split: PassSplitView | null; isLoading: boolean; error?: string }) {
  if (error) {
    return (
      <p id={id} className="text-sm text-red-700 dark:text-red-300">
        {error}
      </p>
    );
  }
  if (!split) {
    return (
      <p id={id} className="text-sm text-foreground/70">
        {isLoading ? "Working out the exact amounts…" : "Enter an amount to keep."}
      </p>
    );
  }
  return (
    <div id={id} className={`grid grid-cols-2 gap-2 text-sm ${isLoading ? "opacity-60" : ""}`}>
      <span className="rounded-lg bg-foreground/5 p-2">
        You keep
        <strong className="block break-all font-mono">
          {split.keepDisplay} {split.symbol}
        </strong>
      </span>
      <span className="rounded-lg bg-foreground/5 p-2">
        Next person gets
        <strong className="block break-all font-mono">
          {split.passDisplay} {split.symbol}
        </strong>
      </span>
    </div>
  );
}

function withoutField(fields: Record<string, string>, name: string): Record<string, string> {
  return Object.fromEntries(Object.entries(fields).filter(([key]) => key !== name));
}

function fieldError(error: unknown, field: string): string {
  if (error instanceof ApiCallError) return error.body.fields?.[field] ?? error.message;
  return describeError(error);
}
