import { createHash } from "node:crypto";

/**
 * The roster commitment stored on a gift. It binds the gift, the slot, the share and the recipient's
 * stable account, salted with a secret random value per gift so the public chain does not reveal who
 * the gift is for. The salt and the mapping stay in the database.
 *
 * A one-person gift commits to its single entry directly. Token Rain (M6) commits to a tree of them.
 */

const DOMAIN = "meme-drops:roster:v1";
const PROVIDER_ID = /^[1-9][0-9]{0,19}$/;

export interface GuestEntry {
  readonly dropId: Uint8Array;
  readonly slot: number;
  readonly shareUnits: bigint;
  readonly salt: Uint8Array;
  readonly provider: "github";
  readonly providerUserId: string;
}

export function singleGuestCommitment(entry: GuestEntry): Uint8Array {
  if (entry.dropId.length !== 16) throw new RangeError("The drop id must be 16 bytes.");
  if (entry.salt.length !== 32) throw new RangeError("The salt must be 32 bytes.");
  if (!Number.isInteger(entry.slot) || entry.slot < 0 || entry.slot > 99) throw new RangeError("The slot must be 0 to 99.");
  if (entry.shareUnits <= 0n || entry.shareUnits >= 2n ** 64n) throw new RangeError("The share must fit in a u64 and be positive.");
  if (!PROVIDER_ID.test(entry.providerUserId)) throw new RangeError("The account id must be a positive decimal number.");

  const units = Buffer.alloc(8);
  units.writeBigUInt64LE(entry.shareUnits);
  const identity = Buffer.from(`${entry.provider}:${entry.providerUserId}`, "utf8");
  const identityLength = Buffer.alloc(2);
  identityLength.writeUInt16LE(identity.length);

  return new Uint8Array(
    createHash("sha256")
      .update(DOMAIN, "utf8")
      .update(entry.dropId)
      .update(Uint8Array.of(entry.slot))
      .update(units)
      .update(entry.salt)
      .update(identityLength)
      .update(identity)
      .digest(),
  );
}
