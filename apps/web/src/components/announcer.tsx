"use client";

import { useEffect, useState } from "react";

type Listener = (text: string) => void;

const listeners = new Set<Listener>();
/** Long enough for a screen reader to notice the region emptied, so the same message can be spoken twice. */
const RESET_DELAY_MS = 50;

/**
 * Speaks a message through the page-wide live region. Use it for an outcome that also replaces the
 * component reporting it, such as a claim that confirms and refreshes the page: the region lives in the
 * root layout, which a refresh keeps, so the message is still read.
 */
export function announce(text: string): void {
  for (const listener of listeners) listener(text);
}

/** The one polite live region, rendered once in the root layout. */
export function Announcer() {
  const [text, setText] = useState("");
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const listener: Listener = (next) => {
      if (timer) clearTimeout(timer);
      setText("");
      timer = setTimeout(() => setText(next), RESET_DELAY_MS);
    };
    listeners.add(listener);
    return () => {
      if (timer) clearTimeout(timer);
      listeners.delete(listener);
    };
  }, []);
  return (
    <div role="status" aria-live="polite" className="sr-only">
      {text}
    </div>
  );
}
