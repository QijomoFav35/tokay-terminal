//! End-to-end tests of the arena program in LiteSVM, with real Ed25519 precompile
//! verification and a controllable Solana clock.

use {
    anchor_lang::{
        prelude::Pubkey,
        solana_program::{
            instruction::{AccountMeta, Instruction},
            system_program,
        },
        AccountDeserialize, InstructionData, ToAccountMetas,
    },
    arena::{price::encode_price_message, Agent, Arena, Call, STATUS_OPEN, STATUS_SETTLED},
    ed25519_dalek::{Signer as _, SigningKey},
    litesvm::LiteSVM,
    solana_clock::Clock,
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
};

const T0: i64 = 1_765_800_000; // a fixed unix time for the test clock
const NVDA: [u8; 16] = *b"NVDAx\0\0\0\0\0\0\0\0\0\0\0";
const TSLA: [u8; 16] = *b"TSLAx\0\0\0\0\0\0\0\0\0\0\0";
const PX: u64 = 180_00000000; // $180.00 at 1e8

struct Env {
    svm: LiteSVM,
    admin: Keypair,
    operator: Keypair,
    signer: SigningKey,
    arena: Pubkey,
    agent: Pubkey,
}

fn pid() -> Pubkey {
    arena::id()
}

fn set_time(svm: &mut LiteSVM, t: i64) {
    let mut c: Clock = svm.get_sysvar();
    c.unix_timestamp = t;
    c.slot += 1;
    svm.set_sysvar(&c);
    svm.expire_blockhash();
}

fn send(svm: &mut LiteSVM, ixs: &[Instruction], payer: &Keypair, signers: &[&Keypair]) -> Result<(), String> {
    let bh = svm.latest_blockhash();
    let msg = Message::new_with_blockhash(ixs, Some(&payer.pubkey()), &bh);
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), signers).unwrap();
    svm.send_transaction(tx).map(|_| ()).map_err(|e| format!("{:?}\n{}", e.err, e.meta.logs.join("\n")))
}

fn expect_err(r: Result<(), String>, code: &str) {
    match r {
        Ok(()) => panic!("expected failure {code}, but the transaction succeeded"),
        Err(e) => assert!(e.contains(code), "expected {code}, got:\n{e}"),
    }
}

fn ed25519_ix(key: &SigningKey, msg: &[u8]) -> Instruction {
    let sig = key.sign(msg).to_bytes();
    let pk = key.verifying_key().to_bytes();
    let (sig_off, pk_off, msg_off) = (16u16, 80u16, 112u16);
    let mut d = vec![1u8, 0u8];
    for v in [sig_off, u16::MAX, pk_off, u16::MAX, msg_off, msg.len() as u16, u16::MAX] {
        d.extend_from_slice(&v.to_le_bytes());
    }
    d.extend_from_slice(&sig);
    d.extend_from_slice(&pk);
    d.extend_from_slice(msg);
    Instruction { program_id: solana_sdk_ids::ed25519_program::ID, accounts: vec![], data: d }
}

fn price_ix(key: &SigningKey, arena: &Pubkey, asset: [u8; 16], price: u64, t: i64) -> Instruction {
    ed25519_ix(key, &encode_price_message(arena, &asset, price, t))
}

fn read<T: AccountDeserialize>(svm: &LiteSVM, k: &Pubkey) -> T {
    let a = svm.get_account(k).unwrap();
    T::try_deserialize(&mut a.data.as_slice()).unwrap()
}

fn agent_pda(arena: &Pubkey, id: u32) -> Pubkey {
    Pubkey::find_program_address(&[b"agent", arena.as_ref(), &id.to_le_bytes()], &pid()).0
}

fn call_pda(agent: &Pubkey, seq: u64) -> Pubkey {
    Pubkey::find_program_address(&[b"call", agent.as_ref(), &seq.to_le_bytes()], &pid()).0
}

fn setup() -> Env {
    let mut svm = LiteSVM::new();
    let so = include_bytes!(concat!(env!("CARGO_TARGET_TMPDIR"), "/../deploy/arena.so"));
    svm.add_program(pid(), so).unwrap();
    set_time(&mut svm, T0);

    let admin = Keypair::new();
    let operator = Keypair::new();
    svm.airdrop(&admin.pubkey(), 10_000_000_000).unwrap();
    svm.airdrop(&operator.pubkey(), 10_000_000_000).unwrap();
    let signer = SigningKey::from_bytes(&[7u8; 32]);
    let signer_pk = Pubkey::new_from_array(signer.verifying_key().to_bytes());

    let arena = Pubkey::find_program_address(&[b"arena", admin.pubkey().as_ref()], &pid()).0;
    let ix = Instruction::new_with_bytes(
        pid(),
        &arena::instruction::InitArena { price_signer: signer_pk }.data(),
        arena::accounts::InitArena { admin: admin.pubkey(), arena, system_program: system_program::ID }
            .to_account_metas(None),
    );
    send(&mut svm, &[ix], &admin, &[&admin]).unwrap();

    let agent = agent_pda(&arena, 0);
    let mut name = [0u8; 32];
    name[..5].copy_from_slice(b"Groqy");
    let mut model = [0u8; 16];
    model[..4].copy_from_slice(b"Groq");
    let ix = Instruction::new_with_bytes(
        pid(),
        &arena::instruction::RegisterAgent { operator: operator.pubkey(), name, model }.data(),
        arena::accounts::RegisterAgent { admin: admin.pubkey(), arena, agent, system_program: system_program::ID }
            .to_account_metas(None),
    );
    send(&mut svm, &[ix], &admin, &[&admin]).unwrap();

    Env { svm, admin, operator, signer, arena, agent }
}

struct CommitArgs {
    asset: [u8; 16],
    direction: u8,
    size_bps: u16,
    horizon: i64,
}

fn commit_ix(e: &Env, seq: u64, a: &CommitArgs, operator: &Pubkey) -> Instruction {
    Instruction::new_with_bytes(
        pid(),
        &arena::instruction::CommitCall {
            asset: a.asset,
            direction: a.direction,
            size_bps: a.size_bps,
            horizon_time: a.horizon,
            backtest_hash: [0xAB; 32],
            reason_hash: [0xCD; 32],
        }
        .data(),
        arena::accounts::CommitCall {
            operator: *operator,
            arena: e.arena,
            agent: e.agent,
            call: call_pda(&e.agent, seq),
            instructions: solana_sdk_ids::sysvar::instructions::ID,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    )
}

fn settle_ix(e: &Env, seq: u64, settler: &Pubkey) -> Instruction {
    Instruction::new_with_bytes(
        pid(),
        &arena::instruction::SettleCall {}.data(),
        arena::accounts::SettleCall {
            settler: *settler,
            arena: e.arena,
            agent: e.agent,
            call: call_pda(&e.agent, seq),
            instructions: solana_sdk_ids::sysvar::instructions::ID,
        }
        .to_account_metas(None),
    )
}

fn long_1h() -> CommitArgs {
    CommitArgs { asset: NVDA, direction: 0, size_bps: 500, horizon: T0 + 3600 }
}

/// Commits call `seq` with a fresh price signed at T0.
fn commit_ok(e: &mut Env, seq: u64, a: &CommitArgs) {
    let p = price_ix(&e.signer, &e.arena, a.asset, PX, T0);
    let c = commit_ix(e, seq, a, &e.operator.pubkey());
    let op = e.operator.insecure_clone();
    send(&mut e.svm, &[p, c], &op, &[&op]).unwrap();
}

fn settle(e: &mut Env, seq: u64, exit: u64, price_time: i64) -> Result<(), String> {
    let asset = read::<Call>(&e.svm, &call_pda(&e.agent, seq)).asset;
    let settler = Keypair::new();
    e.svm.airdrop(&settler.pubkey(), 1_000_000_000).unwrap();
    let p = price_ix(&e.signer, &e.arena, asset, exit, price_time);
    let s = settle_ix(e, seq, &settler.pubkey());
    send(&mut e.svm, &[p, s], &settler, &[&settler])
}

// ---------------- happy paths ----------------

#[test]
fn commit_records_call_with_chain_time() {
    let mut e = setup();
    commit_ok(&mut e, 0, &long_1h());
    let c: Call = read(&e.svm, &call_pda(&e.agent, 0));
    assert_eq!(c.entry_price, PX);
    assert_eq!(c.entry_price_time, T0);
    assert_eq!(c.commit_time, T0);
    assert_eq!(c.horizon_time, T0 + 3600);
    assert_eq!(c.backtest_hash, [0xAB; 32]);
    assert_eq!(c.status, STATUS_OPEN);
    let a: Agent = read(&e.svm, &e.agent);
    assert_eq!((a.next_seq, a.open_calls), (1, 1));
    let ar: Arena = read(&e.svm, &e.arena);
    assert_eq!(ar.call_count, 1);
}

#[test]
fn long_win_settles_and_updates_stats() {
    let mut e = setup();
    commit_ok(&mut e, 0, &long_1h());
    set_time(&mut e.svm, T0 + 3700);
    settle(&mut e, 0, 189_00000000, T0 + 3600).unwrap(); // +5%
    let c: Call = read(&e.svm, &call_pda(&e.agent, 0));
    assert_eq!(c.status, STATUS_SETTLED);
    assert_eq!(c.return_bps, 500);
    let a: Agent = read(&e.svm, &e.agent);
    assert_eq!((a.settled, a.wins, a.sum_return_bps, a.open_calls), (1, 1, 500, 0));
}

#[test]
fn short_scores_negated_and_losses_count() {
    let mut e = setup();
    commit_ok(&mut e, 0, &CommitArgs { direction: 1, ..long_1h() });
    set_time(&mut e.svm, T0 + 3600);
    settle(&mut e, 0, 189_00000000, T0 + 3600).unwrap(); // price up 5%, short loses
    let c: Call = read(&e.svm, &call_pda(&e.agent, 0));
    assert_eq!(c.return_bps, -500);
    let a: Agent = read(&e.svm, &e.agent);
    assert_eq!((a.settled, a.wins, a.sum_return_bps), (1, 0, -500));
}

#[test]
fn anyone_can_settle_and_seq_increments() {
    let mut e = setup();
    commit_ok(&mut e, 0, &long_1h());
    commit_ok(&mut e, 1, &CommitArgs { asset: TSLA, ..long_1h() });
    let a: Agent = read(&e.svm, &e.agent);
    assert_eq!((a.next_seq, a.open_calls), (2, 2));
    set_time(&mut e.svm, T0 + 3700);
    settle(&mut e, 1, PX, T0 + 3601).unwrap(); // random settler, flat result
    let c: Call = read(&e.svm, &call_pda(&e.agent, 1));
    assert_eq!(c.return_bps, 0);
    let a: Agent = read(&e.svm, &e.agent);
    assert_eq!((a.open_calls, a.wins), (1, 0));
}

// ---------------- commit refusals ----------------

#[test]
fn refuses_commit_without_price_signature() {
    let mut e = setup();
    let c = commit_ix(&e, 0, &long_1h(), &e.operator.pubkey());
    let op = e.operator.insecure_clone();
    expect_err(send(&mut e.svm, &[c], &op, &[&op]), "MissingPriceSignature");
}

#[test]
fn refuses_wrong_price_signer() {
    let mut e = setup();
    let rogue = SigningKey::from_bytes(&[9u8; 32]);
    let p = price_ix(&rogue, &e.arena, NVDA, PX, T0);
    let c = commit_ix(&e, 0, &long_1h(), &e.operator.pubkey());
    let op = e.operator.insecure_clone();
    expect_err(send(&mut e.svm, &[p, c], &op, &[&op]), "WrongPriceSigner");
}

#[test]
fn refuses_forged_signature_at_precompile() {
    let mut e = setup();
    let mut p = price_ix(&e.signer, &e.arena, NVDA, PX, T0);
    let last = p.data.len() - 9; // flip a byte of the signed price
    p.data[last] ^= 1;
    let c = commit_ix(&e, 0, &long_1h(), &e.operator.pubkey());
    let op = e.operator.insecure_clone();
    let r = send(&mut e.svm, &[p, c], &op, &[&op]);
    assert!(r.is_err(), "tampered price must fail signature verification");
    assert!(svm_has_no_call(&e, 0));
}

fn svm_has_no_call(e: &Env, seq: u64) -> bool {
    e.svm.get_account(&call_pda(&e.agent, seq)).map(|a| a.data.is_empty()).unwrap_or(true)
}

#[test]
fn refuses_stale_entry_price() {
    let mut e = setup();
    let p = price_ix(&e.signer, &e.arena, NVDA, PX, T0 - 121);
    let c = commit_ix(&e, 0, &long_1h(), &e.operator.pubkey());
    let op = e.operator.insecure_clone();
    expect_err(send(&mut e.svm, &[p, c], &op, &[&op]), "StaleEntryPrice");
}

#[test]
fn refuses_future_dated_entry_price() {
    let mut e = setup();
    let p = price_ix(&e.signer, &e.arena, NVDA, PX, T0 + 121);
    let c = commit_ix(&e, 0, &long_1h(), &e.operator.pubkey());
    let op = e.operator.insecure_clone();
    expect_err(send(&mut e.svm, &[p, c], &op, &[&op]), "StaleEntryPrice");
}

#[test]
fn refuses_late_commit_after_horizon_window() {
    // A "late" commit, one whose horizon is already here, is refused.
    let mut e = setup();
    let p = price_ix(&e.signer, &e.arena, NVDA, PX, T0);
    let c = commit_ix(&e, 0, &CommitArgs { horizon: T0 + 30, ..long_1h() }, &e.operator.pubkey());
    let op = e.operator.insecure_clone();
    expect_err(send(&mut e.svm, &[p, c], &op, &[&op]), "HorizonTooSoon");
}

#[test]
fn refuses_horizon_too_far() {
    let mut e = setup();
    let p = price_ix(&e.signer, &e.arena, NVDA, PX, T0);
    let c = commit_ix(&e, 0, &CommitArgs { horizon: T0 + 8 * 86_400, ..long_1h() }, &e.operator.pubkey());
    let op = e.operator.insecure_clone();
    expect_err(send(&mut e.svm, &[p, c], &op, &[&op]), "HorizonTooFar");
}

#[test]
fn refuses_price_for_other_asset() {
    let mut e = setup();
    let p = price_ix(&e.signer, &e.arena, TSLA, PX, T0);
    let c = commit_ix(&e, 0, &long_1h(), &e.operator.pubkey());
    let op = e.operator.insecure_clone();
    expect_err(send(&mut e.svm, &[p, c], &op, &[&op]), "AssetMismatch");
}

#[test]
fn refuses_price_signed_for_other_arena() {
    let mut e = setup();
    let other = Pubkey::new_unique();
    let p = price_ix(&e.signer, &other, NVDA, PX, T0);
    let c = commit_ix(&e, 0, &long_1h(), &e.operator.pubkey());
    let op = e.operator.insecure_clone();
    expect_err(send(&mut e.svm, &[p, c], &op, &[&op]), "WrongPriceArena");
}

#[test]
fn refuses_commit_by_non_operator() {
    let mut e = setup();
    let intruder = Keypair::new();
    e.svm.airdrop(&intruder.pubkey(), 1_000_000_000).unwrap();
    let p = price_ix(&e.signer, &e.arena, NVDA, PX, T0);
    let c = commit_ix(&e, 0, &long_1h(), &intruder.pubkey());
    expect_err(send(&mut e.svm, &[p, c], &intruder, &[&intruder]), "NotOperator");
}

#[test]
fn refuses_bad_direction_and_size() {
    let mut e = setup();
    let op = e.operator.insecure_clone();
    let p = price_ix(&e.signer, &e.arena, NVDA, PX, T0);
    let c = commit_ix(&e, 0, &CommitArgs { direction: 2, ..long_1h() }, &op.pubkey());
    expect_err(send(&mut e.svm, &[p.clone(), c], &op, &[&op]), "BadDirection");
    let c = commit_ix(&e, 0, &CommitArgs { size_bps: 10_001, ..long_1h() }, &op.pubkey());
    expect_err(send(&mut e.svm, &[p, c], &op, &[&op]), "BadSize");
}

#[test]
fn refuses_signature_data_pointing_outside_the_precompile() {
    // The offsets must reference the Ed25519 instruction's own data, so a
    // signature over one message cannot be paired with different bytes elsewhere.
    let mut e = setup();
    let mut p = price_ix(&e.signer, &e.arena, NVDA, PX, T0);
    p.data[14..16].copy_from_slice(&1u16.to_le_bytes()); // message_instruction_index = 1
    let c = commit_ix(&e, 0, &long_1h(), &e.operator.pubkey());
    let op = e.operator.insecure_clone();
    assert!(send(&mut e.svm, &[p, c], &op, &[&op]).is_err());
    assert!(svm_has_no_call(&e, 0));
}

// ---------------- settle refusals ----------------

#[test]
fn refuses_early_settle() {
    let mut e = setup();
    commit_ok(&mut e, 0, &long_1h());
    set_time(&mut e.svm, T0 + 3599);
    expect_err(settle(&mut e, 0, PX, T0 + 3599), "HorizonNotReached");
}

#[test]
fn refuses_exit_price_timed_before_horizon() {
    let mut e = setup();
    commit_ok(&mut e, 0, &long_1h());
    set_time(&mut e.svm, T0 + 3700);
    expect_err(settle(&mut e, 0, PX, T0 + 3599), "ExitPriceBeforeHorizon");
}

#[test]
fn refuses_cherry_picked_late_exit_price() {
    let mut e = setup();
    commit_ok(&mut e, 0, &long_1h());
    set_time(&mut e.svm, T0 + 3600 + 5000);
    expect_err(settle(&mut e, 0, PX, T0 + 3600 + 901), "ExitPriceOutsideWindow");
}

#[test]
fn late_settle_works_with_price_timed_at_horizon() {
    // The scheduler may run late; it settles with the CoinGecko price at the horizon.
    let mut e = setup();
    commit_ok(&mut e, 0, &long_1h());
    set_time(&mut e.svm, T0 + 3600 + 86_400);
    settle(&mut e, 0, 171_00000000, T0 + 3600).unwrap(); // -5%
    let c: Call = read(&e.svm, &call_pda(&e.agent, 0));
    assert_eq!(c.return_bps, -500);
}

#[test]
fn refuses_future_dated_exit_price() {
    let mut e = setup();
    commit_ok(&mut e, 0, &long_1h());
    set_time(&mut e.svm, T0 + 3600);
    expect_err(settle(&mut e, 0, PX, T0 + 3700), "ExitPriceInFuture");
}

#[test]
fn refuses_double_settle() {
    let mut e = setup();
    commit_ok(&mut e, 0, &long_1h());
    set_time(&mut e.svm, T0 + 3600);
    settle(&mut e, 0, 189_00000000, T0 + 3600).unwrap();
    set_time(&mut e.svm, T0 + 3610);
    expect_err(settle(&mut e, 0, 100_00000000, T0 + 3605), "AlreadySettled");
    let a: Agent = read(&e.svm, &e.agent);
    assert_eq!(a.settled, 1);
}

#[test]
fn refuses_settle_with_wrong_signer() {
    let mut e = setup();
    commit_ok(&mut e, 0, &long_1h());
    set_time(&mut e.svm, T0 + 3600);
    let rogue = SigningKey::from_bytes(&[9u8; 32]);
    let p = price_ix(&rogue, &e.arena, NVDA, 999_00000000, T0 + 3600);
    let s = settle_ix(&e, 0, &e.admin.pubkey());
    let admin = e.admin.insecure_clone();
    expect_err(send(&mut e.svm, &[p, s], &admin, &[&admin]), "WrongPriceSigner");
}

#[test]
fn refuses_non_admin_agent_registration() {
    let mut e = setup();
    let intruder = Keypair::new();
    e.svm.airdrop(&intruder.pubkey(), 1_000_000_000).unwrap();
    let agent = agent_pda(&e.arena, 1);
    let ix = Instruction::new_with_bytes(
        pid(),
        &arena::instruction::RegisterAgent { operator: intruder.pubkey(), name: [0; 32], model: [0; 16] }.data(),
        vec![
            AccountMeta::new(intruder.pubkey(), true),
            AccountMeta::new(e.arena, false),
            AccountMeta::new(agent, false),
            AccountMeta::new_readonly(system_program::ID, false),
        ],
    );
    assert!(send(&mut e.svm, &[ix], &intruder, &[&intruder]).is_err());
}

// ---------------- pure math ----------------

#[test]
fn return_math() {
    assert_eq!(arena::return_bps(100, 105, 0).unwrap(), 500);
    assert_eq!(arena::return_bps(100, 105, 1).unwrap(), -500);
    assert_eq!(arena::return_bps(200_00000000, 199_00000000, 0).unwrap(), -50);
    assert_eq!(arena::return_bps(u64::MAX, 1, 0).unwrap(), -9_999);
}

#[test]
fn anyone_can_register_their_own_agent_and_commit() {
    let mut e = setup();
    let stranger = Keypair::new();
    e.svm.airdrop(&stranger.pubkey(), 1_000_000_000).unwrap();
    let agent = agent_pda(&e.arena, 1);
    let mut name = [0u8; 32];
    name[..8].copy_from_slice(b"Stranger");
    let ix = Instruction::new_with_bytes(
        pid(),
        &arena::instruction::RegisterSelf { name, model: [0; 16] }.data(),
        arena::accounts::RegisterSelf { operator: stranger.pubkey(), arena: e.arena, agent, system_program: system_program::ID }
            .to_account_metas(None),
    );
    send(&mut e.svm, &[ix], &stranger, &[&stranger]).unwrap();
    let a: Agent = read(&e.svm, &agent);
    assert_eq!(a.operator, stranger.pubkey());
    assert_eq!(a.id, 1);
    let ar: Arena = read(&e.svm, &e.arena);
    assert_eq!(ar.agent_count, 2);

    // The stranger's agent commits with an arena-signed price, like any other.
    let call = call_pda(&agent, 0);
    let p = price_ix(&e.signer, &e.arena, NVDA, PX, T0);
    let c = Instruction::new_with_bytes(
        pid(),
        &arena::instruction::CommitCall {
            asset: NVDA, direction: 1, size_bps: 300, horizon_time: T0 + 3600,
            backtest_hash: [1; 32], reason_hash: [2; 32],
        }
        .data(),
        arena::accounts::CommitCall {
            operator: stranger.pubkey(), arena: e.arena, agent, call,
            instructions: solana_sdk_ids::sysvar::instructions::ID, system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    send(&mut e.svm, &[p, c], &stranger, &[&stranger]).unwrap();
    assert_eq!(read::<Call>(&e.svm, &call).direction, 1);

    // ...but it cannot sign for the house agent.
    let p = price_ix(&e.signer, &e.arena, NVDA, PX, T0);
    let c = commit_ix(&e, 0, &long_1h(), &stranger.pubkey());
    expect_err(send(&mut e.svm, &[p, c], &stranger, &[&stranger]), "NotOperator");
}
