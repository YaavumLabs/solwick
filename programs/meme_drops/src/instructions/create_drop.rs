use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Mint, Token, TokenAccount, TransferChecked},
};

use crate::{
    constants::*,
    error::DropError,
    events::DropCreated,
    state::{total_units, validate_expiry, MemeDrop},
};

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CreateDropArgs {
    /// Random ID for the new gift. Its account address is derived from it.
    pub drop_id: [u8; 16],
    /// Units each slot pays. The funder deposits exactly `share_units * slot_count`.
    pub share_units: u64,
    pub slot_count: u8,
    pub expires_at: i64,
    pub roster_commitment: [u8; 32],
}

/// Creates a gift and funds it in the same instruction, so a gift never exists unfunded.
#[derive(Accounts)]
#[instruction(args: CreateDropArgs)]
pub struct CreateDrop<'info> {
    /// Pays for the accounts, deposits the tokens and is where a refund goes.
    #[account(mut)]
    pub funder: Signer<'info>,
    /// CHECK: Only recorded. Claims on this gift will need this key's signature.
    pub approver: UncheckedAccount<'info>,
    pub mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = mint, token::authority = funder)]
    pub funder_token: Box<Account<'info, TokenAccount>>,
    #[account(
        init,
        payer = funder,
        space = 8 + MemeDrop::INIT_SPACE,
        seeds = [DROP_SEED, args.drop_id.as_ref()],
        bump
    )]
    pub drop: Box<Account<'info, MemeDrop>>,
    #[account(init, payer = funder, associated_token::mint = mint, associated_token::authority = drop)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn create_drop_handler(ctx: Context<CreateDrop>, args: CreateDropArgs) -> Result<()> {
    require!(args.share_units > 0, DropError::ZeroShare);
    require!(
        (1..=MAX_SLOTS).contains(&args.slot_count),
        DropError::InvalidSlotCount
    );
    let total = total_units(args.share_units, args.slot_count)?;
    let now = Clock::get()?.unix_timestamp;
    validate_expiry(now, args.expires_at)?;

    ctx.accounts.drop.set_inner(MemeDrop {
        drop_id: args.drop_id,
        bump: ctx.bumps.drop,
        mint: ctx.accounts.mint.key(),
        funder: ctx.accounts.funder.key(),
        approver: ctx.accounts.approver.key(),
        parent: Pubkey::default(),
        depth: 0,
        share_units: args.share_units,
        slot_count: args.slot_count,
        claimed_count: 0,
        claimed_bitmap: 0,
        created_at: now,
        expires_at: args.expires_at,
        roster_commitment: args.roster_commitment,
        refunded: false,
        kept_units: 0,
        passed_units: 0,
        refunded_units: 0,
    });

    token::transfer_checked(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.funder_token.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.funder.to_account_info(),
            },
        ),
        total,
        ctx.accounts.mint.decimals,
    )?;

    emit!(DropCreated {
        drop: ctx.accounts.drop.key(),
        drop_id: args.drop_id,
        mint: ctx.accounts.mint.key(),
        funder: ctx.accounts.funder.key(),
        approver: ctx.accounts.approver.key(),
        parent: Pubkey::default(),
        depth: 0,
        share_units: args.share_units,
        slot_count: args.slot_count,
        expires_at: args.expires_at,
    });
    Ok(())
}
