import { defaultAltText, findTemplate, MEME_TEMPLATES } from "@/lib/drops/templates";

interface MemeCardProps {
  templateId: string;
  caption: string;
  altText?: string;
  size?: "small" | "large";
}

/** A meme card drawn in CSS. The caption is plain text, so nothing a sender types can run as code. */
export function MemeCard({ templateId, caption, altText, size = "large" }: MemeCardProps) {
  const template = findTemplate(templateId) ?? MEME_TEMPLATES[0];
  const label = altText?.trim() ? altText : defaultAltText(template, caption || "…");
  const large = size === "large";
  return (
    <figure
      role="img"
      aria-label={label}
      className={`flex aspect-square w-full flex-col items-center justify-center overflow-hidden rounded-3xl text-center shadow-sm ${large ? "gap-4 p-6" : "gap-1 p-2"} ${template.cardClass}`}
    >
      {template.symbol ? (
        <span aria-hidden="true" className={large ? "text-7xl" : "text-3xl"}>
          {template.symbol}
        </span>
      ) : null}
      <figcaption
        aria-hidden="true"
        className={`max-w-full break-words font-semibold leading-tight ${large ? "text-2xl" : "text-xs"} ${template.symbol ? "" : large ? "text-3xl" : "text-sm"}`}
      >
        {caption || "Your caption"}
      </figcaption>
    </figure>
  );
}

/** The label every gift screen shows, so nobody mistakes test tokens for real money. */
export function DevnetLabel() {
  return (
    <p className="w-fit rounded-full border border-amber-500/40 bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-100">
      Devnet · Test tokens
    </p>
  );
}
