pub mod claim;
pub mod claim_and_pass;
pub mod create_drop;
pub mod refund_expired;

pub use claim::*;
pub use claim_and_pass::*;
pub use create_drop::*;
pub use refund_expired::*;

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::{constants::DROP_SEED, state::MemeDrop};

/// Moves `units` out of a gift's vault, signed by the gift account itself. The checked transfer
/// makes the token program confirm the mint and its decimals.
pub(crate) fn pay_from_vault<'info>(
    token_program: &Program<'info, Token>,
    mint: &Account<'info, Mint>,
    drop: &Account<'info, MemeDrop>,
    vault: &Account<'info, TokenAccount>,
    to: &Account<'info, TokenAccount>,
    units: u64,
) -> Result<()> {
    let bump = [drop.bump];
    let seeds: &[&[u8]] = &[DROP_SEED, drop.drop_id.as_ref(), &bump];
    token::transfer_checked(
        CpiContext::new_with_signer(
            token_program.key(),
            TransferChecked {
                from: vault.to_account_info(),
                mint: mint.to_account_info(),
                to: to.to_account_info(),
                authority: drop.to_account_info(),
            },
            &[seeds],
        ),
        units,
        mint.decimals,
    )
}
