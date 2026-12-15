"use client";

import { useEffect, useState } from "react";
import { requestSizingBody, sizingRequestBody, type SizingInput } from "./api";
import { settleSizing, sizingStateFor, type SettledSizing, type SizingState } from "./hook-state";

export { shownView, type SizingState } from "./hook-state";

/**
 * The group sizing preview from `/api/market/sizing`, re-read when the inputs change (after a short pause in
 * typing) and when the price changes, so a live price visibly moves the recommendation.
 */

const DEBOUNCE_MS = 300;

/**
 * @param input  A checked request, or null while the inputs are incomplete.
 * @param priceKey  Changes whenever the price behind the preview changes, such as its retrieval time.
 */
export function useSizingPreview(input: SizingInput | null, priceKey: string): SizingState {
  const body = input === null ? null : sizingRequestBody(input);
  const key = body === null ? null : `${priceKey}|${body}`;
  const [settled, setSettled] = useState<SettledSizing | null>(null);

  useEffect(() => {
    if (body === null || key === null) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void requestSizingBody(body, { signal: controller.signal }).then((result) => {
        if (!controller.signal.aborted) setSettled((previous) => settleSizing(previous, key, result));
      });
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [body, key]);

  return sizingStateFor(key, settled);
}
