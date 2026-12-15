//! End-to-end tests of the options program in LiteSVM, with real Ed25519 precompile
//! verification, the real SPL Token program and a controllable clock.

use {
    anchor_lang::{
        prelude::Pubkey,
        solana_program::{
            instruction::Instruction,
            system_program,
        },
        AccountDeserialize, InstructionData, ToAccountMetas,
    },
    ed25519_dalek::{Signer as _, SigningKey},
    litesvm::LiteSVM,
    options::{
        payout_for,
        signed::{encode_price, encode_quote},
        Limits, Pool, Position, SIDE_CALL, SIDE_PUT, STATUS_OPEN, STATUS_REFUNDED, STATUS_SETTLED,
    },
    solana_account::Account,
    solana_clock::Clock,
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_program_option::COption,
    solana_program_pack::Pack,
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
    spl_token_interface::state::{Account as TokenAcc, AccountState, Mint},
};

const T0: i64 = 1_765_800_000;
const HOUR: i64 = 3600;
const NVDA: [u8; 16] = *b"NVDAx\0\0\0\0\0\0\0\0\0\0\0";
const TSLA: [u8; 16] = *b"TSLAx\0\0\0\0\0\0\0\0\0\0\0";
const USD: u64 = 1_000_000; // test USDC has 6 decimals
const PX: u64 = 100_000_000; // $1.00 at 1e8
const POOL_CAPITAL: u64 = 100_000 * USD;

fn pid() -> Pubkey { options::id() }
fn token_pid() -> Pubkey { spl_token_interface::ID }

struct Env {
    svm: LiteSVM,
    authority: Keypair,
    signer: SigningKey,
    mint: Pubkey,
    pool: Pubkey,
    vault: Pubkey,
    buyer: Keypair,
    buyer_token: Pubkey,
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

fn read<T: AccountDeserialize>(svm: &LiteSVM, k: &Pubkey) -> T {
    let a = svm.get_account(k).unwrap();
    T::try_deserialize(&mut a.data.as_slice()).unwrap()
}

fn balance(svm: &LiteSVM, k: &Pubkey) -> u64 {
    TokenAcc::unpack(&svm.get_account(k).unwrap().data).unwrap().amount
}

fn put_mint(svm: &mut LiteSVM, authority: &Pubkey) -> Pubkey {
    let k = Pubkey::new_unique();
    let mut data = vec![0u8; Mint::LEN];
    Mint { mint_authority: COption::Some(*authority), supply: 0, decimals: 6, is_initialized: true, freeze_authority: COption::None }
        .pack_into_slice(&mut data);
    svm.set_account(k, Account { lamports: 1_000_000_000, data, owner: token_pid(), executable: false, rent_epoch: 0 }).unwrap();
    k
}

fn put_token(svm: &mut LiteSVM, mint: &Pubkey, owner: &Pubkey, amount: u64) -> Pubkey {
    let k = Pubkey::new_unique();
    let mut data = vec![0u8; TokenAcc::LEN];
    TokenAcc { mint: *mint, owner: *owner, amount, delegate: COption::None, state: AccountState::Initialized, is_native: COption::None, delegated_amount: 0, close_authority: COption::None }
        .pack_into_slice(&mut data);
    svm.set_account(k, Account { lamports: 1_000_000_000, data, owner: token_pid(), executable: false, rent_epoch: 0 }).unwrap();
    k
}

fn limits() -> Limits { Limits { max_locked_bps: 5_000, max_asset_bps: 1_500, max_position_bps: 200 } }

fn setup() -> Env {
    let mut svm = LiteSVM::new();
    let so = include_bytes!(concat!(env!("CARGO_TARGET_TMPDIR"), "/../deploy/options.so"));
    svm.add_program(pid(), so).unwrap();
    set_time(&mut svm, T0);

    let authority = Keypair::new();
    let buyer = Keypair::new();
    svm.airdrop(&authority.pubkey(), 10_000_000_000).unwrap();
    svm.airdrop(&buyer.pubkey(), 10_000_000_000).unwrap();
    let signer = SigningKey::from_bytes(&[7u8; 32]);
    let signer_pk = Pubkey::new_from_array(signer.verifying_key().to_bytes());

    let mint = put_mint(&mut svm, &authority.pubkey());
    let pool = Pubkey::find_program_address(&[b"pool"], &pid()).0;
    let vault = Pubkey::find_program_address(&[b"vault", pool.as_ref()], &pid()).0;
    let ix = Instruction::new_with_bytes(
        pid(),
        &options::instruction::InitPool { price_signer: signer_pk, limits: limits() }.data(),
        options::accounts::InitPool { authority: authority.pubkey(), pool, mint, vault, token_program: token_pid(), system_program: system_program::ID }
            .to_account_metas(None),
    );
    send(&mut svm, &[ix], &authority, &[&authority]).unwrap();

    let auth_token = put_token(&mut svm, &mint, &authority.pubkey(), POOL_CAPITAL);
    let ix = Instruction::new_with_bytes(
        pid(),
        &options::instruction::FundPool { amount: POOL_CAPITAL }.data(),
        options::accounts::FundPool { authority: authority.pubkey(), pool, vault, authority_token: auth_token, token_program: token_pid() }
            .to_account_metas(None),
    );
    send(&mut svm, &[ix], &authority, &[&authority]).unwrap();

    let buyer_token = put_token(&mut svm, &mint, &buyer.pubkey(), 1_000 * USD);
    Env { svm, authority, signer, mint, pool, vault, buyer, buyer_token }
}

fn position_pda(pool: &Pubkey, id: u64) -> Pubkey {
    Pubkey::find_program_address(&[b"position", pool.as_ref(), &id.to_le_bytes()], &pid()).0
}

#[derive(Clone)]
struct Q {
    asset: [u8; 16],
    side: u8,
    strike: u64,
    width: u64,
    expiry: i64,
    cost: u64,
    valid_until: i64,
    buyer: Pubkey,
    id: u64,
    max_payout: u64,
}

/// A 1-hour capped call, strike $1.00, cap $0.10 wide, $1,000 max payout, costs $100.
fn call_q(e: &Env, id: u64) -> Q {
    Q { asset: NVDA, side: SIDE_CALL, strike: PX, width: PX / 10, expiry: T0 + HOUR, cost: 100 * USD, valid_until: T0 + 30, buyer: e.buyer.pubkey(), id, max_payout: 1_000 * USD }
}

fn quote_msg(pool: &Pubkey, q: &Q) -> Vec<u8> {
    encode_quote(pool, &q.asset, q.side, q.strike, q.width, q.expiry, q.cost, q.valid_until, &q.buyer, q.id, q.max_payout).to_vec()
}

fn buy_ix(e: &Env, id: u64, buyer: &Pubkey, buyer_token: &Pubkey) -> Instruction {
    Instruction::new_with_bytes(
        pid(),
        &options::instruction::Buy { quote_id: id }.data(),
        options::accounts::Buy {
            buyer: *buyer, pool: e.pool, vault: e.vault, buyer_token: *buyer_token, position: position_pda(&e.pool, id),
            instructions: solana_sdk_ids::sysvar::instructions::ID, token_program: token_pid(), system_program: system_program::ID,
        }
        .to_account_metas(None),
    )
}

fn buy(e: &mut Env, q: &Q) -> Result<(), String> {
    let sig = ed25519_ix(&e.signer, &quote_msg(&e.pool, q));
    let b = buy_ix(e, q.id, &e.buyer.pubkey(), &e.buyer_token);
    let buyer = e.buyer.insecure_clone();
    send(&mut e.svm, &[sig, b], &buyer, &[&buyer])
}

fn settle_ix(e: &Env, id: u64, buyer_token: &Pubkey, refund: bool) -> Instruction {
    let accounts = options::accounts::Settle {
        pool: e.pool, vault: e.vault, position: position_pda(&e.pool, id), buyer_token: *buyer_token,
        instructions: solana_sdk_ids::sysvar::instructions::ID, token_program: token_pid(),
    }
    .to_account_metas(None);
    let data = if refund { options::instruction::RefundUnsettled {}.data() } else { options::instruction::Settle {}.data() };
    Instruction::new_with_bytes(pid(), &data, accounts)
}

/// Settles position `id` from a fresh, unrelated wallet (settlement is permissionless).
fn settle(e: &mut Env, id: u64, asset: [u8; 16], price: u64, price_time: i64) -> Result<(), String> {
    let anyone = Keypair::new();
    e.svm.airdrop(&anyone.pubkey(), 1_000_000_000).unwrap();
    let sig = ed25519_ix(&e.signer, &encode_price(&e.pool, &asset, price, price_time));
    let s = settle_ix(e, id, &e.buyer_token, false);
    send(&mut e.svm, &[sig, s], &anyone, &[&anyone])
}

// ---------------- happy paths ----------------

#[test]
fn buy_locks_max_payout_and_takes_premium() {
    let mut e = setup();
    let q = call_q(&e, 1);
    buy(&mut e, &q).unwrap();
    assert_eq!(balance(&e.svm, &e.buyer_token), 900 * USD);
    assert_eq!(balance(&e.svm, &e.vault), POOL_CAPITAL + 100 * USD);
    let pool: Pool = read(&e.svm, &e.pool);
    assert_eq!(pool.locked, 1_000 * USD);
    assert_eq!(pool.positions_opened, 1);
    let p: Position = read(&e.svm, &position_pda(&e.pool, 1));
    assert_eq!((p.status, p.buyer, p.cost, p.max_payout, p.expiry), (STATUS_OPEN, e.buyer.pubkey(), 100 * USD, 1_000 * USD, T0 + HOUR));
}

#[test]
fn call_settles_in_the_money_partly_and_unlocks() {
    let mut e = setup();
    { let q = call_q(&e, 1); buy(&mut e, &q) }.unwrap();
    set_time(&mut e.svm, T0 + HOUR);
    // Settles at $1.04: 4 of the 10 cents of cap width, so 40% of $1,000.
    settle(&mut e, 1, NVDA, 104_000_000, T0 + HOUR).unwrap();
    assert_eq!(balance(&e.svm, &e.buyer_token), 900 * USD + 400 * USD);
    let p: Position = read(&e.svm, &position_pda(&e.pool, 1));
    assert_eq!((p.status, p.payout, p.settle_price), (STATUS_SETTLED, 400 * USD, 104_000_000));
    assert_eq!(read::<Pool>(&e.svm, &e.pool).locked, 0);
}

#[test]
fn call_pays_at_most_the_cap_and_nothing_out_of_the_money() {
    let mut e = setup();
    { let q = call_q(&e, 1); buy(&mut e, &q) }.unwrap();
    { let q = call_q(&e, 2); buy(&mut e, &q) }.unwrap();
    set_time(&mut e.svm, T0 + HOUR);
    settle(&mut e, 1, NVDA, 500_000_000, T0 + HOUR).unwrap(); // far above the cap
    assert_eq!(read::<Position>(&e.svm, &position_pda(&e.pool, 1)).payout, 1_000 * USD);
    let before = balance(&e.svm, &e.buyer_token);
    // Second position settles below strike: nothing paid. Fresh time so the identical tx differs.
    settle(&mut e, 2, NVDA, 90_000_000, T0 + HOUR).unwrap();
    assert_eq!(balance(&e.svm, &e.buyer_token), before);
    assert_eq!(read::<Position>(&e.svm, &position_pda(&e.pool, 2)).payout, 0);
}

#[test]
fn put_pays_when_price_falls() {
    let mut e = setup();
    let mut q = call_q(&e, 1);
    q.side = SIDE_PUT;
    buy(&mut e, &q).unwrap();
    set_time(&mut e.svm, T0 + HOUR);
    settle(&mut e, 1, NVDA, 97_500_000, T0 + HOUR).unwrap(); // 2.5 cents in the money: 25%
    assert_eq!(read::<Position>(&e.svm, &position_pda(&e.pool, 1)).payout, 250 * USD);
}

#[test]
fn refund_after_a_day_without_settlement() {
    let mut e = setup();
    { let q = call_q(&e, 1); buy(&mut e, &q) }.unwrap();
    let anyone = Keypair::new();
    e.svm.airdrop(&anyone.pubkey(), 1_000_000_000).unwrap();
    set_time(&mut e.svm, T0 + HOUR + 24 * HOUR);
    let ixs = vec![settle_ix(&e, 1, &e.buyer_token, true)];
    expect_err(send(&mut e.svm, &ixs, &anyone, &[&anyone]), "RefundTooEarly");
    set_time(&mut e.svm, T0 + HOUR + 24 * HOUR + 1);
    let ixs = vec![settle_ix(&e, 1, &e.buyer_token, true)];
    send(&mut e.svm, &ixs, &anyone, &[&anyone]).unwrap();
    assert_eq!(balance(&e.svm, &e.buyer_token), 1_000 * USD);
    assert_eq!(read::<Position>(&e.svm, &position_pda(&e.pool, 1)).status, STATUS_REFUNDED);
    assert_eq!(read::<Pool>(&e.svm, &e.pool).locked, 0);
}

#[test]
fn payout_math_rounds_down_and_stays_capped() {
    assert_eq!(payout_for(SIDE_CALL, 100, 10, 1_000, 103), 300);
    assert_eq!(payout_for(SIDE_CALL, 100, 10, 1_000, 99), 0);
    assert_eq!(payout_for(SIDE_PUT, 100, 10, 1_000, 0), 1_000);
    assert_eq!(payout_for(SIDE_CALL, 100, 3, 10, 101), 3); // 10/3 = 3.33 rounds down
    assert_eq!(payout_for(SIDE_CALL, 1, u64::MAX, u64::MAX, u64::MAX), u64::MAX - 1);
}

// ---------------- refused quotes ----------------

#[test]
fn quote_signed_by_another_key_is_refused() {
    let mut e = setup();
    let q = call_q(&e, 1);
    let forger = SigningKey::from_bytes(&[9u8; 32]);
    let sig = ed25519_ix(&forger, &quote_msg(&e.pool, &q));
    let b = buy_ix(&e, 1, &e.buyer.pubkey(), &e.buyer_token);
    let buyer = e.buyer.insecure_clone();
    expect_err(send(&mut e.svm, &[sig, b], &buyer, &[&buyer]), "WrongSigner");
}

#[test]
fn buy_without_a_signature_is_refused() {
    let mut e = setup();
    let b = buy_ix(&e, 1, &e.buyer.pubkey(), &e.buyer_token);
    let buyer = e.buyer.insecure_clone();
    expect_err(send(&mut e.svm, &[b], &buyer, &[&buyer]), "MissingSignature");
}

#[test]
fn tampered_quote_fails_the_precompile() {
    let mut e = setup();
    let q = call_q(&e, 1);
    let mut ix = ed25519_ix(&e.signer, &quote_msg(&e.pool, &q));
    // Lower the cost after signing: the signature no longer matches.
    let cost_at = 112 + 81;
    ix.data[cost_at] = 1;
    let b = buy_ix(&e, 1, &e.buyer.pubkey(), &e.buyer_token);
    let buyer = e.buyer.insecure_clone();
    assert!(send(&mut e.svm, &[ix, b], &buyer, &[&buyer]).is_err());
    assert_eq!(balance(&e.svm, &e.buyer_token), 1_000 * USD);
}

#[test]
fn expired_quote_is_refused() {
    let mut e = setup();
    let q = call_q(&e, 1);
    set_time(&mut e.svm, T0 + 31);
    expect_err(buy(&mut e, &q), "QuoteExpired");
}

#[test]
fn quote_for_another_wallet_is_refused() {
    let mut e = setup();
    let mut q = call_q(&e, 1);
    q.buyer = Pubkey::new_unique();
    expect_err(buy(&mut e, &q), "WrongBuyer");
}

#[test]
fn quote_cannot_be_used_twice() {
    let mut e = setup();
    let q = call_q(&e, 1);
    buy(&mut e, &q).unwrap();
    e.svm.expire_blockhash();
    assert!(buy(&mut e, &q).is_err());
    assert_eq!(balance(&e.svm, &e.buyer_token), 900 * USD);
}

#[test]
fn quote_id_must_match_the_signed_one() {
    let mut e = setup();
    let q = call_q(&e, 1);
    let sig = ed25519_ix(&e.signer, &quote_msg(&e.pool, &q));
    let b = buy_ix(&e, 2, &e.buyer.pubkey(), &e.buyer_token);
    let buyer = e.buyer.insecure_clone();
    expect_err(send(&mut e.svm, &[sig, b], &buyer, &[&buyer]), "QuoteMismatch");
}

#[test]
fn bad_terms_are_refused() {
    let mut e = setup();
    let mut q = call_q(&e, 1);
    q.expiry = T0 - 1;
    expect_err(buy(&mut e, &q), "BadExpiry");
    let mut q = call_q(&e, 2);
    q.expiry = T0 + 9 * 24 * HOUR;
    expect_err(buy(&mut e, &q), "BadExpiry");
    let mut q = call_q(&e, 3);
    q.side = 2;
    expect_err(buy(&mut e, &q), "BadTerms");
    let mut q = call_q(&e, 4);
    q.max_payout = q.cost; // the buyer could never profit
    expect_err(buy(&mut e, &q), "BadTerms");
}

// ---------------- limits ----------------

#[test]
fn position_limit_is_enforced() {
    let mut e = setup();
    let mut q = call_q(&e, 1);
    q.max_payout = 2_100 * USD; // over 2% of a ~$100,000 vault
    expect_err(buy(&mut e, &q), "PositionTooLarge");
}

#[test]
fn asset_and_pool_limits_are_enforced() {
    let mut e = setup();
    let rich = put_token(&mut e.svm, &e.mint, &e.buyer.pubkey(), 1_000_000 * USD);
    e.buyer_token = rich;
    // 15% of vault per asset: $1,000 max payouts on NVDA fit 15 times, the 16th does not.
    for id in 1..=15 { { let q = call_q(&e, id); buy(&mut e, &q) }.unwrap(); }
    expect_err({ let q = call_q(&e, 16); buy(&mut e, &q) }, "AssetFull");
    // Other assets fill the pool to 50%.
    let mut id = 100;
    let mut last = Ok(());
    for asset in [TSLA, *b"AAPLx\0\0\0\0\0\0\0\0\0\0\0", *b"AMZNx\0\0\0\0\0\0\0\0\0\0\0", *b"METAx\0\0\0\0\0\0\0\0\0\0\0"] {
        for _ in 0..15 {
            let mut q = call_q(&e, id);
            q.asset = asset;
            id += 1;
            last = buy(&mut e, &q);
            if last.is_err() { break; }
        }
        if last.is_err() { break; }
    }
    expect_err(last, "PoolFull");
    let pool: Pool = read(&e.svm, &e.pool);
    assert!(pool.locked as u128 * 10_000 <= balance(&e.svm, &e.vault) as u128 * 5_000);
}

// ---------------- settlement checks ----------------

#[test]
fn settlement_checks_time_asset_and_signer() {
    let mut e = setup();
    { let q = call_q(&e, 1); buy(&mut e, &q) }.unwrap();
    expect_err(settle(&mut e, 1, NVDA, PX, T0 + HOUR), "NotExpired");
    set_time(&mut e.svm, T0 + HOUR + 60);
    expect_err(settle(&mut e, 1, NVDA, PX, T0 + HOUR + 60), "WrongPriceTime");
    expect_err(settle(&mut e, 1, TSLA, PX, T0 + HOUR), "WrongAsset");
    // A price signed for another pool address is refused.
    let anyone = Keypair::new();
    e.svm.airdrop(&anyone.pubkey(), 1_000_000_000).unwrap();
    let sig = ed25519_ix(&e.signer, &encode_price(&Pubkey::new_unique(), &NVDA, PX, T0 + HOUR));
    let ixs = vec![sig, settle_ix(&e, 1, &e.buyer_token, false)];
    expect_err(send(&mut e.svm, &ixs, &anyone, &[&anyone]), "WrongPool");
    // A forged price is refused.
    let forger = SigningKey::from_bytes(&[9u8; 32]);
    let sig = ed25519_ix(&forger, &encode_price(&e.pool, &NVDA, 999 * PX, T0 + HOUR));
    let ixs = vec![sig, settle_ix(&e, 1, &e.buyer_token, false)];
    expect_err(send(&mut e.svm, &ixs, &anyone, &[&anyone]), "WrongSigner");
    settle(&mut e, 1, NVDA, PX, T0 + HOUR).unwrap();
    expect_err(settle(&mut e, 1, NVDA, 104_000_000, T0 + HOUR), "NotOpen");
}

#[test]
fn payout_cannot_be_sent_to_someone_else() {
    let mut e = setup();
    { let q = call_q(&e, 1); buy(&mut e, &q) }.unwrap();
    set_time(&mut e.svm, T0 + HOUR);
    let thief = Keypair::new();
    e.svm.airdrop(&thief.pubkey(), 1_000_000_000).unwrap();
    let thief_token = put_token(&mut e.svm, &e.mint, &thief.pubkey(), 0);
    let sig = ed25519_ix(&e.signer, &encode_price(&e.pool, &NVDA, 200_000_000, T0 + HOUR));
    let ixs = vec![sig, settle_ix(&e, 1, &thief_token, false)];
    assert!(send(&mut e.svm, &ixs, &thief, &[&thief]).is_err());
    assert_eq!(balance(&e.svm, &thief_token), 0);
}

// ---------------- admin ----------------

#[test]
fn only_the_authority_withdraws_and_only_unlocked_capital() {
    let mut e = setup();
    { let q = call_q(&e, 1); buy(&mut e, &q) }.unwrap();
    let auth_token = put_token(&mut e.svm, &e.mint, &e.authority.pubkey(), 0);
    let wd = |e: &Env, who: &Pubkey, to: &Pubkey, amount: u64| Instruction::new_with_bytes(
        pid(),
        &options::instruction::WithdrawUnlocked { amount }.data(),
        options::accounts::WithdrawUnlocked { authority: *who, pool: e.pool, vault: e.vault, authority_token: *to, token_program: token_pid() }
            .to_account_metas(None),
    );
    let free = POOL_CAPITAL + 100 * USD - 1_000 * USD;
    let auth = e.authority.insecure_clone();
    let ixs = vec![wd(&e, &auth.pubkey(), &auth_token, free + 1)];
    expect_err(send(&mut e.svm, &ixs, &auth, &[&auth]), "InsufficientUnlocked");
    let other = Keypair::new();
    e.svm.airdrop(&other.pubkey(), 1_000_000_000).unwrap();
    let other_token = put_token(&mut e.svm, &e.mint, &other.pubkey(), 0);
    let ixs = vec![wd(&e, &other.pubkey(), &other_token, 1)];
    expect_err(send(&mut e.svm, &ixs, &other, &[&other]), "NotAuthority");
    let ixs = vec![wd(&e, &auth.pubkey(), &auth_token, free)];
    send(&mut e.svm, &ixs, &auth, &[&auth]).unwrap();
    assert_eq!(balance(&e.svm, &e.vault), 1_000 * USD);
    // The locked $1,000 still pays the buyer in full.
    set_time(&mut e.svm, T0 + HOUR);
    settle(&mut e, 1, NVDA, 200_000_000, T0 + HOUR).unwrap();
    assert_eq!(balance(&e.svm, &e.buyer_token), 1_900 * USD);
}
