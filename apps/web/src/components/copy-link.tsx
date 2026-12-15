"use client";

import { useState } from "react";

/** The share link with a copy button. */
export function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setFailed(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    } catch {
      setCopied(false);
      setFailed(true);
    }
  };
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <input
        readOnly
        value={url}
        aria-label="Gift link"
        onFocus={(event) => event.currentTarget.select()}
        className="min-w-0 flex-1 rounded-xl border border-foreground/50 bg-transparent px-3 py-2 font-mono text-sm"
      />
      <button type="button" onClick={copy} className="rounded-xl bg-foreground px-4 py-2 text-sm font-semibold text-background">
        {copied ? "Copied" : "Copy link"}
      </button>
      <span role="status" className={failed ? "text-sm text-red-700 sm:self-center dark:text-red-300" : "sr-only"}>
        {failed ? "Could not copy. Select the link and copy it." : copied ? "Link copied" : ""}
      </span>
    </div>
  );
}
