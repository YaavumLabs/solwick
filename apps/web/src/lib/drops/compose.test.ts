import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CAPTION_MAX_LENGTH, MAX_RAIN_GUESTS, validateDraft, type SendableToken } from "./compose";

const tokens: SendableToken[] = [
  { symbol: "DEMO-BONK", name: "Demo BONK", mint: "CTZ3NABq38pWkjMBLE5N7jaMqfBy5AfKVjapXLGv1FQA", decimals: 5, isTestToken: true },
  { symbol: "NOT-READY", name: "Not ready", mint: null, decimals: 6, isTestToken: true },
];

const valid = {
  caption: "  Me waiting for   the build to pass ",
  templateId: "sleepy-keyboard",
  altText: "",
  recipient: "https://github.com/octocat",
  amount: "10000000",
  token: "DEMO-BONK",
};

describe("validateDraft", () => {
  it("normalizes a valid draft into exact units and a login", () => {
    const result = validateDraft(valid, tokens);
    assert.ok(result.ok);
    assert.equal(result.draft.caption, "Me waiting for the build to pass");
    assert.equal(result.draft.templateId, "sleepy-keyboard");
    assert.equal(result.draft.recipientLogin, "octocat");
    assert.equal(result.draft.units, 1_000_000_000_000n);
    assert.equal(result.draft.token.mint, tokens[0].mint);
    assert.match(result.draft.altText, /Me waiting for the build to pass/);
  });

  it("keeps an alt text the sender wrote", () => {
    const result = validateDraft({ ...valid, altText: " A cat asleep on a keyboard " }, tokens);
    assert.ok(result.ok);
    assert.equal(result.draft.altText, "A cat asleep on a keyboard");
  });

  it("accepts a text-only meme", () => {
    const result = validateDraft({ ...valid, templateId: "text-only" }, tokens);
    assert.ok(result.ok);
  });

  it("reports every invalid field at once", () => {
    const result = validateDraft(
      { caption: "", templateId: "nope", altText: "x".repeat(201), recipient: "not a login!", amount: "0", token: "BONK" },
      tokens,
    );
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.deepEqual(Object.keys(result.errors).sort(), ["altText", "amount", "caption", "recipient", "templateId", "token"]);
  });

  it("refuses a caption that is too long or carries control or direction-override characters", () => {
    for (const caption of ["x".repeat(CAPTION_MAX_LENGTH + 1), "hi\u0000there", "evil‮txt.exe", "​"]) {
      const result = validateDraft({ ...valid, caption }, tokens);
      assert.equal(result.ok, false, `for ${JSON.stringify(caption)}`);
    }
  });

  it("allows emoji built with joiners", () => {
    const result = validateDraft({ ...valid, caption: "Family 👨‍👩‍👧 approves ❤️" }, tokens);
    assert.ok(result.ok);
  });

  it("counts length in characters, not UTF-16 units", () => {
    const result = validateDraft({ ...valid, caption: "😀".repeat(CAPTION_MAX_LENGTH) }, tokens);
    assert.ok(result.ok);
  });

  it("refuses an amount with too many decimals or a token without a mint", () => {
    assert.equal(validateDraft({ ...valid, amount: "1.000001" }, tokens).ok, false);
    assert.equal(validateDraft({ ...valid, token: "NOT-READY" }, tokens).ok, false);
  });

  it("refuses input that is not an object or has the wrong field types", () => {
    assert.equal(validateDraft(null, tokens).ok, false);
    assert.equal(validateDraft("caption", tokens).ok, false);
    assert.equal(validateDraft({ ...valid, amount: 10 }, tokens).ok, false);
    assert.equal(validateDraft({ ...valid, caption: ["a"] }, tokens).ok, false);
  });
});

describe("validateDraft guest lists (Token Rain)", () => {
  const rain = (recipients: unknown) => ({ ...valid, recipient: undefined, recipients });

  it("accepts one to four GitHub accounts, in the order given", () => {
    const result = validateDraft(rain(["octocat", "https://github.com/Hubot", "@monalisa", "defunkt"]), tokens);
    assert.ok(result.ok);
    assert.deepEqual(result.draft.recipientLogins, ["octocat", "Hubot", "monalisa", "defunkt"]);
    assert.equal(result.draft.recipientLogin, "octocat", "the first guest, for one-person callers");
    assert.equal(MAX_RAIN_GUESTS, 4);
  });

  it("treats a single recipient field as a guest list of one", () => {
    const result = validateDraft(valid, tokens);
    assert.ok(result.ok);
    assert.deepEqual(result.draft.recipientLogins, ["octocat"]);
  });

  it("refuses an empty list, more than four guests and anything that is not a list of logins", () => {
    for (const recipients of [[], ["a", "b", "c", "d", "e"], "octocat", [42], ["not a login!"], null]) {
      const result = validateDraft(rain(recipients), tokens);
      assert.equal(result.ok, false, `for ${JSON.stringify(recipients)}`);
      if (!result.ok) assert.ok(result.errors.recipients ?? result.errors.recipient);
    }
  });

  it("refuses the same account twice, whatever the case or form", () => {
    const result = validateDraft(rain(["octocat", "https://github.com/OctoCat"]), tokens);
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.errors.recipients ?? "", /more than once/);
  });
});

describe("validateDraft budgets", () => {
  it("defaults to an exact token amount", () => {
    const result = validateDraft(valid, tokens);
    assert.ok(result.ok);
    assert.equal(result.draft.amountMode, "tokens");
    assert.equal(result.draft.amountUsd, null);
  });

  it("accepts a USD budget in dollars and cents, with no token amount yet", () => {
    const result = validateDraft({ ...valid, amountMode: "usd", amount: undefined, amountUsd: "5.25" }, tokens);
    assert.ok(result.ok);
    assert.equal(result.draft.amountMode, "usd");
    assert.deepEqual(result.draft.amountUsd, { units: 525n, scale: 2 });
    assert.equal(result.draft.units, null);
  });

  it("keeps the reviewed token amount sent with a USD budget, so funding can check it", () => {
    const result = validateDraft({ ...valid, amountMode: "usd", amountUsd: "5", amount: "2673796.79144" }, tokens);
    assert.ok(result.ok);
    assert.equal(result.draft.units, 267_379_679_144n);
  });

  it("refuses a malformed, zero or oversized USD budget and an unknown mode", () => {
    for (const amountUsd of ["", "0", "1.234", "$5", "1e3", "1000001", 5]) {
      const result = validateDraft({ ...valid, amountMode: "usd", amountUsd }, tokens);
      assert.equal(result.ok, false, `for ${JSON.stringify(amountUsd)}`);
      if (!result.ok) assert.ok(result.errors.amount);
    }
    assert.equal(validateDraft({ ...valid, amountMode: "euros" }, tokens).ok, false);
  });
});
