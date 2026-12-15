import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BN, Program } from "@anchor-lang/core";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SystemProgram, type TransactionInstruction } from "@solana/web3.js";
import idl from "../../../../../idl/meme_drops.json";
import {
  associatedTokenAddress,
  claimAndPassInstruction,
  claimInstruction,
  createDropInstruction,
  dropAddress,
  refundExpiredInstruction,
} from "./instructions";

const program = new Program(idl as never, { connection: new Connection("http://127.0.0.1:1") } as never);
const programId = new PublicKey(idl.address);
const mint = Keypair.generate().publicKey;
const dropId = Uint8Array.from({ length: 16 }, (_, i) => i * 3);

function sameInstruction(actual: TransactionInstruction, expected: TransactionInstruction): void {
  assert.ok(actual.programId.equals(expected.programId));
  assert.deepEqual(
    actual.keys.map((key) => [key.pubkey.toBase58(), key.isSigner, key.isWritable]),
    expected.keys.map((key) => [key.pubkey.toBase58(), key.isSigner, key.isWritable]),
  );
  assert.deepEqual(Buffer.from(actual.data), Buffer.from(expected.data));
}

describe("addresses", () => {
  it("derives the gift PDA from its id", () => {
    const [expected] = PublicKey.findProgramAddressSync([Buffer.from("drop"), Buffer.from(dropId)], programId);
    assert.ok(dropAddress(programId, dropId).equals(expected));
  });

  it("derives associated token accounts like spl-token, including for a PDA owner", () => {
    const wallet = Keypair.generate().publicKey;
    const pda = dropAddress(programId, dropId);
    assert.ok(associatedTokenAddress(mint, wallet).equals(getAssociatedTokenAddressSync(mint, wallet, true, TOKEN_PROGRAM_ID)));
    assert.ok(associatedTokenAddress(mint, pda).equals(getAssociatedTokenAddressSync(mint, pda, true, TOKEN_PROGRAM_ID)));
  });
});

describe("createDropInstruction", () => {
  it("matches the instruction the Anchor client builds", async () => {
    const funder = Keypair.generate().publicKey;
    const approver = Keypair.generate().publicKey;
    const commitment = Uint8Array.from({ length: 32 }, (_, i) => 255 - i);
    const drop = dropAddress(programId, dropId);

    const expected = await program.methods
      .createDrop({
        dropId: [...dropId],
        shareUnits: new BN("1000000000000"),
        slotCount: 1,
        expiresAt: new BN(1_800_000_000),
        rosterCommitment: [...commitment],
      })
      .accountsStrict({
        funder,
        approver,
        mint,
        funderToken: getAssociatedTokenAddressSync(mint, funder, true),
        drop,
        vault: getAssociatedTokenAddressSync(mint, drop, true),
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();

    const actual = createDropInstruction({
      programId,
      funder,
      approver,
      mint,
      dropId,
      shareUnits: 1_000_000_000_000n,
      slotCount: 1,
      expiresAt: 1_800_000_000n,
      rosterCommitment: commitment,
    });
    sameInstruction(actual, expected);
  });
});

describe("claimInstruction", () => {
  it("matches the instruction the Anchor client builds", async () => {
    const payer = Keypair.generate().publicKey;
    const recipient = Keypair.generate().publicKey;
    const approver = Keypair.generate().publicKey;
    const drop = dropAddress(programId, dropId);

    const expected = await program.methods
      .claim(0)
      .accountsStrict({
        payer,
        recipient,
        approver,
        mint,
        drop,
        vault: getAssociatedTokenAddressSync(mint, drop, true),
        recipientToken: getAssociatedTokenAddressSync(mint, recipient, true),
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();

    sameInstruction(claimInstruction({ programId, payer, recipient, approver, mint, dropId, slot: 0 }), expected);
  });

  it("marks the payer writable and the approver a signer when the approver also pays", () => {
    const approver = Keypair.generate().publicKey;
    const instruction = claimInstruction({ programId, payer: approver, recipient: Keypair.generate().publicKey, approver, mint, dropId, slot: 0 });
    assert.equal(instruction.keys[0].isWritable, true);
    assert.equal(instruction.keys[2].isSigner, true);
  });
});

describe("claimAndPassInstruction", () => {
  const childDropId = Uint8Array.from({ length: 16 }, (_, i) => 200 - i);
  const commitment = Uint8Array.from({ length: 32 }, (_, i) => i * 7);

  it("matches the instruction the Anchor client builds", async () => {
    const payer = Keypair.generate().publicKey;
    const recipient = Keypair.generate().publicKey;
    const approver = Keypair.generate().publicKey;
    const parent = dropAddress(programId, dropId);
    const child = dropAddress(programId, childDropId);

    const expected = await program.methods
      .claimAndPass({
        slot: 0,
        keepUnits: new BN("600000000000"),
        childDropId: [...childDropId],
        childExpiresAt: new BN(1_800_604_800),
        childRosterCommitment: [...commitment],
      })
      .accountsStrict({
        payer,
        recipient,
        approver,
        mint,
        parent,
        parentVault: getAssociatedTokenAddressSync(mint, parent, true),
        recipientToken: getAssociatedTokenAddressSync(mint, recipient, true),
        child,
        childVault: getAssociatedTokenAddressSync(mint, child, true),
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();

    const actual = claimAndPassInstruction({
      programId,
      payer,
      recipient,
      approver,
      mint,
      parentDropId: dropId,
      slot: 0,
      keepUnits: 600_000_000_000n,
      childDropId,
      childExpiresAt: 1_800_604_800n,
      childRosterCommitment: commitment,
    });
    sameInstruction(actual, expected);
  });

  it("lets the approver pay, keeping it a writable signer", () => {
    const approver = Keypair.generate().publicKey;
    const instruction = claimAndPassInstruction({
      programId,
      payer: approver,
      recipient: Keypair.generate().publicKey,
      approver,
      mint,
      parentDropId: dropId,
      slot: 0,
      keepUnits: 1n,
      childDropId,
      childExpiresAt: 1_800_604_800n,
      childRosterCommitment: commitment,
    });
    assert.equal(instruction.keys[0].isWritable && instruction.keys[0].isSigner, true);
    assert.equal(instruction.keys[2].isSigner, true);
  });
});

describe("refundExpiredInstruction", () => {
  it("matches the instruction the Anchor client builds", async () => {
    const caller = Keypair.generate().publicKey;
    const funder = Keypair.generate().publicKey;
    const drop = dropAddress(programId, dropId);

    const expected = await program.methods
      .refundExpired()
      .accountsStrict({
        caller,
        mint,
        drop,
        vault: getAssociatedTokenAddressSync(mint, drop, true),
        funder,
        funderToken: getAssociatedTokenAddressSync(mint, funder, true),
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();

    sameInstruction(refundExpiredInstruction({ programId, caller, mint, dropId, funder }), expected);
  });
});
