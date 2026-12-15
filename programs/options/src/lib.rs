//! Tokay options.
//!
//! Capped calls and puts on xStocks, paid in test USDC on devnet. The pool sells every
//! contract and locks its full maximum payout when the contract opens, so it can never
//! owe more than it holds. Prices are computed off chain and signed by the pool's price
//! signer; this program enforces them: a quote that is forged, expired, reused or meant
//! for another wallet is refused. At expiry anyone can settle a position with a signed
//! settlement price for that exact expiry. If none is published within a day, the buyer
//! gets the premium back.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

pub mod signed;

use signed::{read_price, read_quote};

declare_id!("8N1ih8irEuAST5UX3StAA7HzucSdgHu5n9KHSwenWGJj");

pub const POOL_SEED: &[u8] = b"pool";
pub const VAULT_SEED: &[u8] = b"vault";
pub const POSITION_SEED: &[u8] = b"position";

pub const SIDE_CALL: u8 = 0;
pub const SIDE_PUT: u8 = 1;

pub const STATUS_OPEN: u8 = 0;
pub const STATUS_SETTLED: u8 = 1;
pub const STATUS_REFUNDED: u8 = 2;

/// After this long past expiry with no settlement, the buyer can take the premium back.
pub const REFUND_AFTER_SECS: i64 = 24 * 60 * 60;
/// Longest time from purchase to expiry the pool will sell.
pub const MAX_TENOR_SECS: i64 = 8 * 24 * 60 * 60;
pub const MAX_ASSETS: usize = 16;

#[program]
pub mod options {
    use super::*;

    pub fn init_pool(ctx: Context<InitPool>, price_signer: Pubkey, limits: Limits) -> Result<()> {
        limits.validate()?;
        let p = &mut ctx.accounts.pool;
        p.authority = ctx.accounts.authority.key();
        p.price_signer = price_signer;
        p.mint = ctx.accounts.mint.key();
        p.vault = ctx.accounts.vault.key();
        p.limits = limits;
        p.locked = 0;
        p.assets = [AssetLock::default(); MAX_ASSETS];
        p.bump = ctx.bumps.pool;
        p.vault_bump = ctx.bumps.vault;
        p.positions_opened = 0;
        Ok(())
    }

    pub fn set_limits(ctx: Context<AdminOnly>, limits: Limits) -> Result<()> {
        limits.validate()?;
        ctx.accounts.pool.limits = limits;
        Ok(())
    }

    /// Only the authority adds pool capital in this version (no outside liquidity providers).
    pub fn fund_pool(ctx: Context<FundPool>, amount: u64) -> Result<()> {
        require!(amount > 0, OptionsError::ZeroAmount);
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.authority_token.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.authority.to_account_info(),
                },
            ),
            amount,
        )
    }

    /// The authority can take back capital that no open position has locked.
    pub fn withdraw_unlocked(ctx: Context<WithdrawUnlocked>, amount: u64) -> Result<()> {
        let pool = &ctx.accounts.pool;
        let free = ctx.accounts.vault.amount.checked_sub(pool.locked).ok_or(OptionsError::MathOverflow)?;
        require!(amount > 0 && amount <= free, OptionsError::InsufficientUnlocked);
        let seeds: &[&[u8]] = &[POOL_SEED, &[pool.bump]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.authority_token.to_account_info(),
                    authority: ctx.accounts.pool.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )
    }

    pub fn buy(ctx: Context<Buy>, quote_id: u64) -> Result<()> {
        let pool_key = ctx.accounts.pool.key();
        let q = read_quote(&ctx.accounts.instructions, &ctx.accounts.pool.price_signer, &pool_key)?;
        let now = Clock::get()?.unix_timestamp;

        require!(q.quote_id == quote_id, OptionsError::QuoteMismatch);
        require!(q.buyer == ctx.accounts.buyer.key(), OptionsError::WrongBuyer);
        require!(now <= q.valid_until, OptionsError::QuoteExpired);
        require!(q.expiry > now && q.expiry - now <= MAX_TENOR_SECS, OptionsError::BadExpiry);
        require!(q.side == SIDE_CALL || q.side == SIDE_PUT, OptionsError::BadTerms);
        require!(q.strike > 0 && q.width > 0 && q.cost > 0 && q.max_payout > q.cost, OptionsError::BadTerms);
        require!(q.side == SIDE_CALL || q.width <= q.strike, OptionsError::BadTerms);

        // Limits are measured against the vault as it will stand after the premium lands.
        let vault_after = ctx.accounts.vault.amount.checked_add(q.cost).ok_or(OptionsError::MathOverflow)?;
        let pool = &mut ctx.accounts.pool;
        let l = pool.limits;
        let cap = |bps: u16| (vault_after as u128 * bps as u128 / 10_000) as u64;
        require!(q.max_payout <= cap(l.max_position_bps), OptionsError::PositionTooLarge);
        let locked_after = pool.locked.checked_add(q.max_payout).ok_or(OptionsError::MathOverflow)?;
        require!(locked_after <= cap(l.max_locked_bps), OptionsError::PoolFull);
        let slot = pool.asset_slot(&q.asset)?;
        let asset_after = pool.assets[slot].locked.checked_add(q.max_payout).ok_or(OptionsError::MathOverflow)?;
        require!(asset_after <= cap(l.max_asset_bps), OptionsError::AssetFull);

        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.buyer_token.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.buyer.to_account_info(),
                },
            ),
            q.cost,
        )?;

        pool.locked = locked_after;
        pool.assets[slot].locked = asset_after;
        pool.positions_opened += 1;

        let p = &mut ctx.accounts.position;
        p.pool = pool_key;
        p.buyer = q.buyer;
        p.quote_id = quote_id;
        p.asset = q.asset;
        p.side = q.side;
        p.strike = q.strike;
        p.width = q.width;
        p.expiry = q.expiry;
        p.cost = q.cost;
        p.max_payout = q.max_payout;
        p.opened_at = now;
        p.status = STATUS_OPEN;
        p.settle_price = 0;
        p.payout = 0;
        p.bump = ctx.bumps.position;
        emit!(Bought { position: p.key(), buyer: p.buyer, asset: p.asset, side: p.side, strike: p.strike, width: p.width, expiry: p.expiry, cost: p.cost, max_payout: p.max_payout });
        Ok(())
    }

    /// Anyone can settle once the contract has expired, with the signed price for that expiry.
    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        let pool_key = ctx.accounts.pool.key();
        let px = read_price(&ctx.accounts.instructions, &ctx.accounts.pool.price_signer, &pool_key)?;
        let now = Clock::get()?.unix_timestamp;
        let pos = &ctx.accounts.position;
        require!(pos.status == STATUS_OPEN, OptionsError::NotOpen);
        require!(now >= pos.expiry, OptionsError::NotExpired);
        require!(px.asset == pos.asset, OptionsError::WrongAsset);
        require!(px.price_time == pos.expiry, OptionsError::WrongPriceTime);
        require!(px.price > 0, OptionsError::BadTerms);

        let payout = payout_for(pos.side, pos.strike, pos.width, pos.max_payout, px.price);
        if payout > 0 {
            let seeds: &[&[u8]] = &[POOL_SEED, &[ctx.accounts.pool.bump]];
            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.key(),
                    Transfer {
                        from: ctx.accounts.vault.to_account_info(),
                        to: ctx.accounts.buyer_token.to_account_info(),
                        authority: ctx.accounts.pool.to_account_info(),
                    },
                    &[seeds],
                ),
                payout,
            )?;
        }
        let max_payout = pos.max_payout;
        let asset = pos.asset;
        ctx.accounts.pool.unlock(&asset, max_payout)?;
        let pos = &mut ctx.accounts.position;
        pos.status = STATUS_SETTLED;
        pos.settle_price = px.price;
        pos.payout = payout;
        emit!(Settled { position: pos.key(), buyer: pos.buyer, settle_price: px.price, payout });
        Ok(())
    }

    /// If no settlement price was published within a day of expiry, the buyer gets the premium back.
    pub fn refund_unsettled(ctx: Context<Settle>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let pos = &ctx.accounts.position;
        require!(pos.status == STATUS_OPEN, OptionsError::NotOpen);
        require!(now > pos.expiry + REFUND_AFTER_SECS, OptionsError::RefundTooEarly);
        let seeds: &[&[u8]] = &[POOL_SEED, &[ctx.accounts.pool.bump]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.buyer_token.to_account_info(),
                    authority: ctx.accounts.pool.to_account_info(),
                },
                &[seeds],
            ),
            pos.cost,
        )?;
        let (asset, max_payout) = (pos.asset, pos.max_payout);
        ctx.accounts.pool.unlock(&asset, max_payout)?;
        let pos = &mut ctx.accounts.position;
        pos.status = STATUS_REFUNDED;
        pos.payout = pos.cost;
        emit!(Refunded { position: pos.key(), buyer: pos.buyer, amount: pos.cost });
        Ok(())
    }
}

/// What a capped option pays at settlement price `s`: the share of the cap width that
/// finished in the money, times the maximum payout. Rounds down, in the pool's favour by
/// at most one base unit.
pub fn payout_for(side: u8, strike: u64, width: u64, max_payout: u64, s: u64) -> u64 {
    let inside = if side == SIDE_CALL { s.saturating_sub(strike) } else { strike.saturating_sub(s) };
    let inside = inside.min(width);
    (max_payout as u128 * inside as u128 / width as u128) as u64
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default, InitSpace)]
pub struct Limits {
    /// All open maximum payouts together, as a share of the vault, in basis points.
    pub max_locked_bps: u16,
    /// Open maximum payouts on one asset.
    pub max_asset_bps: u16,
    /// Maximum payout of one position.
    pub max_position_bps: u16,
}

impl Limits {
    fn validate(&self) -> Result<()> {
        let ok = |v: u16| v > 0 && v <= 10_000;
        require!(ok(self.max_locked_bps) && ok(self.max_asset_bps) && ok(self.max_position_bps), OptionsError::BadLimits);
        require!(self.max_position_bps <= self.max_asset_bps && self.max_asset_bps <= self.max_locked_bps, OptionsError::BadLimits);
        Ok(())
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default, InitSpace)]
pub struct AssetLock {
    pub asset: [u8; 16],
    pub locked: u64,
}

#[account]
#[derive(InitSpace)]
pub struct Pool {
    pub authority: Pubkey,
    pub price_signer: Pubkey,
    pub mint: Pubkey,
    pub vault: Pubkey,
    pub limits: Limits,
    /// Sum of maximum payouts of all open positions.
    pub locked: u64,
    pub assets: [AssetLock; MAX_ASSETS],
    pub positions_opened: u64,
    pub bump: u8,
    pub vault_bump: u8,
}

impl Pool {
    fn asset_slot(&mut self, asset: &[u8; 16]) -> Result<usize> {
        if let Some(i) = self.assets.iter().position(|a| &a.asset == asset) {
            return Ok(i);
        }
        let i = self.assets.iter().position(|a| a.asset == [0u8; 16] && a.locked == 0).ok_or(OptionsError::TooManyAssets)?;
        self.assets[i].asset = *asset;
        Ok(i)
    }

    fn unlock(&mut self, asset: &[u8; 16], amount: u64) -> Result<()> {
        self.locked = self.locked.checked_sub(amount).ok_or(OptionsError::MathOverflow)?;
        let i = self.assets.iter().position(|a| &a.asset == asset).ok_or(OptionsError::MathOverflow)?;
        self.assets[i].locked = self.assets[i].locked.checked_sub(amount).ok_or(OptionsError::MathOverflow)?;
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct Position {
    pub pool: Pubkey,
    pub buyer: Pubkey,
    pub quote_id: u64,
    pub asset: [u8; 16],
    pub side: u8,
    pub strike: u64,
    pub width: u64,
    pub expiry: i64,
    pub cost: u64,
    pub max_payout: u64,
    pub opened_at: i64,
    pub status: u8,
    pub settle_price: u64,
    pub payout: u64,
    pub bump: u8,
}

#[derive(Accounts)]
pub struct InitPool<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(init, payer = authority, space = 8 + Pool::INIT_SPACE, seeds = [POOL_SEED], bump)]
    pub pool: Account<'info, Pool>,
    pub mint: Account<'info, Mint>,
    #[account(init, payer = authority, seeds = [VAULT_SEED, pool.key().as_ref()], bump, token::mint = mint, token::authority = pool)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    pub authority: Signer<'info>,
    #[account(mut, seeds = [POOL_SEED], bump = pool.bump, has_one = authority @ OptionsError::NotAuthority)]
    pub pool: Account<'info, Pool>,
}

#[derive(Accounts)]
pub struct FundPool<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [POOL_SEED], bump = pool.bump, has_one = authority @ OptionsError::NotAuthority, has_one = vault)]
    pub pool: Account<'info, Pool>,
    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = pool.mint)]
    pub authority_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct WithdrawUnlocked<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [POOL_SEED], bump = pool.bump, has_one = authority @ OptionsError::NotAuthority, has_one = vault)]
    pub pool: Account<'info, Pool>,
    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = pool.mint)]
    pub authority_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(quote_id: u64)]
pub struct Buy<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(mut, seeds = [POOL_SEED], bump = pool.bump, has_one = vault)]
    pub pool: Account<'info, Pool>,
    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = pool.mint, token::authority = buyer)]
    pub buyer_token: Account<'info, TokenAccount>,
    /// One position per quote id: a second buy with the same id fails to create the account.
    #[account(init, payer = buyer, space = 8 + Position::INIT_SPACE, seeds = [POSITION_SEED, pool.key().as_ref(), &quote_id.to_le_bytes()], bump)]
    pub position: Account<'info, Position>,
    /// CHECK: the instructions sysvar, checked by address.
    #[account(address = solana_sdk_ids::sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Settle<'info> {
    #[account(mut, seeds = [POOL_SEED], bump = pool.bump, has_one = vault)]
    pub pool: Account<'info, Pool>,
    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, has_one = pool, seeds = [POSITION_SEED, pool.key().as_ref(), &position.quote_id.to_le_bytes()], bump = position.bump)]
    pub position: Account<'info, Position>,
    /// Payouts and refunds go only to a token account the buyer owns.
    #[account(mut, token::mint = pool.mint, token::authority = position.buyer)]
    pub buyer_token: Account<'info, TokenAccount>,
    /// CHECK: the instructions sysvar, checked by address.
    #[account(address = solana_sdk_ids::sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[event]
pub struct Bought { pub position: Pubkey, pub buyer: Pubkey, pub asset: [u8; 16], pub side: u8, pub strike: u64, pub width: u64, pub expiry: i64, pub cost: u64, pub max_payout: u64 }
#[event]
pub struct Settled { pub position: Pubkey, pub buyer: Pubkey, pub settle_price: u64, pub payout: u64 }
#[event]
pub struct Refunded { pub position: Pubkey, pub buyer: Pubkey, pub amount: u64 }

#[error_code]
pub enum OptionsError {
    #[msg("No Ed25519 signature instruction before this one")]
    MissingSignature,
    #[msg("Malformed signature instruction or message")]
    MalformedSignature,
    #[msg("Signed by a key other than the pool's price signer")]
    WrongSigner,
    #[msg("Signed for a different pool")]
    WrongPool,
    #[msg("Quote id does not match the signed quote")]
    QuoteMismatch,
    #[msg("Quote was signed for another wallet")]
    WrongBuyer,
    #[msg("Quote has expired")]
    QuoteExpired,
    #[msg("Expiry is in the past or too far ahead")]
    BadExpiry,
    #[msg("Invalid contract terms")]
    BadTerms,
    #[msg("Invalid limits")]
    BadLimits,
    #[msg("Position is larger than one position may be")]
    PositionTooLarge,
    #[msg("Pool has too much locked to sell this")]
    PoolFull,
    #[msg("Too much locked on this asset")]
    AssetFull,
    #[msg("Too many different assets")]
    TooManyAssets,
    #[msg("Position is not open")]
    NotOpen,
    #[msg("Position has not expired")]
    NotExpired,
    #[msg("Settlement price is for another asset")]
    WrongAsset,
    #[msg("Settlement price is not timed at expiry")]
    WrongPriceTime,
    #[msg("Refund is only possible a day after expiry")]
    RefundTooEarly,
    #[msg("Only the pool authority can do this")]
    NotAuthority,
    #[msg("Amount must be above zero")]
    ZeroAmount,
    #[msg("Not enough unlocked capital")]
    InsufficientUnlocked,
    #[msg("Arithmetic overflow")]
    MathOverflow,
}
