//! Tests of the whole program inside LiteSVM, an in-process Solana runtime with the real SPL
//! Token and Associated Token programs. They load the built program, so build it first:
//! `pnpm program:test` does both.

use {
    anchor_lang::{
        prelude::Pubkey,
        solana_program::{instruction::Instruction, program_pack::Pack},
        AccountDeserialize, InstructionData, ToAccountMetas,
    },
    anchor_spl::{
        associated_token::{self, get_associated_token_address},
        token::{self, spl_token},
    },
    litesvm::{types::TransactionResult, LiteSVM},
    meme_drops::{ClaimAndPassArgs, CreateDropArgs, MemeDrop, DROP_SEED, MAX_DEPTH, MAX_SLOTS},
    solana_account::Account,
    solana_clock::Clock,
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
};

const DECIMALS: u8 = 5;
/// One whole token in base units.
const TOKEN: u64 = 100_000;
/// One million whole tokens.
const MILLION: u64 = 1_000_000 * TOKEN;
const START: i64 = 1_800_000_000;
const HOUR: i64 = 60 * 60;
const WEEK: i64 = 7 * 24 * HOUR;

struct Env {
    svm: LiteSVM,
    mint: Pubkey,
    /// The identity service key every gift in these tests names as its approver.
    approver: Keypair,
    next_id: u8,
}

fn drop_address(drop_id: &[u8; 16]) -> Pubkey {
    Pubkey::find_program_address(&[DROP_SEED, drop_id], &meme_drops::id()).0
}

fn ok(result: TransactionResult) {
    if let Err(failure) = result {
        panic!(
            "transaction failed: {:?}\n{}",
            failure.err,
            failure.meta.logs.join("\n")
        );
    }
}

/// The transaction must fail, and its logs must name this error.
fn fails_with(result: TransactionResult, error: &str) {
    match result {
        Ok(_) => panic!("expected {error}, but the transaction succeeded"),
        Err(failure) => {
            let logs = failure.meta.logs.join("\n");
            assert!(
                logs.contains(error),
                "expected {error}, got {:?}\n{logs}",
                failure.err
            );
        }
    }
}

impl Env {
    fn new() -> Self {
        let mut svm = LiteSVM::new();
        svm.add_program(
            meme_drops::id(),
            include_bytes!("../../../target/deploy/meme_drops.so"),
        )
        .unwrap();
        let mut env = Env {
            svm,
            mint: Pubkey::default(),
            approver: Keypair::new(),
            next_id: 0,
        };
        env.set_time(START);
        env.mint = env.create_mint();
        env
    }

    fn set_time(&mut self, unix_timestamp: i64) {
        let mut clock: Clock = self.svm.get_sysvar();
        clock.unix_timestamp = unix_timestamp;
        self.svm.set_sysvar(&clock);
    }

    /// A wallet with SOL for fees and no tokens.
    fn wallet(&mut self) -> Keypair {
        let keypair = Keypair::new();
        self.svm.airdrop(&keypair.pubkey(), 10_000_000_000).unwrap();
        keypair
    }

    fn new_id(&mut self) -> [u8; 16] {
        self.next_id += 1;
        let mut id = [0u8; 16];
        id[0] = self.next_id;
        id
    }

    fn put_token_program_account(&mut self, address: Pubkey, data: Vec<u8>) {
        let lamports = self.svm.minimum_balance_for_rent_exemption(data.len());
        self.svm
            .set_account(
                address,
                Account {
                    lamports,
                    data,
                    owner: token::ID,
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
    }

    /// A mint on the original Token Program with no freeze authority, like the demo token.
    fn create_mint(&mut self) -> Pubkey {
        let address = Keypair::new().pubkey();
        let mut mint = spl_token::state::Mint::default();
        mint.decimals = DECIMALS;
        mint.is_initialized = true;
        mint.mint_authority = Some(Keypair::new().pubkey()).into();
        let mut data = vec![0u8; spl_token::state::Mint::LEN];
        spl_token::state::Mint::pack(mint, &mut data).unwrap();
        self.put_token_program_account(address, data);
        address
    }

    /// Sets the balance of `owner`'s token account for `mint`, creating the account.
    fn set_tokens(&mut self, mint: Pubkey, owner: &Pubkey, units: u64) {
        let mut account = spl_token::state::Account::default();
        account.mint = mint;
        account.owner = *owner;
        account.amount = units;
        account.state = spl_token::state::AccountState::Initialized;
        let mut data = vec![0u8; spl_token::state::Account::LEN];
        spl_token::state::Account::pack(account, &mut data).unwrap();
        self.put_token_program_account(get_associated_token_address(owner, &mint), data);
    }

    fn give(&mut self, owner: &Keypair, units: u64) {
        self.set_tokens(self.mint, &owner.pubkey(), units);
    }

    fn tokens_of(&self, mint: Pubkey, owner: &Pubkey) -> u64 {
        match self.svm.get_account(&get_associated_token_address(owner, &mint)) {
            Some(account) if account.data.len() == spl_token::state::Account::LEN => {
                spl_token::state::Account::unpack(&account.data).unwrap().amount
            }
            _ => 0,
        }
    }

    fn balance(&self, owner: &Keypair) -> u64 {
        self.tokens_of(self.mint, &owner.pubkey())
    }

    fn vault(&self, drop: &Pubkey) -> u64 {
        self.tokens_of(self.mint, drop)
    }

    fn state(&self, drop: &Pubkey) -> MemeDrop {
        let account = self.svm.get_account(drop).expect("the gift account exists");
        MemeDrop::try_deserialize(&mut account.data.as_slice()).unwrap()
    }

    fn send(&mut self, instruction: Instruction, payer: &Keypair, signers: &[&Keypair]) -> TransactionResult {
        // A fresh blockhash each time, so repeating an identical instruction is a new transaction.
        self.svm.expire_blockhash();
        let message = Message::new_with_blockhash(
            &[instruction],
            Some(&payer.pubkey()),
            &self.svm.latest_blockhash(),
        );
        let transaction =
            VersionedTransaction::try_new(VersionedMessage::Legacy(message), signers).unwrap();
        self.svm.send_transaction(transaction)
    }

    fn create_ix(&self, funder: &Pubkey, mint: Pubkey, args: CreateDropArgs) -> Instruction {
        let drop = drop_address(&args.drop_id);
        Instruction::new_with_bytes(
            meme_drops::id(),
            &meme_drops::instruction::CreateDrop { args }.data(),
            meme_drops::accounts::CreateDrop {
                funder: *funder,
                approver: self.approver.pubkey(),
                mint,
                funder_token: get_associated_token_address(funder, &mint),
                drop,
                vault: get_associated_token_address(&drop, &mint),
                token_program: token::ID,
                associated_token_program: associated_token::ID,
                system_program: anchor_lang::system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    fn try_create(&mut self, funder: &Keypair, share_units: u64, slot_count: u8, expires_at: i64) -> (Pubkey, TransactionResult) {
        let drop_id = self.new_id();
        let instruction = self.create_ix(
            &funder.pubkey(),
            self.mint,
            CreateDropArgs {
                drop_id,
                share_units,
                slot_count,
                expires_at,
                roster_commitment: [7u8; 32],
            },
        );
        (drop_address(&drop_id), self.send(instruction, funder, &[funder]))
    }

    fn create(&mut self, funder: &Keypair, share_units: u64, slot_count: u8, expires_at: i64) -> Pubkey {
        let (drop, result) = self.try_create(funder, share_units, slot_count, expires_at);
        ok(result);
        drop
    }

    fn claim_ix(&self, drop: &Pubkey, slot: u8, payer: &Pubkey, recipient: &Pubkey, approver: &Pubkey, mint: Pubkey) -> Instruction {
        Instruction::new_with_bytes(
            meme_drops::id(),
            &meme_drops::instruction::Claim { slot }.data(),
            meme_drops::accounts::Claim {
                payer: *payer,
                recipient: *recipient,
                approver: *approver,
                mint,
                drop: *drop,
                vault: get_associated_token_address(drop, &mint),
                recipient_token: get_associated_token_address(recipient, &mint),
                token_program: token::ID,
                associated_token_program: associated_token::ID,
                system_program: anchor_lang::system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    /// The usual claim: the recipient pays their own fees and the real approver signs.
    fn claim(&mut self, drop: &Pubkey, slot: u8, recipient: &Keypair) -> TransactionResult {
        let approver = self.approver.insecure_clone();
        let instruction = self.claim_ix(
            drop,
            slot,
            &recipient.pubkey(),
            &recipient.pubkey(),
            &approver.pubkey(),
            self.mint,
        );
        self.send(instruction, recipient, &[recipient, &approver])
    }

    fn try_pass_as(&mut self, parent: &Pubkey, slot: u8, recipient: &Keypair, keep_units: u64, child_drop_id: [u8; 16], child_expires_at: i64) -> (Pubkey, TransactionResult) {
        let approver = self.approver.insecure_clone();
        let child = drop_address(&child_drop_id);
        let instruction = Instruction::new_with_bytes(
            meme_drops::id(),
            &meme_drops::instruction::ClaimAndPass {
                args: ClaimAndPassArgs {
                    slot,
                    keep_units,
                    child_drop_id,
                    child_expires_at,
                    child_roster_commitment: [9u8; 32],
                },
            }
            .data(),
            meme_drops::accounts::ClaimAndPass {
                payer: recipient.pubkey(),
                recipient: recipient.pubkey(),
                approver: approver.pubkey(),
                mint: self.mint,
                parent: *parent,
                parent_vault: get_associated_token_address(parent, &self.mint),
                recipient_token: get_associated_token_address(&recipient.pubkey(), &self.mint),
                child,
                child_vault: get_associated_token_address(&child, &self.mint),
                token_program: token::ID,
                associated_token_program: associated_token::ID,
                system_program: anchor_lang::system_program::ID,
            }
            .to_account_metas(None),
        );
        (child, self.send(instruction, recipient, &[recipient, &approver]))
    }

    fn try_pass(&mut self, parent: &Pubkey, slot: u8, recipient: &Keypair, keep_units: u64, child_expires_at: i64) -> (Pubkey, TransactionResult) {
        let child_drop_id = self.new_id();
        self.try_pass_as(parent, slot, recipient, keep_units, child_drop_id, child_expires_at)
    }

    /// Keeps `keep_units` and passes the rest of the slot on. Returns the child gift.
    fn pass(&mut self, parent: &Pubkey, slot: u8, recipient: &Keypair, keep_units: u64, child_expires_at: i64) -> Pubkey {
        let (child, result) = self.try_pass(parent, slot, recipient, keep_units, child_expires_at);
        ok(result);
        child
    }

    fn refund_ix(&self, drop: &Pubkey, caller: &Pubkey, funder: &Pubkey, mint: Pubkey) -> Instruction {
        Instruction::new_with_bytes(
            meme_drops::id(),
            &meme_drops::instruction::RefundExpired {}.data(),
            meme_drops::accounts::RefundExpired {
                caller: *caller,
                mint,
                drop: *drop,
                vault: get_associated_token_address(drop, &mint),
                funder: *funder,
                funder_token: get_associated_token_address(funder, &mint),
                token_program: token::ID,
                associated_token_program: associated_token::ID,
                system_program: anchor_lang::system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    /// Anyone may trigger a refund. It goes to the gift's recorded funder.
    fn refund(&mut self, drop: &Pubkey, caller: &Keypair) -> TransactionResult {
        let funder = self.state(drop).funder;
        let instruction = self.refund_ix(drop, &caller.pubkey(), &funder, self.mint);
        self.send(instruction, caller, &[caller])
    }
}

/// Everything a gift was funded with is accounted for, and its vault holds exactly what it still owes.
fn assert_balanced(env: &Env, drop: &Pubkey) {
    let state = env.state(drop);
    let outstanding = state.outstanding_units().unwrap();
    assert_eq!(
        state.deposited_units().unwrap(),
        state.kept_units + state.passed_units + state.refunded_units + outstanding,
        "deposited = kept + passed + refunded + outstanding"
    );
    assert!(env.vault(drop) >= outstanding, "the vault covers what is owed");
}

#[test]
fn ten_million_passes_through_three_hands_and_stays_ten_million() {
    let mut env = Env::new();
    let (sender, creator, developer, friend) = (env.wallet(), env.wallet(), env.wallet(), env.wallet());
    env.give(&sender, 10 * MILLION);
    let expiry = START + WEEK;

    let root = env.create(&sender, 10 * MILLION, 1, expiry);
    assert_eq!(env.balance(&sender), 0);
    assert_eq!(env.vault(&root), 10 * MILLION);

    // The creator keeps 60% and passes 40% to the developer.
    let to_developer = env.pass(&root, 0, &creator, 6 * MILLION, expiry);
    assert_eq!(env.balance(&creator), 6 * MILLION);
    assert_eq!(env.vault(&root), 0);
    assert_eq!(env.vault(&to_developer), 4 * MILLION);

    // The developer keeps 3M and passes 1M to a friend, who keeps it all.
    let to_friend = env.pass(&to_developer, 0, &developer, 3 * MILLION, expiry);
    ok(env.claim(&to_friend, 0, &friend));

    assert_eq!(env.balance(&creator), 6 * MILLION);
    assert_eq!(env.balance(&developer), 3 * MILLION);
    assert_eq!(env.balance(&friend), MILLION);
    assert_eq!(env.balance(&sender), 0);

    // The three links showed 10M, 4M and 1M, but only the original 10M ever moved.
    let payouts = env.balance(&creator) + env.balance(&developer) + env.balance(&friend);
    assert_eq!(payouts, 10 * MILLION);
    for drop in [&root, &to_developer, &to_friend] {
        assert_eq!(env.vault(drop), 0, "nothing is left waiting");
        assert_eq!(env.state(drop).outstanding_units().unwrap(), 0);
        assert_balanced(&env, drop);
    }

    let root_state = env.state(&root);
    assert_eq!(root_state.depth, 0);
    assert_eq!(root_state.parent, Pubkey::default());
    assert_eq!(root_state.funder, sender.pubkey());
    assert_eq!((root_state.kept_units, root_state.passed_units), (6 * MILLION, 4 * MILLION));

    // A child belongs to whoever passed it on, and keeps the same approver.
    let middle = env.state(&to_developer);
    assert_eq!(middle.parent, root);
    assert_eq!(middle.depth, 1);
    assert_eq!(middle.funder, creator.pubkey());
    assert_eq!(middle.approver, env.approver.pubkey());
    assert_eq!((middle.kept_units, middle.passed_units), (3 * MILLION, MILLION));

    let last = env.state(&to_friend);
    assert_eq!(last.parent, to_developer);
    assert_eq!(last.depth, 2);
    assert_eq!(last.funder, developer.pubkey());
    assert_eq!((last.kept_units, last.passed_units), (MILLION, 0));

    // The first link cannot pay again.
    fails_with(env.claim(&root, 0, &creator), "SlotAlreadyClaimed");
    let (_, again) = env.try_pass(&root, 0, &creator, MILLION, expiry);
    fails_with(again, "SlotAlreadyClaimed");
}

#[test]
fn a_slot_pays_only_once() {
    let mut env = Env::new();
    let (sender, first, second) = (env.wallet(), env.wallet(), env.wallet());
    env.give(&sender, 500);
    let drop = env.create(&sender, 500, 1, START + WEEK);

    ok(env.claim(&drop, 0, &first));
    fails_with(env.claim(&drop, 0, &first), "SlotAlreadyClaimed");
    fails_with(env.claim(&drop, 0, &second), "SlotAlreadyClaimed");

    assert_eq!(env.balance(&first), 500);
    assert_eq!(env.balance(&second), 0);
    assert_eq!(env.state(&drop).claimed_count, 1);
    assert_balanced(&env, &drop);
}

#[test]
fn a_claim_needs_the_gifts_approver_and_the_recipient() {
    let mut env = Env::new();
    let (sender, recipient, impostor, sponsor) = (env.wallet(), env.wallet(), env.wallet(), env.wallet());
    env.give(&sender, 500);
    let drop = env.create(&sender, 500, 1, START + WEEK);
    let approver = env.approver.insecure_clone();

    // Another key signing as the approver is not the gift's approver.
    let forged = env.claim_ix(&drop, 0, &recipient.pubkey(), &recipient.pubkey(), &impostor.pubkey(), env.mint);
    fails_with(env.send(forged, &recipient, &[&recipient, &impostor]), "WrongApprover");

    // Naming the real approver without its signature is not enough.
    let mut unsigned = env.claim_ix(&drop, 0, &recipient.pubkey(), &recipient.pubkey(), &approver.pubkey(), env.mint);
    for meta in unsigned.accounts.iter_mut().filter(|meta| meta.pubkey == approver.pubkey()) {
        meta.is_signer = false;
    }
    fails_with(env.send(unsigned, &recipient, &[&recipient]), "AccountNotSigner");

    // An approved claim cannot be sent for a wallet that did not sign.
    let mut absent = env.claim_ix(&drop, 0, &sponsor.pubkey(), &recipient.pubkey(), &approver.pubkey(), env.mint);
    for meta in absent.accounts.iter_mut().filter(|meta| meta.pubkey == recipient.pubkey()) {
        meta.is_signer = false;
    }
    fails_with(env.send(absent, &sponsor, &[&sponsor, &approver]), "AccountNotSigner");

    // Whoever pays the fees cannot point the payout at their own token account.
    let mut redirected = env.claim_ix(&drop, 0, &sponsor.pubkey(), &recipient.pubkey(), &approver.pubkey(), env.mint);
    env.set_tokens(env.mint, &sponsor.pubkey(), 0);
    let recipient_token = get_associated_token_address(&recipient.pubkey(), &env.mint);
    let sponsor_token = get_associated_token_address(&sponsor.pubkey(), &env.mint);
    for meta in redirected.accounts.iter_mut().filter(|meta| meta.pubkey == recipient_token) {
        meta.pubkey = sponsor_token;
    }
    fails_with(
        env.send(redirected, &sponsor, &[&sponsor, &recipient, &approver]),
        "ConstraintTokenOwner",
    );

    assert_eq!(env.state(&drop).claimed_count, 0);
    assert_eq!(env.vault(&drop), 500);

    // A sponsor can pay the fees for a properly approved claim.
    let sponsored = env.claim_ix(&drop, 0, &sponsor.pubkey(), &recipient.pubkey(), &approver.pubkey(), env.mint);
    ok(env.send(sponsored, &sponsor, &[&sponsor, &recipient, &approver]));
    assert_eq!(env.balance(&recipient), 500);
    assert_eq!(env.balance(&sponsor), 0);
}

#[test]
fn a_failed_split_leaves_the_parent_share_untouched() {
    let mut env = Env::new();
    let (sender, other_sender, creator) = (env.wallet(), env.wallet(), env.wallet());
    env.give(&sender, 10 * MILLION);
    env.give(&other_sender, 100);
    let expiry = START + WEEK;
    let root = env.create(&sender, 10 * MILLION, 1, expiry);

    let untouched = |env: &Env| {
        let state = env.state(&root);
        assert_eq!(state.claimed_count, 0);
        assert_eq!(state.claimed_bitmap, 0);
        assert_eq!((state.kept_units, state.passed_units), (0, 0));
        assert_eq!(env.vault(&root), 10 * MILLION);
        assert_eq!(env.balance(&creator), 0, "the kept part rolled back too");
    };

    // The child cannot be created because its ID is already another gift.
    let taken_id = [200u8; 16];
    let taken = env.create_ix(
        &other_sender.pubkey(),
        env.mint,
        CreateDropArgs {
            drop_id: taken_id,
            share_units: 100,
            slot_count: 1,
            expires_at: expiry,
            roster_commitment: [0u8; 32],
        },
    );
    ok(env.send(taken, &other_sender, &[&other_sender]));
    let (_, clash) = env.try_pass_as(&root, 0, &creator, 6 * MILLION, taken_id, expiry);
    fails_with(clash, "already in use");
    untouched(&env);

    // The child's deadline is not allowed.
    let (_, too_soon) = env.try_pass(&root, 0, &creator, 6 * MILLION, START + 10);
    fails_with(too_soon, "InvalidExpiry");
    untouched(&env);

    // Nothing would be left to pass on.
    let (_, keeps_all) = env.try_pass(&root, 0, &creator, 10 * MILLION, expiry);
    fails_with(keeps_all, "InvalidSplit");
    let (_, keeps_more) = env.try_pass(&root, 0, &creator, 10 * MILLION + 1, expiry);
    fails_with(keeps_more, "InvalidSplit");
    untouched(&env);

    // The share is still there, and the recipient can keep all of it.
    ok(env.claim(&root, 0, &creator));
    assert_eq!(env.balance(&creator), 10 * MILLION);
    assert_balanced(&env, &root);
}

#[test]
fn passing_everything_on_keeps_nothing() {
    let mut env = Env::new();
    let (sender, creator, next) = (env.wallet(), env.wallet(), env.wallet());
    env.give(&sender, 1_000);
    let root = env.create(&sender, 1_000, 1, START + WEEK);

    let child = env.pass(&root, 0, &creator, 0, START + WEEK);
    assert_eq!(env.balance(&creator), 0);
    assert_eq!(env.vault(&child), 1_000);
    ok(env.claim(&child, 0, &next));
    assert_eq!(env.balance(&next), 1_000);
    assert_balanced(&env, &root);
    assert_balanced(&env, &child);
}

#[test]
fn claims_stop_and_refunds_start_at_the_same_moment() {
    let mut env = Env::new();
    let (sender, early, late, anyone) = (env.wallet(), env.wallet(), env.wallet(), env.wallet());
    env.give(&sender, 100);
    let expiry = START + HOUR;
    let drop = env.create(&sender, 50, 2, expiry);

    // One second before the deadline: claims work, refunds do not.
    env.set_time(expiry - 1);
    ok(env.claim(&drop, 0, &early));
    fails_with(env.refund(&drop, &anyone), "DropNotExpired");

    // At the deadline: claims stop, and the unclaimed share can go back.
    env.set_time(expiry);
    fails_with(env.claim(&drop, 1, &late), "DropExpired");
    let (_, late_pass) = env.try_pass(&drop, 1, &late, 10, expiry + HOUR);
    fails_with(late_pass, "DropExpired");
    ok(env.refund(&drop, &anyone));

    assert_eq!(env.balance(&early), 50);
    assert_eq!(env.balance(&late), 0);
    assert_eq!(env.balance(&sender), 50, "only the unclaimed share came back");
    assert_eq!(env.balance(&anyone), 0, "the caller gets nothing");
    assert_eq!(env.vault(&drop), 0);

    // The same units cannot be refunded twice or claimed afterwards.
    fails_with(env.refund(&drop, &anyone), "AlreadyRefunded");
    fails_with(env.claim(&drop, 1, &late), "DropExpired");

    let state = env.state(&drop);
    assert!(state.refunded);
    assert_eq!((state.kept_units, state.refunded_units), (50, 50));
    assert_balanced(&env, &drop);
}

#[test]
fn an_expired_child_refunds_whoever_passed_it_on() {
    let mut env = Env::new();
    let (sender, creator, developer, anyone) = (env.wallet(), env.wallet(), env.wallet(), env.wallet());
    env.give(&sender, 10 * MILLION);
    let root_expiry = START + WEEK;
    let child_expiry = START + HOUR;

    let root = env.create(&sender, 10 * MILLION, 1, root_expiry);
    let child = env.pass(&root, 0, &creator, 6 * MILLION, child_expiry);

    // The developer never claims. The child's own countdown runs out first.
    env.set_time(child_expiry);
    fails_with(env.claim(&child, 0, &developer), "DropExpired");
    ok(env.refund(&child, &anyone));

    assert_eq!(env.balance(&creator), 10 * MILLION, "6M kept plus the 4M that came back");
    assert_eq!(env.balance(&sender), 0, "the original sender gets no second refund");
    assert_eq!(env.balance(&developer), 0);

    // The handoff was final for the parent: it has nothing left to return.
    fails_with(env.refund(&root, &anyone), "DropNotExpired");
    env.set_time(root_expiry);
    fails_with(env.refund(&root, &anyone), "NothingToRefund");
    assert_eq!(env.balance(&sender), 0);
    assert_balanced(&env, &root);
    assert_balanced(&env, &child);
}

#[test]
fn seven_guests_split_one_hundred_units() {
    let mut env = Env::new();
    let sender = env.wallet();
    let budget: u64 = 100;
    let guests: u8 = 7;
    env.give(&sender, budget);

    // The app floors the equal share and funds only whole shares. The remainder never leaves the host.
    let share = budget / guests as u64;
    assert_eq!(share, 14);
    let drop = env.create(&sender, share, guests, START + WEEK);
    assert_eq!(env.vault(&drop), 98);
    assert_eq!(env.balance(&sender), 2);

    for slot in 0..guests {
        let guest = env.wallet();
        ok(env.claim(&drop, slot, &guest));
        assert_eq!(env.balance(&guest), 14);
    }
    let stranger = env.wallet();
    fails_with(env.claim(&drop, guests, &stranger), "SlotOutOfRange");

    assert_eq!(env.vault(&drop), 0);
    assert_eq!(env.state(&drop).claimed_count, guests);
    assert_balanced(&env, &drop);
}

#[test]
fn a_lookalike_token_is_rejected() {
    let mut env = Env::new();
    let (sender, recipient, anyone) = (env.wallet(), env.wallet(), env.wallet());
    env.give(&sender, 500);
    let expiry = START + HOUR;
    let drop = env.create(&sender, 500, 1, expiry);

    // A second mint that could carry the same name and logo, with a vault-shaped account for it.
    let lookalike = env.create_mint();
    env.set_tokens(lookalike, &drop, 500);
    let approver = env.approver.insecure_clone();

    let claim = env.claim_ix(&drop, 0, &recipient.pubkey(), &recipient.pubkey(), &approver.pubkey(), lookalike);
    fails_with(env.send(claim, &recipient, &[&recipient, &approver]), "WrongMint");

    env.set_time(expiry);
    let refund = env.refund_ix(&drop, &anyone.pubkey(), &sender.pubkey(), lookalike);
    fails_with(env.send(refund, &anyone, &[&anyone]), "WrongMint");

    assert_eq!(env.vault(&drop), 500);
    assert_eq!(env.tokens_of(lookalike, &recipient.pubkey()), 0);
    assert_eq!(env.tokens_of(lookalike, &drop), 500);
}

#[test]
fn a_gift_can_be_passed_on_five_times_and_then_only_claimed() {
    let mut env = Env::new();
    let sender = env.wallet();
    env.give(&sender, 1_000);
    let expiry = START + WEEK;
    let mut drop = env.create(&sender, 1_000, 1, expiry);

    // Each person keeps 100 and passes the rest on.
    for depth in 1..=MAX_DEPTH {
        let holder = env.wallet();
        drop = env.pass(&drop, 0, &holder, 100, expiry);
        assert_eq!(env.state(&drop).depth, depth);
        assert_eq!(env.balance(&holder), 100);
    }
    assert_eq!(env.vault(&drop), 500);

    let last = env.wallet();
    let (_, sixth) = env.try_pass(&drop, 0, &last, 100, expiry);
    fails_with(sixth, "MaxDepthReached");

    // Claiming in full still works at the cap.
    ok(env.claim(&drop, 0, &last));
    assert_eq!(env.balance(&last), 500);
}

#[test]
fn a_refund_returns_only_unclaimed_shares_to_the_funder() {
    let mut env = Env::new();
    let (sender, guest, stranger) = (env.wallet(), env.wallet(), env.wallet());
    env.give(&sender, 100);
    let expiry = START + HOUR;
    let drop = env.create(&sender, 25, 4, expiry);
    ok(env.claim(&drop, 2, &guest));

    // Someone sends unrelated tokens straight to the vault. They are nobody's entitlement.
    env.set_tokens(env.mint, &drop, 75 + 999);
    env.set_time(expiry);

    // The caller cannot name another wallet as the refund destination.
    let hijack = env.refund_ix(&drop, &stranger.pubkey(), &stranger.pubkey(), env.mint);
    fails_with(env.send(hijack, &stranger, &[&stranger]), "WrongRefundWallet");

    ok(env.refund(&drop, &stranger));
    assert_eq!(env.balance(&sender), 75, "three unclaimed shares of 25");
    assert_eq!(env.balance(&stranger), 0);
    assert_eq!(env.balance(&guest), 25);
    assert_eq!(env.vault(&drop), 999, "the stray tokens stay out of the refund");

    let state = env.state(&drop);
    assert_eq!(state.refunded_units, 75);
    assert_eq!(state.claimed_bitmap, 0b100);
    assert_balanced(&env, &drop);
}

#[test]
fn a_gift_is_checked_before_it_is_funded() {
    let mut env = Env::new();
    let sender = env.wallet();
    env.give(&sender, 1_000);
    let expiry = START + WEEK;
    let month = 30 * 24 * HOUR;

    let (_, zero_share) = env.try_create(&sender, 0, 1, expiry);
    fails_with(zero_share, "ZeroShare");
    let (_, no_slots) = env.try_create(&sender, 10, 0, expiry);
    fails_with(no_slots, "InvalidSlotCount");
    let (_, too_many) = env.try_create(&sender, 10, MAX_SLOTS + 1, expiry);
    fails_with(too_many, "InvalidSlotCount");
    let (_, overflow) = env.try_create(&sender, u64::MAX, 2, expiry);
    fails_with(overflow, "AmountOverflow");
    let (_, too_soon) = env.try_create(&sender, 10, 1, START + 59);
    fails_with(too_soon, "InvalidExpiry");
    let (_, in_the_past) = env.try_create(&sender, 10, 1, START - 1);
    fails_with(in_the_past, "InvalidExpiry");
    let (_, too_far) = env.try_create(&sender, 10, 1, START + month + 1);
    fails_with(too_far, "InvalidExpiry");

    // More than the sender holds: the token program refuses, and no gift is left behind unfunded.
    let (unfunded, too_much) = env.try_create(&sender, 1_001, 1, expiry);
    fails_with(too_much, "insufficient funds");
    assert!(env.svm.get_account(&unfunded).map_or(true, |account| account.data.is_empty()));
    assert_eq!(env.balance(&sender), 1_000);

    // The shortest and longest lifetimes are accepted.
    env.create(&sender, 10, 1, START + 60);
    env.create(&sender, 10, 1, START + month);
}

#[test]
fn one_hundred_guests_fit_in_one_gift() {
    let mut env = Env::new();
    let sender = env.wallet();
    env.give(&sender, 100 * 3);
    let drop = env.create(&sender, 3, MAX_SLOTS, START + WEEK);
    assert_eq!(env.vault(&drop), 300);

    for slot in [0u8, 1, 63, 64, 99] {
        let guest = env.wallet();
        ok(env.claim(&drop, slot, &guest));
        assert_eq!(env.balance(&guest), 3);
        fails_with(env.claim(&drop, slot, &guest), "SlotAlreadyClaimed");
    }
    let stranger = env.wallet();
    fails_with(env.claim(&drop, 100, &stranger), "SlotOutOfRange");

    let state = env.state(&drop);
    assert_eq!(state.claimed_count, 5);
    assert_eq!(
        state.claimed_bitmap,
        (1u128 << 0) | (1u128 << 1) | (1u128 << 63) | (1u128 << 64) | (1u128 << 99)
    );
    assert_eq!(env.vault(&drop), 300 - 15);
    assert_balanced(&env, &drop);
}
