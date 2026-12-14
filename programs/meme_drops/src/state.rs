use anchor_lang::prelude::*;

use crate::{constants::*, error::DropError};

/// One funded gift. Its tokens sit in a vault only this account can sign for, split into equal
/// shares called slots. Each slot pays out once, to whoever the approver confirms it is for.
///
/// A gift is either a root, funded from someone's wallet, or a child, funded out of a parent's
/// slot when its recipient kept part and passed the rest on.
#[account]
#[derive(InitSpace)]
pub struct MemeDrop {
    /// Random ID chosen by the creator. Part of this account's address.
    pub drop_id: [u8; 16],
    pub bump: u8,
    /// The only token this gift holds.
    pub mint: Pubkey,
    /// Who funded the gift. What is left at expiry goes back to this wallet and nowhere else.
    pub funder: Pubkey,
    /// The identity service key. Every claim needs its signature, given only after it has
    /// verified who the slot is for and which wallet they chose.
    pub approver: Pubkey,
    /// The gift this one was passed on from, or the default key for a root.
    pub parent: Pubkey,
    /// How many times the tokens were passed on before reaching this gift. A root is 0.
    pub depth: u8,
    /// Units each slot pays.
    pub share_units: u64,
    pub slot_count: u8,
    pub claimed_count: u8,
    /// Bit `i` is set once slot `i` has paid out.
    pub claimed_bitmap: u128,
    pub created_at: i64,
    /// Claims are allowed strictly before this time, refunds at or after it.
    pub expires_at: i64,
    /// Hash committing to who each slot is for. The mapping itself stays off chain.
    pub roster_commitment: [u8; 32],
    /// True once the unclaimed remainder has gone back to the funder.
    pub refunded: bool,
    /// Units paid straight to recipients.
    pub kept_units: u64,
    /// Units moved into child gifts.
    pub passed_units: u64,
    /// Units returned to the funder.
    pub refunded_units: u64,
}

impl MemeDrop {
    /// Everything the gift was funded with.
    pub fn deposited_units(&self) -> Result<u64> {
        total_units(self.share_units, self.slot_count)
    }

    /// Units for slots nobody has claimed yet.
    pub fn unclaimed_units(&self) -> Result<u64> {
        total_units(self.share_units, self.slot_count - self.claimed_count)
    }

    /// Units the vault still owes someone: unclaimed slots, until they are refunded.
    pub fn outstanding_units(&self) -> Result<u64> {
        if self.refunded {
            Ok(0)
        } else {
            self.unclaimed_units()
        }
    }

    /// Uses up one slot and returns the units it pays. Fails once the gift has expired, so a claim
    /// can never race a refund.
    pub fn consume_slot(&mut self, slot: u8, now: i64) -> Result<u64> {
        require!(now < self.expires_at, DropError::DropExpired);
        require!(!self.refunded, DropError::AlreadyRefunded);
        require!(slot < self.slot_count, DropError::SlotOutOfRange);
        let bit = 1u128 << slot;
        require!(self.claimed_bitmap & bit == 0, DropError::SlotAlreadyClaimed);
        self.claimed_bitmap |= bit;
        self.claimed_count += 1;
        Ok(self.share_units)
    }
}

/// `share_units` times `slots`, refusing an amount that does not fit.
pub fn total_units(share_units: u64, slots: u8) -> Result<u64> {
    share_units
        .checked_mul(slots as u64)
        .ok_or_else(|| error!(DropError::AmountOverflow))
}

/// A gift must stay claimable for at least a minute and at most 30 days.
pub fn validate_expiry(now: i64, expires_at: i64) -> Result<()> {
    let lifetime = expires_at.checked_sub(now).ok_or(DropError::InvalidExpiry)?;
    require!(
        (MIN_EXPIRY_SECONDS..=MAX_EXPIRY_SECONDS).contains(&lifetime),
        DropError::InvalidExpiry
    );
    Ok(())
}
