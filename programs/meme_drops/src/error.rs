use anchor_lang::prelude::*;

#[error_code]
pub enum DropError {
    #[msg("A share must be greater than zero")]
    ZeroShare,
    #[msg("A gift needs between 1 and 100 slots")]
    InvalidSlotCount,
    #[msg("The total amount is too large")]
    AmountOverflow,
    #[msg("The expiry must be between one minute and 30 days from now")]
    InvalidExpiry,
    #[msg("This gift has no such slot")]
    SlotOutOfRange,
    #[msg("This slot has already been claimed")]
    SlotAlreadyClaimed,
    #[msg("This gift has expired and can only be refunded")]
    DropExpired,
    #[msg("This gift has not expired yet")]
    DropNotExpired,
    #[msg("What was left of this gift has already been refunded")]
    AlreadyRefunded,
    #[msg("Every share of this gift was claimed, so nothing is left to refund")]
    NothingToRefund,
    #[msg("This gift's approver did not approve the claim")]
    WrongApprover,
    #[msg("Passing a gift on must leave at least one unit for the next person")]
    InvalidSplit,
    #[msg("This gift has been passed along as many times as allowed and can only be claimed in full")]
    MaxDepthReached,
    #[msg("This is not the token the gift holds")]
    WrongMint,
    #[msg("A refund goes only to the wallet that funded the gift")]
    WrongRefundWallet,
}
