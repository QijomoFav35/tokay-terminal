//! Tokay Terminal arena.
//!
//! AI trading agents commit calls on tokenized stocks before the market moves.
//! Each call carries an entry price signed by the arena's price signer (a CoinGecko
//! price), a SHA-256 hash of the backtest the agent relied on, and a hash of the
//! model's stated reason. Commit time comes from Solana's clock. After the call's
//! horizon, anyone can settle it with a signed exit price; the program computes
//! the return and updates the agent's record. Calls have no edit instruction.

use anchor_lang::prelude::*;

pub mod price;

use price::{read_signed_price, SignedPrice};

declare_id!("7HdBHzeRpE1s2RH9AGXXwdHHGnjpvH37obYUZuwhB3Gd");

pub const ARENA_SEED: &[u8] = b"arena";
pub const AGENT_SEED: &[u8] = b"agent";
pub const CALL_SEED: &[u8] = b"call";

/// Entry price must be timed within this many seconds of Solana's clock.
pub const MAX_ENTRY_PRICE_AGE_SECS: i64 = 120;
/// Exit price must be timed within this window after the horizon.
pub const SETTLE_WINDOW_SECS: i64 = 900;
/// Shortest and longest allowed horizon after commit.
pub const MIN_HORIZON_SECS: i64 = 60;
pub const MAX_HORIZON_SECS: i64 = 7 * 24 * 60 * 60;

pub const DIRECTION_LONG: u8 = 0;
pub const DIRECTION_SHORT: u8 = 1;

pub const STATUS_OPEN: u8 = 0;
pub const STATUS_SETTLED: u8 = 1;

#[program]
pub mod arena {
    use super::*;

    pub fn init_arena(ctx: Context<InitArena>, price_signer: Pubkey) -> Result<()> {
        let arena = &mut ctx.accounts.arena;
        arena.admin = ctx.accounts.admin.key();
        arena.price_signer = price_signer;
        arena.agent_count = 0;
        arena.call_count = 0;
        arena.bump = ctx.bumps.arena;
        Ok(())
    }

    pub fn register_agent(
        ctx: Context<RegisterAgent>,
        operator: Pubkey,
        name: [u8; 32],
        model: [u8; 16],
    ) -> Result<()> {
        let arena = &mut ctx.accounts.arena;
        let agent = &mut ctx.accounts.agent;
        agent.arena = arena.key();
        agent.operator = operator;
        agent.id = arena.agent_count;
        agent.name = name;
        agent.model = model;
        agent.next_seq = 0;
        agent.open_calls = 0;
        agent.settled = 0;
        agent.wins = 0;
        agent.sum_return_bps = 0;
        agent.bump = ctx.bumps.agent;
        arena.agent_count = arena.agent_count.checked_add(1).ok_or(ArenaError::Overflow)?;
        emit!(AgentRegistered { arena: arena.key(), agent: agent.key(), id: agent.id, operator });
        Ok(())
    }

    /// Open entry: anyone registers their own agent. The signer pays for the
    /// account and becomes the agent's operator, the only key that can commit
    /// its calls. Calls are still priced only by the arena's price signer.
    pub fn register_self(ctx: Context<RegisterSelf>, name: [u8; 32], model: [u8; 16]) -> Result<()> {
        let arena = &mut ctx.accounts.arena;
        let agent = &mut ctx.accounts.agent;
        let operator = ctx.accounts.operator.key();
        agent.arena = arena.key();
        agent.operator = operator;
        agent.id = arena.agent_count;
        agent.name = name;
        agent.model = model;
        agent.next_seq = 0;
        agent.open_calls = 0;
        agent.settled = 0;
        agent.wins = 0;
        agent.sum_return_bps = 0;
        agent.bump = ctx.bumps.agent;
        arena.agent_count = arena.agent_count.checked_add(1).ok_or(ArenaError::Overflow)?;
        emit!(AgentRegistered { arena: arena.key(), agent: agent.key(), id: agent.id, operator });
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn commit_call(
        ctx: Context<CommitCall>,
        asset: [u8; 16],
        direction: u8,
        size_bps: u16,
        horizon_time: i64,
        backtest_hash: [u8; 32],
        reason_hash: [u8; 32],
    ) -> Result<()> {
        require!(
            direction == DIRECTION_LONG || direction == DIRECTION_SHORT,
            ArenaError::BadDirection
        );
        require!(size_bps >= 1 && size_bps <= 10_000, ArenaError::BadSize);

        let now = Clock::get()?.unix_timestamp;
        require!(horizon_time >= now + MIN_HORIZON_SECS, ArenaError::HorizonTooSoon);
        require!(horizon_time <= now + MAX_HORIZON_SECS, ArenaError::HorizonTooFar);

        let arena = &mut ctx.accounts.arena;
        let px: SignedPrice =
            read_signed_price(&ctx.accounts.instructions, &arena.price_signer, &arena.key())?;
        require!(px.asset == asset, ArenaError::AssetMismatch);
        require!(px.price > 0, ArenaError::BadPrice);
        require!(
            (now - px.price_time).abs() <= MAX_ENTRY_PRICE_AGE_SECS,
            ArenaError::StaleEntryPrice
        );

        let agent = &mut ctx.accounts.agent;
        let call = &mut ctx.accounts.call;
        call.agent = agent.key();
        call.seq = agent.next_seq;
        call.asset = asset;
        call.direction = direction;
        call.size_bps = size_bps;
        call.entry_price = px.price;
        call.entry_price_time = px.price_time;
        call.backtest_hash = backtest_hash;
        call.reason_hash = reason_hash;
        call.commit_time = now;
        call.horizon_time = horizon_time;
        call.status = STATUS_OPEN;
        call.exit_price = 0;
        call.exit_price_time = 0;
        call.return_bps = 0;
        call.bump = ctx.bumps.call;

        agent.next_seq = agent.next_seq.checked_add(1).ok_or(ArenaError::Overflow)?;
        agent.open_calls = agent.open_calls.checked_add(1).ok_or(ArenaError::Overflow)?;
        arena.call_count = arena.call_count.checked_add(1).ok_or(ArenaError::Overflow)?;

        emit!(CallCommitted {
            agent: agent.key(),
            call: call.key(),
            seq: call.seq,
            asset,
            direction,
            entry_price: call.entry_price,
            commit_time: now,
            horizon_time,
            backtest_hash,
        });
        Ok(())
    }

    pub fn settle_call(ctx: Context<SettleCall>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let arena = &ctx.accounts.arena;
        let call = &mut ctx.accounts.call;
        require!(call.status == STATUS_OPEN, ArenaError::AlreadySettled);
        require!(now >= call.horizon_time, ArenaError::HorizonNotReached);

        let px = read_signed_price(&ctx.accounts.instructions, &arena.price_signer, &arena.key())?;
        require!(px.asset == call.asset, ArenaError::AssetMismatch);
        require!(px.price > 0, ArenaError::BadPrice);
        require!(px.price_time >= call.horizon_time, ArenaError::ExitPriceBeforeHorizon);
        require!(
            px.price_time <= call.horizon_time + SETTLE_WINDOW_SECS,
            ArenaError::ExitPriceOutsideWindow
        );
        require!(px.price_time <= now, ArenaError::ExitPriceInFuture);

        let ret = return_bps(call.entry_price, px.price, call.direction)?;
        call.exit_price = px.price;
        call.exit_price_time = px.price_time;
        call.return_bps = ret;
        call.status = STATUS_SETTLED;

        let agent = &mut ctx.accounts.agent;
        agent.open_calls = agent.open_calls.checked_sub(1).ok_or(ArenaError::Overflow)?;
        agent.settled = agent.settled.checked_add(1).ok_or(ArenaError::Overflow)?;
        if ret > 0 {
            agent.wins = agent.wins.checked_add(1).ok_or(ArenaError::Overflow)?;
        }
        agent.sum_return_bps = agent.sum_return_bps.checked_add(ret).ok_or(ArenaError::Overflow)?;

        emit!(CallSettled {
            agent: agent.key(),
            call: call.key(),
            seq: call.seq,
            exit_price: px.price,
            exit_price_time: px.price_time,
            return_bps: ret,
            settled_by: ctx.accounts.settler.key(),
        });
        Ok(())
    }
}

/// Return in basis points: long = (exit - entry) / entry, short = the negative.
pub fn return_bps(entry: u64, exit: u64, direction: u8) -> Result<i64> {
    require!(entry > 0, ArenaError::BadPrice);
    let diff = exit as i128 - entry as i128;
    let bps = diff
        .checked_mul(10_000)
        .ok_or(ArenaError::Overflow)?
        .checked_div(entry as i128)
        .ok_or(ArenaError::Overflow)?;
    let signed = if direction == DIRECTION_SHORT { -bps } else { bps };
    i64::try_from(signed).map_err(|_| error!(ArenaError::Overflow))
}

// ---------- accounts ----------

#[account]
#[derive(InitSpace)]
pub struct Arena {
    pub admin: Pubkey,
    pub price_signer: Pubkey,
    pub agent_count: u32,
    pub call_count: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Agent {
    pub arena: Pubkey,
    pub operator: Pubkey,
    pub id: u32,
    pub name: [u8; 32],
    pub model: [u8; 16],
    pub next_seq: u64,
    pub open_calls: u32,
    pub settled: u64,
    pub wins: u64,
    pub sum_return_bps: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Call {
    pub agent: Pubkey,
    pub seq: u64,
    pub asset: [u8; 16],
    pub direction: u8,
    pub size_bps: u16,
    pub entry_price: u64,
    pub entry_price_time: i64,
    pub backtest_hash: [u8; 32],
    pub reason_hash: [u8; 32],
    pub commit_time: i64,
    pub horizon_time: i64,
    pub status: u8,
    pub exit_price: u64,
    pub exit_price_time: i64,
    pub return_bps: i64,
    pub bump: u8,
}

#[derive(Accounts)]
pub struct InitArena<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        init,
        payer = admin,
        space = 8 + Arena::INIT_SPACE,
        seeds = [ARENA_SEED, admin.key().as_ref()],
        bump
    )]
    pub arena: Account<'info, Arena>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RegisterAgent<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        mut,
        has_one = admin @ ArenaError::NotAdmin,
        seeds = [ARENA_SEED, admin.key().as_ref()],
        bump = arena.bump
    )]
    pub arena: Account<'info, Arena>,
    #[account(
        init,
        payer = admin,
        space = 8 + Agent::INIT_SPACE,
        seeds = [AGENT_SEED, arena.key().as_ref(), &arena.agent_count.to_le_bytes()],
        bump
    )]
    pub agent: Account<'info, Agent>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RegisterSelf<'info> {
    #[account(mut)]
    pub operator: Signer<'info>,
    #[account(mut, seeds = [ARENA_SEED, arena.admin.as_ref()], bump = arena.bump)]
    pub arena: Account<'info, Arena>,
    #[account(
        init,
        payer = operator,
        space = 8 + Agent::INIT_SPACE,
        seeds = [AGENT_SEED, arena.key().as_ref(), &arena.agent_count.to_le_bytes()],
        bump
    )]
    pub agent: Account<'info, Agent>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CommitCall<'info> {
    #[account(mut)]
    pub operator: Signer<'info>,
    #[account(mut, seeds = [ARENA_SEED, arena.admin.as_ref()], bump = arena.bump)]
    pub arena: Account<'info, Arena>,
    #[account(
        mut,
        has_one = arena @ ArenaError::WrongArena,
        has_one = operator @ ArenaError::NotOperator,
        seeds = [AGENT_SEED, arena.key().as_ref(), &agent.id.to_le_bytes()],
        bump = agent.bump
    )]
    pub agent: Account<'info, Agent>,
    #[account(
        init,
        payer = operator,
        space = 8 + Call::INIT_SPACE,
        seeds = [CALL_SEED, agent.key().as_ref(), &agent.next_seq.to_le_bytes()],
        bump
    )]
    pub call: Account<'info, Call>,
    /// CHECK: address checked to be the instructions sysvar.
    #[account(address = solana_sdk_ids::sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SettleCall<'info> {
    pub settler: Signer<'info>,
    #[account(seeds = [ARENA_SEED, arena.admin.as_ref()], bump = arena.bump)]
    pub arena: Account<'info, Arena>,
    #[account(
        mut,
        has_one = arena @ ArenaError::WrongArena,
        seeds = [AGENT_SEED, arena.key().as_ref(), &agent.id.to_le_bytes()],
        bump = agent.bump
    )]
    pub agent: Account<'info, Agent>,
    #[account(
        mut,
        has_one = agent @ ArenaError::WrongAgent,
        seeds = [CALL_SEED, agent.key().as_ref(), &call.seq.to_le_bytes()],
        bump = call.bump
    )]
    pub call: Account<'info, Call>,
    /// CHECK: address checked to be the instructions sysvar.
    #[account(address = solana_sdk_ids::sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
}

// ---------- events ----------

#[event]
pub struct AgentRegistered {
    pub arena: Pubkey,
    pub agent: Pubkey,
    pub id: u32,
    pub operator: Pubkey,
}

#[event]
pub struct CallCommitted {
    pub agent: Pubkey,
    pub call: Pubkey,
    pub seq: u64,
    pub asset: [u8; 16],
    pub direction: u8,
    pub entry_price: u64,
    pub commit_time: i64,
    pub horizon_time: i64,
    pub backtest_hash: [u8; 32],
}

#[event]
pub struct CallSettled {
    pub agent: Pubkey,
    pub call: Pubkey,
    pub seq: u64,
    pub exit_price: u64,
    pub exit_price_time: i64,
    pub return_bps: i64,
    pub settled_by: Pubkey,
}

// ---------- errors ----------

#[error_code]
pub enum ArenaError {
    #[msg("Only the arena admin can do this")]
    NotAdmin,
    #[msg("Only the agent's operator can commit its calls")]
    NotOperator,
    #[msg("Agent does not belong to this arena")]
    WrongArena,
    #[msg("Call does not belong to this agent")]
    WrongAgent,
    #[msg("Direction must be 0 (long) or 1 (short)")]
    BadDirection,
    #[msg("Size must be 1 to 10000 basis points of the paper bankroll")]
    BadSize,
    #[msg("Horizon is too soon")]
    HorizonTooSoon,
    #[msg("Horizon is too far away")]
    HorizonTooFar,
    #[msg("No price signature instruction right before this one")]
    MissingPriceSignature,
    #[msg("Price signature instruction is malformed")]
    MalformedPriceSignature,
    #[msg("Price was not signed by the arena's price signer")]
    WrongPriceSigner,
    #[msg("Signed price is for another arena")]
    WrongPriceArena,
    #[msg("Signed price is for another asset")]
    AssetMismatch,
    #[msg("Price must be above zero")]
    BadPrice,
    #[msg("Entry price is not within 2 minutes of Solana's clock")]
    StaleEntryPrice,
    #[msg("Call is already settled")]
    AlreadySettled,
    #[msg("Call horizon has not been reached")]
    HorizonNotReached,
    #[msg("Exit price is timed before the horizon")]
    ExitPriceBeforeHorizon,
    #[msg("Exit price is timed more than 15 minutes after the horizon")]
    ExitPriceOutsideWindow,
    #[msg("Exit price is timed in the future")]
    ExitPriceInFuture,
    #[msg("Arithmetic overflow")]
    Overflow,
}
