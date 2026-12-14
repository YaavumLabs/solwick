import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { singleGuestCommitment } from "./commitment";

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
