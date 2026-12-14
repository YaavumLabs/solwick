use anchor_lang::prelude::*;

/// Seed of every gift account: `["drop", drop_id]`.
pub const DROP_SEED: &[u8] = b"drop";

/// Most people one gift can be split between. Slots are tracked in a 128-bit map.
#[constant]
pub const MAX_SLOTS: u8 = 100;

/// Most times a gift can be passed along. A gift at this depth can still be claimed in full.
#[constant]
pub const MAX_DEPTH: u8 = 5;

/// Shortest time a gift stays claimable. One minute, so a test gift can be shown expiring.
#[constant]
pub const MIN_EXPIRY_SECONDS: i64 = 60;

/// Longest time a gift stays claimable before its funder can take back what is left.
#[constant]
pub const MAX_EXPIRY_SECONDS: i64 = 30 * 24 * 60 * 60;
