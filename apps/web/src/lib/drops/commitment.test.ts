import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rosterCommitment, singleGuestCommitment } from "./commitment";

const base = {
  dropId: Uint8Array.from({ length: 16 }, (_, i) => i),
  slot: 0,
  shareUnits: 1_000_000n,
  salt: Uint8Array.from({ length: 32 }, (_, i) => 200 - i),
  provider: "github" as const,
  providerUserId: "583231",
};

describe("singleGuestCommitment", () => {
  it("is a 32-byte hash that is the same for the same inputs", () => {
    const commitment = singleGuestCommitment(base);
    assert.equal(commitment.length, 32);
    assert.deepEqual(singleGuestCommitment({ ...base }), commitment);
  });

  it("changes when any committed field changes", () => {
    const reference = Buffer.from(singleGuestCommitment(base)).toString("hex");
    const variants = [
      { ...base, dropId: Uint8Array.from({ length: 16 }, (_, i) => i + 1) },
      { ...base, slot: 1 },
      { ...base, shareUnits: 1_000_001n },
      { ...base, salt: new Uint8Array(32) },
      { ...base, providerUserId: "583232" },
    ];
    for (const variant of variants) {
      assert.notEqual(Buffer.from(singleGuestCommitment(variant)).toString("hex"), reference);
    }
  });

  it("separates the id from the provider so ids cannot be shifted between fields", () => {
    const a = singleGuestCommitment({ ...base, providerUserId: "12" });
    const b = singleGuestCommitment({ ...base, providerUserId: "1" });
    assert.notDeepEqual(a, b);
  });

  it("refuses malformed inputs", () => {
    assert.throws(() => singleGuestCommitment({ ...base, dropId: new Uint8Array(15) }), RangeError);
    assert.throws(() => singleGuestCommitment({ ...base, salt: new Uint8Array(31) }), RangeError);
    assert.throws(() => singleGuestCommitment({ ...base, slot: 100 }), RangeError);
    assert.throws(() => singleGuestCommitment({ ...base, shareUnits: 0n }), RangeError);
    assert.throws(() => singleGuestCommitment({ ...base, providerUserId: "abc" }), RangeError);
  });
});

describe("rosterCommitment", () => {
  const guest = (slot: number, providerUserId: string) => ({
    ...base,
    slot,
    providerUserId,
    salt: Uint8Array.from({ length: 32 }, (_, i) => (i + slot * 7) % 256),
  });
  const four = [guest(0, "101"), guest(1, "202"), guest(2, "303"), guest(3, "404")];
  const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

  it("is the single guest's own commitment for a one-person gift", () => {
    assert.deepEqual(rosterCommitment([base]), singleGuestCommitment(base));
  });

  it("is one 32-byte hash over the whole roster, in slot order", () => {
    const commitment = rosterCommitment(four);
    assert.equal(commitment.length, 32);
    assert.deepEqual(rosterCommitment(four.map((entry) => ({ ...entry }))), commitment);
    assert.notEqual(hex(commitment), hex(singleGuestCommitment(four[0])));
  });

  it("changes when any guest, the order or the roster size changes", () => {
    const reference = hex(rosterCommitment(four));
    const swapped = [guest(0, "202"), guest(1, "101"), guest(2, "303"), guest(3, "404")];
    const variants = [swapped, four.slice(0, 3), [...four.slice(0, 3), guest(3, "405")], four.map((entry) => ({ ...entry, shareUnits: 2n }))];
    for (const variant of variants) assert.notEqual(hex(rosterCommitment(variant)), reference);
  });

  it("refuses an empty roster, gaps or reordering in the slots, and a repeated account", () => {
    assert.throws(() => rosterCommitment([]), RangeError);
    assert.throws(() => rosterCommitment([guest(0, "101"), guest(2, "303")]), RangeError);
    assert.throws(() => rosterCommitment([guest(1, "202"), guest(0, "101")]), RangeError);
    assert.throws(() => rosterCommitment([guest(0, "101"), guest(1, "101")]), RangeError);
  });

  it("refuses entries that disagree on the gift or the share", () => {
    assert.throws(() => rosterCommitment([guest(0, "101"), { ...guest(1, "202"), shareUnits: 2n }]), RangeError);
    assert.throws(() => rosterCommitment([guest(0, "101"), { ...guest(1, "202"), dropId: new Uint8Array(16) }]), RangeError);
  });
});
