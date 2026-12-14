use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{Mint, Token, TokenAccount},
};

use crate::{
    constants::*,
    error::DropError,
    events::{DropCreated, SlotClaimed},
    instructions::pay_from_vault,
    state::{validate_expiry, MemeDrop},
};

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ClaimAndPassArgs {
    pub slot: u8,
    /// Units the recipient keeps. The rest of the share funds the child gift. Zero passes it all on.
    pub keep_units: u64,
    /// Random ID for the child gift.
    pub child_drop_id: [u8; 16],
    /// The child's own deadline. It does not inherit the parent's.
    pub child_expires_at: i64,
    /// Commits to who the child gift is for.
    pub child_roster_commitment: [u8; 32],
}

/// Uses up one slot, pays the kept part to the recipient and funds a new gift for the next person
/// with the rest, straight from the parent's vault. It is one instruction, so if any step fails
/// the slot stays unclaimed and nothing moves.
///
/// The child belongs to the person passing it on: they are its funder, so an unclaimed child
/// refunds to them, never to whoever funded the parent.
#[derive(Accounts)]
#[instruction(args: ClaimAndPassArgs)]
pub struct ClaimAndPass<'info> {
    /// Pays network fees and the new accounts.
    #[account(mut)]
    pub payer: Signer<'info>,
    pub recipient: Signer<'info>,
    pub approver: Signer<'info>,
    pub mint: Box<Account<'info, Mint>>,
    #[account(
        mut,
        seeds = [DROP_SEED, parent.drop_id.as_ref()],
        bump = parent.bump,
        has_one = mint @ DropError::WrongMint,
        has_one = approver @ DropError::WrongApprover
    )]
    pub parent: Box<Account<'info, MemeDrop>>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = parent)]
    pub parent_vault: Box<Account<'info, TokenAccount>>,
    #[account(
        init_if_needed,
        payer = payer,
        associated_token::mint = mint,
        associated_token::authority = recipient
    )]
    pub recipient_token: Box<Account<'info, TokenAccount>>,
    #[account(
        init,
        payer = payer,
        space = 8 + MemeDrop::INIT_SPACE,
        seeds = [DROP_SEED, args.child_drop_id.as_ref()],
        bump
    )]
    pub child: Box<Account<'info, MemeDrop>>,
    #[account(init, payer = payer, associated_token::mint = mint, associated_token::authority = child)]
    pub child_vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn claim_and_pass_handler(ctx: Context<ClaimAndPass>, args: ClaimAndPassArgs) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    validate_expiry(now, args.child_expires_at)?;

    let parent = &mut ctx.accounts.parent;
    require!(parent.depth < MAX_DEPTH, DropError::MaxDepthReached);
    let share = parent.consume_slot(args.slot, now)?;
    // Every unit of the share lands in exactly one of the two outputs.
    require!(args.keep_units < share, DropError::InvalidSplit);
    let pass_units = share - args.keep_units;
    parent.kept_units = parent
        .kept_units
        .checked_add(args.keep_units)
        .ok_or(DropError::AmountOverflow)?;
    parent.passed_units = parent
        .passed_units
        .checked_add(pass_units)
        .ok_or(DropError::AmountOverflow)?;

    let child_depth = parent.depth + 1;
    let approver = parent.approver;
    let parent_key = parent.key();
    ctx.accounts.child.set_inner(MemeDrop {
        drop_id: args.child_drop_id,
        bump: ctx.bumps.child,
        mint: ctx.accounts.mint.key(),
        funder: ctx.accounts.recipient.key(),
        approver,
        parent: parent_key,
        depth: child_depth,
        share_units: pass_units,
        slot_count: 1,
        claimed_count: 0,
        claimed_bitmap: 0,
        created_at: now,
        expires_at: args.child_expires_at,
        roster_commitment: args.child_roster_commitment,
        refunded: false,
        kept_units: 0,
        passed_units: 0,
        refunded_units: 0,
    });

    if args.keep_units > 0 {
        pay_from_vault(
            &ctx.accounts.token_program,
            &ctx.accounts.mint,
            &ctx.accounts.parent,
            &ctx.accounts.parent_vault,
            &ctx.accounts.recipient_token,
            args.keep_units,
        )?;
    }
    pay_from_vault(
        &ctx.accounts.token_program,
        &ctx.accounts.mint,
        &ctx.accounts.parent,
        &ctx.accounts.parent_vault,
        &ctx.accounts.child_vault,
        pass_units,
    )?;

    emit!(SlotClaimed {
        drop: parent_key,
        slot: args.slot,
        recipient: ctx.accounts.recipient.key(),
        kept_units: args.keep_units,
        child: ctx.accounts.child.key(),
        passed_units: pass_units,
    });
    emit!(DropCreated {
        drop: ctx.accounts.child.key(),
        drop_id: args.child_drop_id,
        mint: ctx.accounts.mint.key(),
        funder: ctx.accounts.recipient.key(),
        approver,
        parent: parent_key,
        depth: child_depth,
        share_units: pass_units,
        slot_count: 1,
        expires_at: args.child_expires_at,
    });
    Ok(())
}
