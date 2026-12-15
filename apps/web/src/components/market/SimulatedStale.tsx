"use client";

import { useId } from "react";
import { WarningIcon } from "./icons";
import { FOCUS_RING, HINT } from "./styles";

export interface SimulatedStaleControlProps {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}

/**
 * Demo-only checkbox that asks the server to treat its cached price as stale. Render it only when the server
 * reports demo controls are on (MARKET_DEMO_CONTROLS=1); the server ignores the request otherwise.
 */
export function SimulatedStaleControl({ checked, onChange }: SimulatedStaleControlProps) {
  const id = useId();
  return (
    <fieldset className="rounded-2xl border-2 border-dashed border-foreground/40 p-4">
      <legend className="px-1 text-sm font-semibold tracking-wide uppercase">Demo controls</legend>
      <div className="flex items-start gap-3">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          aria-describedby={`${id}-hint`}
          className={`size-6 shrink-0 accent-foreground ${FOCUS_RING}`}
        />
        <div className="flex flex-col gap-1">
          <label htmlFor={id} className="text-sm font-medium">
            Simulate a stale price
          </label>
          <p id={`${id}-hint`} className={HINT}>
            Shows how the page behaves when the price is too old. It never makes an extra price fetch, and real
            prices are unchanged.
          </p>
        </div>
      </div>
    </fieldset>
  );
}

/** A plain label that the price on screen is marked stale on purpose. */
export function SimulatedBanner() {
  return (
    <p className="flex items-center gap-2 rounded-xl border-2 border-dashed border-foreground/60 p-3 text-sm">
      <WarningIcon />
      <span>
        <strong className="font-semibold tracking-wide uppercase">Simulated</strong>: this stale state is a demo.
        The price and its times are real and unchanged.
      </span>
    </p>
  );
}
