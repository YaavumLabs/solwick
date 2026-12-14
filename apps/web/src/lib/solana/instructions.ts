import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { encodeClaim, encodeCreateDrop } from "./codec";

/**
 * The program's instructions, built by hand from the IDL so the server needs no Anchor runtime. The
 * tests compare every account and byte with what the Anchor client builds.
 */

export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

const DROP_SEED = Buffer.from("drop", "utf8");

/** The gift account: a PDA of the program, seeded with "drop" and the 16-byte gift id. */
export function dropAddress(programId: PublicKey, dropId: Uint8Array): PublicKey {
  return PublicKey.findProgramAddressSync([DROP_SEED, Buffer.from(dropId)], programId)[0];
}

/** The associated token account for `owner`, which may itself be a PDA (as the vault's owner is). */
export function associatedTokenAddress(mint: PublicKey, owner: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()], ASSOCIATED_TOKEN_PROGRAM_ID)[0];
}

const meta = (pubkey: PublicKey, isSigner: boolean, isWritable: boolean) => ({ pubkey, isSigner, isWritable });

export interface CreateDropInstructionArgs {
  readonly programId: PublicKey;
  readonly funder: PublicKey;
  readonly approver: PublicKey;
  readonly mint: PublicKey;
  readonly dropId: Uint8Array;
  readonly shareUnits: bigint;
  readonly slotCount: number;
  readonly expiresAt: bigint;
  readonly rosterCommitment: Uint8Array;
}

export function createDropInstruction(args: CreateDropInstructionArgs): TransactionInstruction {
  const drop = dropAddress(args.programId, args.dropId);
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      meta(args.funder, true, true),
      meta(args.approver, false, false),
      meta(args.mint, false, false),
      meta(associatedTokenAddress(args.mint, args.funder), false, true),
      meta(drop, false, true),
      meta(associatedTokenAddress(args.mint, drop), false, true),
      meta(TOKEN_PROGRAM_ID, false, false),
      meta(ASSOCIATED_TOKEN_PROGRAM_ID, false, false),
      meta(SystemProgram.programId, false, false),
    ],
    data: Buffer.from(
      encodeCreateDrop({
        dropId: args.dropId,
        shareUnits: args.shareUnits,
        slotCount: args.slotCount,
        expiresAt: args.expiresAt,
        rosterCommitment: args.rosterCommitment,
      }),
    ),
  });
}

export interface ClaimInstructionArgs {
  readonly programId: PublicKey;
  /** Pays the fee and any new token account's rent. The server's approver, so recipients need no SOL. */
  readonly payer: PublicKey;
  readonly recipient: PublicKey;
  readonly approver: PublicKey;
  readonly mint: PublicKey;
  readonly dropId: Uint8Array;
  readonly slot: number;
}

export function claimInstruction(args: ClaimInstructionArgs): TransactionInstruction {
  const drop = dropAddress(args.programId, args.dropId);
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      meta(args.payer, true, true),
      meta(args.recipient, true, false),
      meta(args.approver, true, false),
      meta(args.mint, false, false),
      meta(drop, false, true),
      meta(associatedTokenAddress(args.mint, drop), false, true),
      meta(associatedTokenAddress(args.mint, args.recipient), false, true),
      meta(TOKEN_PROGRAM_ID, false, false),
      meta(ASSOCIATED_TOKEN_PROGRAM_ID, false, false),
      meta(SystemProgram.programId, false, false),
    ],
    data: Buffer.from(encodeClaim(args.slot)),
  });
}
