/**
 * The meme cards a sender can pick from. Each is original artwork drawn in CSS: a background, a big
 * symbol and the caption. Nothing is fetched from another site and nobody uploads an image yet.
 */

export interface MemeTemplate {
  readonly id: string;
  readonly name: string;
  /** Shown large on the card. Empty for the text-only card. */
  readonly symbol: string;
  /** Tailwind classes for the card background and text. */
  readonly cardClass: string;
  /** Describes the art for screen readers; the caption is added to it. */
  readonly description: string;
}

export const MEME_TEMPLATES: readonly MemeTemplate[] = [
  {
    id: "sleepy-keyboard",
    name: "Sleepy keyboard",
    symbol: "🐈⌨️",
    cardClass: "bg-gradient-to-br from-amber-200 to-orange-400 text-stone-900",
    description: "A cat asleep on a keyboard",
  },
  {
    id: "build-green",
    name: "Build is green",
    symbol: "✅",
    cardClass: "bg-gradient-to-br from-emerald-300 to-teal-400 text-emerald-950",
    description: "A big green check mark",
  },
  {
    id: "ship-it",
    name: "Ship it",
    symbol: "🚀",
    cardClass: "bg-gradient-to-br from-indigo-600 to-fuchsia-700 text-white",
    description: "A rocket lifting off",
  },
  {
    id: "text-only",
    name: "Text only",
    symbol: "",
    cardClass: "bg-stone-900 text-stone-50",
    description: "A plain text card",
  },
];

export function findTemplate(id: string): MemeTemplate | undefined {
  return MEME_TEMPLATES.find((template) => template.id === id);
}

/** Alt text for a card when the sender did not write their own. */
export function defaultAltText(template: MemeTemplate, caption: string): string {
  return `${template.description} with the caption: ${caption}`;
}
