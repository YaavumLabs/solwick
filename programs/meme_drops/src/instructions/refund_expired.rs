use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{Mint, Token, TokenAccount},
};

use crate::{
    constants::*, error::DropError, events::DropRefunded, instructions::pay_from_vault,
    state::MemeDrop,
};

/// Returns what nobody claimed to the wallet that funded the gift, once it has expired.
///
/// Anyone may send this, a scheduled worker included. The caller chooses nothing: the amount is
/// the unclaimed slots and the destination is the recorded funder.
#[derive(Accounts)]
pub struct RefundExpired<'info> {
    /// Pays network fees and the funder's token account if it was closed in the meantime.
    #[account(mut)]
    pub caller: Signer<'info>,
    pub mint: Box<Account<'info, Mint>>,
    #[account(
        mut,
        seeds = [DROP_SEED, drop.drop_id.as_ref()],
        bump = drop.bump,
        has_one = mint @ DropError::WrongMint,
        has_one = funder @ DropError::WrongRefundWallet
    )]
    pub drop: Box<Account<'info, MemeDrop>>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = drop)]
    pub vault: Box<Account<'info, TokenAccount>>,
    /// CHECK: Must be the gift's recorded funder, which `has_one` on the gift enforces. It does not sign.
    pub funder: UncheckedAccount<'info>,
    #[account(
        init_if_needed,
        payer = caller,
        associated_token::mint = mint,
        associated_token::authority = funder
    )]
    pub funder_token: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn refund_expired_handler(ctx: Context<RefundExpired>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let drop = &mut ctx.accounts.drop;
    require!(now >= drop.expires_at, DropError::DropNotExpired);
    require!(!drop.refunded, DropError::AlreadyRefunded);
    // Only the unclaimed slots, never the vault's whole balance: tokens someone sent to the vault
    // by mistake are not part of anyone's entitlement.
    let units = drop.unclaimed_units()?;
    require!(units > 0, DropError::NothingToRefund);
    drop.refunded = true;
    drop.refunded_units = units;

    pay_from_vault(
        &ctx.accounts.token_program,
        &ctx.accounts.mint,
        &ctx.accounts.drop,
        &ctx.accounts.vault,
        &ctx.accounts.funder_token,
        units,
    )?;

    emit!(DropRefunded {
        drop: ctx.accounts.drop.key(),
        funder: ctx.accounts.funder.key(),
        units,
    });
    Ok(())
}
