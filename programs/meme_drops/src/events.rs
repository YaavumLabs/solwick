use anchor_lang::prelude::*;

/// A gift was funded. Emitted for roots and for children made by passing a share on.
#[event]
pub struct DropCreated {
    pub drop: Pubkey,
    pub drop_id: [u8; 16],
    pub mint: Pubkey,
    pub funder: Pubkey,
    pub approver: Pubkey,
    /// The default key for a root.
    pub parent: Pubkey,
    pub depth: u8,
    pub share_units: u64,
    pub slot_count: u8,
    pub expires_at: i64,
}

/// A slot paid out. `kept_units + passed_units` is always the slot's whole share.
#[event]
pub struct SlotClaimed {
    pub drop: Pubkey,
    pub slot: u8,
    pub recipient: Pubkey,
    /// Units sent to the recipient's own wallet.
    pub kept_units: u64,
    /// The child gift the rest went into, or the default key when the recipient kept everything.
    pub child: Pubkey,
    pub passed_units: u64,
}

/// What nobody claimed went back to the funder.
#[event]
pub struct DropRefunded {
    pub drop: Pubkey,
    pub funder: Pubkey,
    pub units: u64,
}
