import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addGuest,
  emptyDraft,
  fundRequest,
  guestCount,
  guestInError,
  guestListNotice,
  previewRequest,
  refreshNotice,
  removeGuest,
  restoreDraft,
  setGiftKind,
  setGuest,
  toCalculatorFields,
  withCalculatorFields,
  type Draft,
} from "./composer-state";

const base = emptyDraft("doge", "DEMO-BONK");
const rain = (guests: string[], overrides: Partial<Draft> = {}): Draft => ({ ...base, kind: "rain", guests, ...overrides });

describe("restoreDraft", () => {
  it("starts from the defaults when nothing usable was saved", () => {
    assert.deepEqual(restoreDraft(null, base), base);
    assert.deepEqual(restoreDraft("not an object", base), base);
    assert.deepEqual(restoreDraft([1, 2], base), base);
  });

  it("keeps each saved field of the right type and drops the rest", () => {
    const saved = { caption: "gm", templateId: 7, kind: "rain", guests: ["ann", 5, "bob"], amountMode: "usd", amountUsd: "5", minimum: "1", extra: "x" };
    const draft = restoreDraft(saved, base);
    assert.equal(draft.caption, "gm");
    assert.equal(draft.templateId, "doge");
    assert.equal(draft.kind, "rain");
    assert.deepEqual(draft.guests, ["ann", "bob"]);
    assert.equal(draft.amountMode, "usd");
    assert.equal(draft.amountUsd, "5");
    assert.equal(draft.minimum, "1");
    assert.equal("extra" in draft, false);
  });

  it("refuses unknown kinds and modes, and caps the guest list at four", () => {
    const draft = restoreDraft({ kind: "party", amountMode: "eur", guests: ["a", "b", "c", "d", "e"] }, base);
    assert.equal(draft.kind, "single");
    assert.equal(draft.amountMode, "tokens");
    assert.deepEqual(draft.guests, ["a", "b", "c", "d"]);
  });

  it("keeps the recipient of a draft saved before guest lists", () => {
    const draft = restoreDraft({ recipient: "octocat", amount: "10" }, base);
    assert.deepEqual(draft.guests, ["octocat"]);
    assert.equal(draft.amount, "10");
  });
});

describe("guest list edits", () => {
  it("adds guests up to four and never removes the last row", () => {
    let draft = rain(["ann"]);
    draft = addGuest(addGuest(addGuest(addGuest(draft))));
    assert.equal(draft.guests.length, 4);
    assert.deepEqual(removeGuest(rain(["ann"]), 0).guests, [""]);
    assert.deepEqual(removeGuest(rain(["ann", "bob", "cat"]), 1).guests, ["ann", "cat"]);
  });

  it("edits one row without touching the draft it came from", () => {
    const draft = rain(["ann", "bob"]);
    const next = setGuest(draft, 1, "cat");
    assert.deepEqual(next.guests, ["ann", "cat"]);
    assert.deepEqual(draft.guests, ["ann", "bob"]);
    assert.equal(setGuest(draft, 9, "x"), draft);
  });

  it("opens a second row when switching to Token Rain, and keeps the list when switching back", () => {
    const single = { ...base, guests: ["ann"] };
    const toRain = setGiftKind(single, "rain");
    assert.deepEqual(toRain.guests, ["ann", ""]);
    const back = setGiftKind(toRain, "single");
    assert.equal(back.kind, "single");
    assert.deepEqual(back.guests, ["ann", ""]);
  });

  it("counts the guests that will be sent", () => {
    assert.equal(guestCount({ ...base, guests: ["ann", "bob"] }), 1, "a one-person gift has one guest");
    assert.equal(guestCount(rain(["ann", " ", "cat"])), 2);
    assert.equal(guestCount(rain(["", ""])), 1, "never zero, so the share preview can still run");
  });
});

describe("requests", () => {
  it("sends a one-person gift with its single recipient and an exact token budget", () => {
    const draft = { ...base, caption: "gm", guests: ["ann", "ignored"], amount: "10", amountUsd: "5" };
    assert.deepEqual(previewRequest(draft, "tokens", false), {
      caption: "gm",
      templateId: "doge",
      altText: "",
      token: "DEMO-BONK",
      recipient: "ann",
      amountMode: "tokens",
      amount: "10",
    });
  });

  it("sends a guest list without blank rows, a USD budget in the mode in use, and the demo flag", () => {
    const draft = rain([" ann ", "", "bob"], { amountMode: "usd", amount: "10", amountUsd: "5" });
    const request = previewRequest(draft, "usd", true);
    assert.deepEqual(request.recipients, ["ann", "bob"]);
    assert.equal(request.amountMode, "usd");
    assert.equal(request.amountUsd, "5");
    assert.equal("amount" in request, false);
    assert.equal(request.simulate, "stale");
  });

  it("falls back to tokens when USD entry is off", () => {
    const request = previewRequest(rain(["ann", "bob"], { amountMode: "usd", amount: "10", amountUsd: "5" }), "tokens", false);
    assert.equal(request.amountMode, "tokens");
    assert.equal(request.amount, "10");
    assert.equal("amountUsd" in request, false);
  });

  it("funds the request that was reviewed, with the exact amount the review showed", () => {
    const reviewed = previewRequest(rain(["ann", "bob"], { amountMode: "usd", amountUsd: "5" }), "usd", false);
    const fund = fundRequest(reviewed, "2673796.79144", "wallet-address", "key-1");
    assert.equal(fund.amount, "2673796.79144");
    assert.equal(fund.amountUsd, "5");
    assert.equal(fund.wallet, "wallet-address");
    assert.equal(fund.idempotencyKey, "key-1");
    assert.equal("amount" in reviewed, false, "the reviewed request is left as it was");
  });
});

describe("the sizing calculator fields", () => {
  it("maps the draft to the calculator and back", () => {
    const draft = rain(["ann", "bob", "cat"], { amountMode: "usd", amount: "10", amountUsd: "5", minimum: "1" });
    const fields = toCalculatorFields(draft);
    assert.deepEqual(fields, { mode: "usd", tokens: "10", usd: "5", guests: "3", minimum: "1" });
    const next = withCalculatorFields(draft, { ...fields, usd: "7.5", minimum: "2", guests: "1" });
    assert.equal(next.amountUsd, "7.5");
    assert.equal(next.minimum, "2");
    assert.deepEqual(next.guests, draft.guests, "the guest list is never changed from the calculator");
  });
});

describe("notices", () => {
  it("asks the sender to remove guests rather than removing them", () => {
    assert.equal(
      guestListNotice(4, 2),
      "Your budget covers 2 guests at your minimum. Remove 2 guests from the list to get down to 2.",
    );
    assert.equal(guestListNotice(2, 1), "Your budget covers 1 guest at your minimum. Remove 1 guest from the list to get down to 1.");
    assert.equal(guestListNotice(2, 2), "Your guest list already fits your budget.");
  });

  it("says whether a refreshed price changed the amount to fund", () => {
    assert.equal(
      refreshNotice({ units: "100", amountDisplay: "0.001" }, { units: "100", amountDisplay: "0.001" }, "DEMO-BONK"),
      "Price refreshed. The amount is unchanged: 0.001 DEMO-BONK.",
    );
    assert.equal(
      refreshNotice({ units: "100", amountDisplay: "0.001" }, { units: "90", amountDisplay: "0.0009" }, "DEMO-BONK"),
      "The price moved. Your budget now buys 0.0009 DEMO-BONK, not 0.001. Check the new amount before funding.",
    );
  });
});

describe("guestInError", () => {
  it("finds the row an error names, ignoring case and a leading @", () => {
    const guests = ["ann", "@Bob", "cat"];
    assert.equal(guestInError("@bob: No GitHub account has that username.", guests), 1);
    assert.equal(guestInError("@CAT: That is an organization.", guests), 2);
  });

  it("names no row for an error about the list as a whole, an unknown login or no error", () => {
    const guests = ["ann", "bob"];
    assert.equal(guestInError("Token Rain takes at most 4 guests.", guests), null);
    assert.equal(guestInError("@dan: No GitHub account has that username.", guests), null);
    assert.equal(guestInError(null, guests), null);
  });
});
