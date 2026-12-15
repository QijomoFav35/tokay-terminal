//! Signed messages from the pool's price signer.
//!
//! Every quote and every settlement price arrives as an Ed25519 program instruction
//! placed directly before the options instruction. The Ed25519 precompile verifies the
//! signature before any program runs; this module checks, through the instructions
//! sysvar, that the verified key is the pool's price signer and returns the exact
//! bytes the precompile verified.
//!
//! Quote, 145 bytes:
//!
//! | bytes    | field                                            |
//! |----------|--------------------------------------------------|
//! | 0..8     | domain tag `TOKAYOQ1`                            |
//! | 8..40    | pool account                                     |
//! | 40..56   | asset symbol, ASCII, zero-padded                 |
//! | 56       | side: 0 call, 1 put                              |
//! | 57..65   | strike, USD x 10^8                               |
//! | 65..73   | cap width, USD x 10^8                            |
//! | 73..81   | expiry, unix seconds                             |
//! | 81..89   | total cost (premium + fee), test USDC base units |
//! | 89..97   | quote valid until, unix seconds                  |
//! | 97..129  | buyer wallet                                     |
//! | 129..137 | quote id (one position per id)                   |
//! | 137..145 | max payout, test USDC base units                 |
//!
//! Settlement price, 72 bytes (same layout as the arena program):
//!
//! | bytes  | field                         |
//! |--------|-------------------------------|
//! | 0..8   | domain tag `TOKAYPX1`         |
//! | 8..40  | pool account                  |
//! | 40..56 | asset symbol                  |
//! | 56..64 | price, u64 LE, USD x 10^8     |
//! | 64..72 | price time, i64 LE, unix secs |

use anchor_lang::prelude::*;
use solana_instructions_sysvar::{load_current_index_checked, load_instruction_at_checked};

use crate::OptionsError;

pub const QUOTE_DOMAIN: &[u8; 8] = b"TOKAYOQ1";
pub const QUOTE_LEN: usize = 145;
pub const PRICE_DOMAIN: &[u8; 8] = b"TOKAYPX1";
pub const PRICE_LEN: usize = 72;

const HEADER_LEN: usize = 2;
const OFFSETS_LEN: usize = 14;
const PUBKEY_LEN: usize = 32;
const SIGNATURE_LEN: usize = 64;
const THIS_INSTRUCTION: u16 = u16::MAX;

pub struct Quote {
    pub asset: [u8; 16],
    pub side: u8,
    pub strike: u64,
    pub width: u64,
    pub expiry: i64,
    pub cost: u64,
    pub valid_until: i64,
    pub buyer: Pubkey,
    pub quote_id: u64,
    pub max_payout: u64,
}

pub struct Price {
    pub asset: [u8; 16],
    pub price: u64,
    pub price_time: i64,
}

fn u16_at(d: &[u8], at: usize) -> Result<u16> {
    let b = d.get(at..at + 2).ok_or(OptionsError::MalformedSignature)?;
    Ok(u16::from_le_bytes([b[0], b[1]]))
}

fn u64_at(m: &[u8], at: usize) -> u64 {
    let mut b = [0u8; 8];
    b.copy_from_slice(&m[at..at + 8]);
    u64::from_le_bytes(b)
}

/// Returns the message verified by the Ed25519 instruction just before this one,
/// after checking the signer, the length, the domain tag and the pool address.
fn verified_message(
    instructions: &AccountInfo,
    signer: &Pubkey,
    pool: &Pubkey,
    domain: &[u8; 8],
    len: usize,
) -> Result<Vec<u8>> {
    let current = load_current_index_checked(instructions).map_err(|_| error!(OptionsError::MissingSignature))?;
    require!(current > 0, OptionsError::MissingSignature);
    let ix = load_instruction_at_checked((current - 1) as usize, instructions)
        .map_err(|_| error!(OptionsError::MissingSignature))?;
    require!(ix.program_id == solana_sdk_ids::ed25519_program::ID, OptionsError::MissingSignature);
    require!(ix.accounts.is_empty(), OptionsError::MalformedSignature);

    let d = &ix.data;
    require!(d.len() >= HEADER_LEN + OFFSETS_LEN, OptionsError::MalformedSignature);
    require!(d[0] == 1, OptionsError::MalformedSignature);
    let o = HEADER_LEN;
    let sig_offset = u16_at(d, o)? as usize;
    let sig_ix = u16_at(d, o + 2)?;
    let pk_offset = u16_at(d, o + 4)? as usize;
    let pk_ix = u16_at(d, o + 6)?;
    let msg_offset = u16_at(d, o + 8)? as usize;
    let msg_size = u16_at(d, o + 10)? as usize;
    let msg_ix = u16_at(d, o + 12)?;
    // Signature, key and message must all live inside the Ed25519 instruction, so the
    // bytes read here are exactly the bytes the precompile verified.
    require!(
        sig_ix == THIS_INSTRUCTION && pk_ix == THIS_INSTRUCTION && msg_ix == THIS_INSTRUCTION,
        OptionsError::MalformedSignature
    );
    require!(msg_size == len, OptionsError::MalformedSignature);
    d.get(sig_offset..sig_offset + SIGNATURE_LEN).ok_or(OptionsError::MalformedSignature)?;
    let pk = d.get(pk_offset..pk_offset + PUBKEY_LEN).ok_or(OptionsError::MalformedSignature)?;
    require!(pk == signer.as_ref(), OptionsError::WrongSigner);
    let m = d.get(msg_offset..msg_offset + len).ok_or(OptionsError::MalformedSignature)?;
    require!(&m[0..8] == domain, OptionsError::MalformedSignature);
    require!(&m[8..40] == pool.as_ref(), OptionsError::WrongPool);
    Ok(m.to_vec())
}

pub fn read_quote(instructions: &AccountInfo, signer: &Pubkey, pool: &Pubkey) -> Result<Quote> {
    let m = verified_message(instructions, signer, pool, QUOTE_DOMAIN, QUOTE_LEN)?;
    let mut asset = [0u8; 16];
    asset.copy_from_slice(&m[40..56]);
    Ok(Quote {
        asset,
        side: m[56],
        strike: u64_at(&m, 57),
        width: u64_at(&m, 65),
        expiry: u64_at(&m, 73) as i64,
        cost: u64_at(&m, 81),
        valid_until: u64_at(&m, 89) as i64,
        buyer: Pubkey::try_from(&m[97..129]).map_err(|_| error!(OptionsError::MalformedSignature))?,
        quote_id: u64_at(&m, 129),
        max_payout: u64_at(&m, 137),
    })
}

pub fn read_price(instructions: &AccountInfo, signer: &Pubkey, pool: &Pubkey) -> Result<Price> {
    let m = verified_message(instructions, signer, pool, PRICE_DOMAIN, PRICE_LEN)?;
    let mut asset = [0u8; 16];
    asset.copy_from_slice(&m[40..56]);
    Ok(Price { asset, price: u64_at(&m, 56), price_time: u64_at(&m, 64) as i64 })
}

#[allow(clippy::too_many_arguments)]
pub fn encode_quote(
    pool: &Pubkey, asset: &[u8; 16], side: u8, strike: u64, width: u64, expiry: i64, cost: u64,
    valid_until: i64, buyer: &Pubkey, quote_id: u64, max_payout: u64,
) -> [u8; QUOTE_LEN] {
    let mut m = [0u8; QUOTE_LEN];
    m[0..8].copy_from_slice(QUOTE_DOMAIN);
    m[8..40].copy_from_slice(pool.as_ref());
    m[40..56].copy_from_slice(asset);
    m[56] = side;
    m[57..65].copy_from_slice(&strike.to_le_bytes());
    m[65..73].copy_from_slice(&width.to_le_bytes());
    m[73..81].copy_from_slice(&expiry.to_le_bytes());
    m[81..89].copy_from_slice(&cost.to_le_bytes());
    m[89..97].copy_from_slice(&valid_until.to_le_bytes());
    m[97..129].copy_from_slice(buyer.as_ref());
    m[129..137].copy_from_slice(&quote_id.to_le_bytes());
    m[137..145].copy_from_slice(&max_payout.to_le_bytes());
    m
}

pub fn encode_price(pool: &Pubkey, asset: &[u8; 16], price: u64, price_time: i64) -> [u8; PRICE_LEN] {
    let mut m = [0u8; PRICE_LEN];
    m[0..8].copy_from_slice(PRICE_DOMAIN);
    m[8..40].copy_from_slice(pool.as_ref());
    m[40..56].copy_from_slice(asset);
    m[56..64].copy_from_slice(&price.to_le_bytes());
    m[64..72].copy_from_slice(&price_time.to_le_bytes());
    m
}
