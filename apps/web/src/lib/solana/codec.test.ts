import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BN, BorshCoder } from "@anchor-lang/core";
import { Keypair, PublicKey } from "@solana/web3.js";
import idl from "../../../../../idl/meme_drops.json";
import {
  MAX_DEPTH,
  MEME_DROP_ACCOUNT_SIZE,
  decodeMemeDrop,
  encodeClaim,
  encodeClaimAndPass,
  encodeCreateDrop,
  encodeRefundExpired,
  isSlotClaimed,
} from "./codec";

const anchor = new BorshCoder(idl as never);
const bytes = (length: number, fill: number) => Uint8Array.from({ length }, (_, i) => (fill + i) % 256);

describe("encodeCreateDrop", () => {
  it("matches the Anchor coder byte for byte", () => {
    const args = {
      dropId: bytes(16, 7),
      shareUnits: 1_000_000_000_000n,
      slotCount: 1,
      expiresAt: 1_800_000_000n,
      rosterCommitment: bytes(32, 99),
    };

    const expected = anchor.instruction.encode("create_drop", {
      args: {
        drop_id: [...args.dropId],
        share_units: new BN(args.shareUnits.toString()),
        slot_count: args.slotCount,
        expires_at: new BN(args.expiresAt.toString()),
        roster_commitment: [...args.rosterCommitment],
      },
    });

    assert.deepEqual(Buffer.from(encodeCreateDrop(args)), Buffer.from(expected));
  });

  it("refuses a zero share, a bad slot count and wrong-length ids", () => {
    const base = { dropId: bytes(16, 1), shareUnits: 1n, slotCount: 1, expiresAt: 1n, rosterCommitment: bytes(32, 1) };
    assert.throws(() => encodeCreateDrop({ ...base, shareUnits: 0n }), RangeError);
    assert.throws(() => encodeCreateDrop({ ...base, shareUnits: 2n ** 64n }), RangeError);
    assert.throws(() => encodeCreateDrop({ ...base, slotCount: 0 }), RangeError);
    assert.throws(() => encodeCreateDrop({ ...base, slotCount: 101 }), RangeError);
    assert.throws(() => encodeCreateDrop({ ...base, dropId: bytes(15, 1) }), RangeError);
    assert.throws(() => encodeCreateDrop({ ...base, rosterCommitment: bytes(31, 1) }), RangeError);
  });
});

describe("encodeClaim", () => {
  it("matches the Anchor coder", () => {
    const expected = anchor.instruction.encode("claim", { slot: 3 });
    assert.deepEqual(Buffer.from(encodeClaim(3)), Buffer.from(expected));
  });

  it("refuses a slot outside 0 to 99", () => {
    assert.throws(() => encodeClaim(-1), RangeError);
    assert.throws(() => encodeClaim(100), RangeError);
    assert.throws(() => encodeClaim(1.5), RangeError);
  });
});

describe("encodeClaimAndPass", () => {
  const args = {
    slot: 0,
    keepUnits: 600_000_000_000n,
    childDropId: bytes(16, 21),
    childExpiresAt: 1_800_604_800n,
    childRosterCommitment: bytes(32, 200),
  };

  it("matches the Anchor coder byte for byte", () => {
    const expected = anchor.instruction.encode("claim_and_pass", {
      args: {
        slot: args.slot,
        keep_units: new BN(args.keepUnits.toString()),
        child_drop_id: [...args.childDropId],
        child_expires_at: new BN(args.childExpiresAt.toString()),
        child_roster_commitment: [...args.childRosterCommitment],
      },
    });
    assert.deepEqual(Buffer.from(encodeClaimAndPass(args)), Buffer.from(expected));
  });

  it("encodes keeping nothing, which passes the whole share on", () => {
    const expected = anchor.instruction.encode("claim_and_pass", {
      args: {
        slot: 7,
        keep_units: new BN(0),
        child_drop_id: [...args.childDropId],
        child_expires_at: new BN(-1),
        child_roster_commitment: [...args.childRosterCommitment],
      },
    });
    assert.deepEqual(Buffer.from(encodeClaimAndPass({ ...args, slot: 7, keepUnits: 0n, childExpiresAt: -1n })), Buffer.from(expected));
  });

  it("refuses values the program could not read", () => {
    assert.throws(() => encodeClaimAndPass({ ...args, slot: 100 }), RangeError);
    assert.throws(() => encodeClaimAndPass({ ...args, keepUnits: -1n }), RangeError);
    assert.throws(() => encodeClaimAndPass({ ...args, keepUnits: 2n ** 64n }), RangeError);
    assert.throws(() => encodeClaimAndPass({ ...args, childDropId: bytes(17, 1) }), RangeError);
    assert.throws(() => encodeClaimAndPass({ ...args, childRosterCommitment: bytes(16, 1) }), RangeError);
    assert.throws(() => encodeClaimAndPass({ ...args, childExpiresAt: 2n ** 63n }), RangeError);
  });
});

describe("encodeRefundExpired", () => {
  it("matches the Anchor coder", () => {
    assert.deepEqual(Buffer.from(encodeRefundExpired()), Buffer.from(anchor.instruction.encode("refund_expired", {})));
  });
});

describe("program constants", () => {
  it("caps passing a gift on at the program's MAX_DEPTH", () => {
    const constant = (idl as { constants: { name: string; value: string }[] }).constants.find((entry) => entry.name === "MAX_DEPTH");
    assert.equal(MAX_DEPTH, Number(constant?.value));
  });
});

describe("decodeMemeDrop", () => {
  const mint = Keypair.generate().publicKey;
  const funder = Keypair.generate().publicKey;
  const approver = Keypair.generate().publicKey;

  async function encodedAccount(overrides: Record<string, unknown> = {}): Promise<Buffer> {
    return anchor.accounts.encode("MemeDrop", {
      drop_id: [...bytes(16, 3)],
      bump: 254,
      mint,
      funder,
      approver,
      parent: PublicKey.default,
      depth: 0,
      share_units: new BN("18446744073709551615"),
      slot_count: 1,
      claimed_count: 1,
      claimed_bitmap: new BN(1),
      created_at: new BN(1_700_000_000),
      expires_at: new BN(1_700_604_800),
      roster_commitment: [...bytes(32, 40)],
      refunded: false,
      kept_units: new BN(5),
      passed_units: new BN(6),
      refunded_units: new BN(7),
      ...overrides,
    });
  }

  it("reads every field an Anchor-encoded account holds", async () => {
    const data = await encodedAccount();
    assert.equal(data.length, MEME_DROP_ACCOUNT_SIZE);

    const drop = decodeMemeDrop(data);
    assert.deepEqual(drop.dropId, bytes(16, 3));
    assert.equal(drop.bump, 254);
    assert.ok(drop.mint.equals(mint));
    assert.ok(drop.funder.equals(funder));
    assert.ok(drop.approver.equals(approver));
    assert.ok(drop.parent.equals(PublicKey.default));
    assert.equal(drop.depth, 0);
    assert.equal(drop.shareUnits, 2n ** 64n - 1n);
    assert.equal(drop.slotCount, 1);
    assert.equal(drop.claimedCount, 1);
    assert.equal(drop.claimedBitmap, 1n);
    assert.equal(drop.createdAt, 1_700_000_000n);
    assert.equal(drop.expiresAt, 1_700_604_800n);
    assert.deepEqual(drop.rosterCommitment, bytes(32, 40));
    assert.equal(drop.refunded, false);
    assert.equal(drop.keptUnits, 5n);
    assert.equal(drop.passedUnits, 6n);
    assert.equal(drop.refundedUnits, 7n);
  });

  it("reads a negative timestamp and a high bitmap bit", async () => {
    const drop = decodeMemeDrop(
      await encodedAccount({ expires_at: new BN(-5), claimed_bitmap: new BN(1).shln(99), refunded: true }),
    );
    assert.equal(drop.expiresAt, -5n);
    assert.equal(drop.claimedBitmap, 1n << 99n);
    assert.equal(drop.refunded, true);
    assert.equal(isSlotClaimed(drop, 99), true);
    assert.equal(isSlotClaimed(drop, 0), false);
  });

  it("refuses data that is not a MemeDrop account", async () => {
    const data = await encodedAccount();
    const wrongDiscriminator = Buffer.from(data);
    wrongDiscriminator[0] ^= 0xff;
    assert.throws(() => decodeMemeDrop(wrongDiscriminator), /not a gift account/);
    assert.throws(() => decodeMemeDrop(data.subarray(0, 100)), /not a gift account/);
  });
});
