import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CAPTION_MAX_LENGTH, validateDraft, type SendableToken } from "./compose";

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
