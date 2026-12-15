"use client";

import { useEffect, useState } from "react";

/**
 * The value once it has held still for `delayMs`. Live regions use it so a screen reader hears the result
 * once the person stops typing or dragging, not every intermediate value. The first render returns the
 * value at once, so server-rendered markup is unchanged.
 */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}
