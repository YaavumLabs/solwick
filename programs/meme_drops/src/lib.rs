//! Meme Drops: a token gift addressed to a social account.
//!
//! A sender locks tokens in a gift. Each share of it pays out once, to a wallet its recipient
//! chooses, after an identity service has confirmed who that recipient is. A recipient can keep
//! their whole share, or keep part and pass the rest on as a new gift for someone else. Whatever
//! nobody claims by the deadline goes back to whoever funded that gift.

pub mod constants;
pub mod error;
pub mod events;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use events::*;
pub use instructions::*;
pub use state::*;

declare_id!("2kfSWENGNzpoo27HvWaX7RGovC4Kb5xGhrXir39PHyzd");

#[program]
pub mod meme_drops {
    use super::*;

    /// Creates a gift and deposits `share_units * slot_count` into its vault.
    pub fn create_drop(ctx: Context<CreateDrop>, args: CreateDropArgs) -> Result<()> {
        instructions::create_drop::create_drop_handler(ctx, args)
    }

    /// Pays one slot's whole share to the recipient.
    pub fn claim(ctx: Context<Claim>, slot: u8) -> Result<()> {
        instructions::claim::claim_handler(ctx, slot)
    }

    /// Pays part of a slot's share to the recipient and funds a child gift with the rest.
    pub fn claim_and_pass(ctx: Context<ClaimAndPass>, args: ClaimAndPassArgs) -> Result<()> {
        instructions::claim_and_pass::claim_and_pass_handler(ctx, args)
    }

    /// Returns the unclaimed remainder to the funder at or after the deadline.
    pub fn refund_expired(ctx: Context<RefundExpired>) -> Result<()> {
        instructions::refund_expired::refund_expired_handler(ctx)
    }
}
