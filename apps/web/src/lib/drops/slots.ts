import type { Viewer } from "../auth/session";
import type { DropRecord, GuestSlotRecord } from "../db/drop-store";

/**
 * Which guest slot a signed-in account owns. The server always picks the slot from the account's stable
 * numeric ID; a slot number sent by the browser is never used. Null when the account is not on the roster.
 */
export function selectSlot(drop: Pick<DropRecord, "slots">, viewer: Pick<Viewer, "provider" | "providerUserId">): GuestSlotRecord | null {
  return drop.slots.find((slot) => slot.provider === viewer.provider && slot.providerUserId === viewer.providerUserId) ?? null;
}

/** How many of the gift's slots have been claimed. */
export function claimedCount(drop: Pick<DropRecord, "slots">): number {
  return drop.slots.filter((slot) => slot.status === "claimed").length;
}
