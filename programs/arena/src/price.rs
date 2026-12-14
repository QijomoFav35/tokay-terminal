//! Signed price attestations.
//!
//! The price signer signs a 72-byte message with Ed25519:
//!
//! | bytes  | field                                            |
//! |--------|--------------------------------------------------|
//! | 0..8   | domain tag `TOKAYPX1`                            |
//! | 8..40  | arena account address (stops cross-arena replay) |
//! | 40..56 | asset symbol, ASCII, zero-padded                 |
//! | 56..64 | price, u64 little-endian, USD x 10^8             |
//! | 64..72 | price time, i64 little-endian, unix seconds      |
//!
//! The transaction carries an Ed25519 program instruction holding the signature,
//! immediately before the arena instruction. The Ed25519 precompile verifies the
//! signature before any program runs; this module checks, through the
//! instructions sysvar, that the verified key is the arena's price signer and that
//! the verified message is exactly what the program reads.

use anchor_lang::prelude::*;
use solana_instructions_sysvar::{load_current_index_checked, load_instruction_at_checked};

use crate::ArenaError;

pub const PRICE_DOMAIN: &[u8; 8] = b"TOKAYPX1";
pub const PRICE_MSG_LEN: usize = 72;

/// Ed25519 instruction layout: [num_signatures u8, padding u8] then one 14-byte
/// offsets record per signature.
const ED25519_HEADER_LEN: usize = 2;
const ED25519_OFFSETS_LEN: usize = 14;
const PUBKEY_LEN: usize = 32;
const SIGNATURE_LEN: usize = 64;
/// Instruction index value meaning "data lives in this same Ed25519 instruction".
const THIS_INSTRUCTION: u16 = u16::MAX;

pub struct SignedPrice {
    pub asset: [u8; 16],
    pub price: u64,
    pub price_time: i64,
}

pub fn encode_price_message(arena: &Pubkey, asset: &[u8; 16], price: u64, price_time: i64) -> [u8; PRICE_MSG_LEN] {
    let mut m = [0u8; PRICE_MSG_LEN];
    m[0..8].copy_from_slice(PRICE_DOMAIN);
    m[8..40].copy_from_slice(arena.as_ref());
    m[40..56].copy_from_slice(asset);
    m[56..64].copy_from_slice(&price.to_le_bytes());
    m[64..72].copy_from_slice(&price_time.to_le_bytes());
    m
}

fn u16_at(d: &[u8], at: usize) -> Result<u16> {
    let b = d.get(at..at + 2).ok_or(ArenaError::MalformedPriceSignature)?;
    Ok(u16::from_le_bytes([b[0], b[1]]))
}

/// Reads the price verified by the Ed25519 instruction placed directly before
/// the current instruction.
pub fn read_signed_price(
    instructions: &AccountInfo,
    expected_signer: &Pubkey,
    arena: &Pubkey,
) -> Result<SignedPrice> {
    let current = load_current_index_checked(instructions)
        .map_err(|_| error!(ArenaError::MissingPriceSignature))?;
    require!(current > 0, ArenaError::MissingPriceSignature);
    let ix = load_instruction_at_checked((current - 1) as usize, instructions)
        .map_err(|_| error!(ArenaError::MissingPriceSignature))?;
    require!(
        ix.program_id == solana_sdk_ids::ed25519_program::ID,
        ArenaError::MissingPriceSignature
    );
    require!(ix.accounts.is_empty(), ArenaError::MalformedPriceSignature);

    let d = &ix.data;
    require!(d.len() >= ED25519_HEADER_LEN + ED25519_OFFSETS_LEN, ArenaError::MalformedPriceSignature);
    require!(d[0] == 1, ArenaError::MalformedPriceSignature);

    let o = ED25519_HEADER_LEN;
    let sig_offset = u16_at(d, o)? as usize;
    let sig_ix = u16_at(d, o + 2)?;
    let pk_offset = u16_at(d, o + 4)? as usize;
    let pk_ix = u16_at(d, o + 6)?;
    let msg_offset = u16_at(d, o + 8)? as usize;
    let msg_size = u16_at(d, o + 10)? as usize;
    let msg_ix = u16_at(d, o + 12)?;

    // All three pieces must live inside the Ed25519 instruction itself, so the
    // bytes we read here are exactly the bytes the precompile verified.
    require!(
        sig_ix == THIS_INSTRUCTION && pk_ix == THIS_INSTRUCTION && msg_ix == THIS_INSTRUCTION,
        ArenaError::MalformedPriceSignature
    );
    require!(msg_size == PRICE_MSG_LEN, ArenaError::MalformedPriceSignature);
    d.get(sig_offset..sig_offset + SIGNATURE_LEN)
        .ok_or(ArenaError::MalformedPriceSignature)?;

    let pk = d
        .get(pk_offset..pk_offset + PUBKEY_LEN)
        .ok_or(ArenaError::MalformedPriceSignature)?;
    require!(pk == expected_signer.as_ref(), ArenaError::WrongPriceSigner);

    let m = d
        .get(msg_offset..msg_offset + PRICE_MSG_LEN)
        .ok_or(ArenaError::MalformedPriceSignature)?;
    require!(&m[0..8] == PRICE_DOMAIN, ArenaError::MalformedPriceSignature);
    require!(&m[8..40] == arena.as_ref(), ArenaError::WrongPriceArena);

    let mut asset = [0u8; 16];
    asset.copy_from_slice(&m[40..56]);
    let mut p = [0u8; 8];
    p.copy_from_slice(&m[56..64]);
    let mut t = [0u8; 8];
    t.copy_from_slice(&m[64..72]);

    Ok(SignedPrice { asset, price: u64::from_le_bytes(p), price_time: i64::from_le_bytes(t) })
}
