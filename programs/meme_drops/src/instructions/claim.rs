use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{Mint, Token, TokenAccount},
};

use crate::{
    constants::*, error::DropError, events::SlotClaimed, instructions::pay_from_vault,
    state::MemeDrop,
};

/// Pays one slot's whole share to the recipient's wallet.
///
/// Two signatures decide where the money goes. The recipient signs to prove they control the
/// receiving wallet. The gift's approver signs only after verifying that this recipient is who
/// the slot was reserved for. Whoever pays the fees cannot change either.
#[derive(Accounts)]
pub struct Claim<'info> {
    /// Pays network fees and the recipient's token account if it does not exist yet.
    #[account(mut)]
    pub payer: Signer<'info>,
    pub recipient: Signer<'info>,
    pub approver: Signer<'info>,
    pub mint: Box<Account<'info, Mint>>,
    #[account(
        mut,
        seeds = [DROP_SEED, drop.drop_id.as_ref()],
        bump = drop.bump,
        has_one = mint @ DropError::WrongMint,
        has_one = approver @ DropError::WrongApprover
    )]
    pub drop: Box<Account<'info, MemeDrop>>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = drop)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(
        init_if_needed,
        payer = payer,
        associated_token::mint = mint,
        associated_token::authority = recipient
    )]
    pub recipient_token: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn claim_handler(ctx: Context<Claim>, slot: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let drop = &mut ctx.accounts.drop;
    let units = drop.consume_slot(slot, now)?;
    drop.kept_units = drop
        .kept_units
        .checked_add(units)
        .ok_or(DropError::AmountOverflow)?;

    pay_from_vault(
        &ctx.accounts.token_program,
        &ctx.accounts.mint,
        &ctx.accounts.drop,
        &ctx.accounts.vault,
        &ctx.accounts.recipient_token,
        units,
    )?;

    emit!(SlotClaimed {
        drop: ctx.accounts.drop.key(),
        slot,
        recipient: ctx.accounts.recipient.key(),
        kept_units: units,
        child: Pubkey::default(),
        passed_units: 0,
    });
    Ok(())
}
