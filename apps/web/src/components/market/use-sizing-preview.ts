"use client";

import { useEffect, useState } from "react";
import type { SizingView } from "../../lib/market/handlers";
import { requestSizingBody, sizingRequestBody, type SizingInput } from "./api";

/**
 * The group sizing preview from `/api/market/sizing`, re-read when the inputs change (after a short pause in
 * typing) and when the price changes, so a live price visibly moves the recommendation.
 */

const DEBOUNCE_MS = 300;

export type SizingState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading"; readonly previous: SizingView | null }
  | { readonly kind: "ready"; readonly view: SizingView }
  | { readonly kind: "failed"; readonly code: string; readonly message: string };

/** The preview to keep on screen: the ready one, or the last one while the next loads. */
export function shownView(sizing: SizingState): SizingView | null {
  if (sizing.kind === "ready") return sizing.view;
  if (sizing.kind === "loading") return sizing.previous;
  return null;
}

interface Settled {
  readonly key: string;
  readonly state: SizingState;
  /** The last preview that loaded, kept on screen while the next one loads. */
  readonly lastView: SizingView | null;
}

/**
 * @param input  A checked request, or null while the inputs are incomplete.
 * @param priceKey  Changes whenever the price behind the preview changes, such as its retrieval time.
 */
export function useSizingPreview(input: SizingInput | null, priceKey: string): SizingState {
  const body = input === null ? null : sizingRequestBody(input);
  const key = body === null ? null : `${priceKey}|${body}`;
  const [settled, setSettled] = useState<Settled | null>(null);

  useEffect(() => {
    if (body === null || key === null) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const result = await requestSizingBody(body, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setSettled((previous) => ({
        key,
        state: result.ok
          ? { kind: "ready", view: result.data }
          : { kind: "failed", code: result.code, message: result.message },
        lastView: result.ok ? result.data : (previous?.lastView ?? null),
      }));
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [body, key]);

  if (key === null) return { kind: "idle" };
  if (settled?.key === key) return settled.state;
  return { kind: "loading", previous: settled?.lastView ?? null };
}
