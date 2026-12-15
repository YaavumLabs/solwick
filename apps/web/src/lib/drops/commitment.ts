import { createHash } from "node:crypto";

/**
 * The roster commitment stored on a gift. It binds the gift, the slot, the share and the recipient's
 * stable account, salted with a secret random value per gift so the public chain does not reveal who
 * the gift is for. The salt and the mapping stay in the database.
 *
 * A one-person gift commits to its single entry directly. Token Rain commits to one hash over the ordered
 * roster (scope decision 2); per-guest membership proofs wait until M6.
 */

const DOMAIN = "meme-drops:roster:v1";
const ROSTER_DOMAIN = "meme-drops:roster-list:v1";
const MAX_ROSTER = 100;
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

/**
 * The commitment for a whole guest list: each entry's own commitment, in slot order, hashed together with the
 * roster size. One guest gives exactly `singleGuestCommitment`, so a one-person gift is unchanged. The entries
 * must fill slots 0 to n − 1 in order, for the same gift and share, with no account twice.
 */
export function rosterCommitment(entries: readonly GuestEntry[]): Uint8Array {
  if (entries.length === 0 || entries.length > MAX_ROSTER) throw new RangeError(`A roster has 1 to ${MAX_ROSTER} guests.`);
  const [first] = entries;
  const accounts = new Set<string>();
  entries.forEach((entry, index) => {
    if (entry.slot !== index) throw new RangeError("Roster entries must fill the slots in order, from 0.");
    if (entry.shareUnits !== first.shareUnits) throw new RangeError("Every guest in a roster has the same share.");
    if (Buffer.compare(Buffer.from(entry.dropId), Buffer.from(first.dropId)) !== 0) throw new RangeError("Every roster entry belongs to the same gift.");
    const account = `${entry.provider}:${entry.providerUserId}`;
    if (accounts.has(account)) throw new RangeError("An account can hold only one slot in a roster.");
    accounts.add(account);
  });

  const leaves = entries.map(singleGuestCommitment);
  if (leaves.length === 1) return leaves[0];
  const hash = createHash("sha256").update(ROSTER_DOMAIN, "utf8").update(Uint8Array.of(leaves.length));
  for (const leaf of leaves) hash.update(leaf);
  return new Uint8Array(hash.digest());
}
