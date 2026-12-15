# Milestones · Dots Pay Meme Drops

Source of truth for scope: [Dots-Pay-Meme-Drops.md](Dots-Pay-Meme-Drops.md). Section numbers below refer to that spec.

- **Submission deadline:** 15 December 2026, 23:59 UTC (16 December, 05:29 IST).
- **Plan written:** 14 December 2026, 14:35 IST. About 39 hours of wall-clock time remain.
- **M0 to M5** are the hackathon build. **M6 to M9** are the rest of the product and happen after submission.

All target times are IST. The hackathon schedule is aggressive: roughly 29 working hours inside a 39-hour window. The cut lines at the end say what to drop first.

## Scope decisions that shape the plan

These are simplifications for the hackathon build. Each one is disclosed in the README and revisited in a later milestone.

1. **Authorization by co-signature.** Each drop records an approver public key held by the identity service. After the service verifies the GitHub account and the destination wallet, it co-signs the claim transaction. The program requires that signature. This replaces verifying a signed message inside the program (spec section 7) and is revisited in M9.
2. **Equal shares and a bitmap.** A drop stores the share size, the slot count and a claimed-slot bitmap. The roster commitment is a single hash stored on the drop. Per-guest membership proofs wait until M6.
3. **One identity provider.** GitHub only, matched on the stable numeric account ID, never the username.
4. **Devnet only.** One test mint named `DEMO-BONK` with the same decimals as BONK. Mainnet BONK prices from CoinGecko are shown only as a labeled reference. No swap is executed.
5. **Stack.** Anchor 1.2.2 program on the original Token Program with checked transfers, compiled for SBPF v3 in the image from `docker/Dockerfile` (the Anchor 1.0.2 image plus the Solana 4.x build tools). Next.js 16 (App Router, TypeScript) for the website and API routes. Postgres for records. Vercel for hosting. Solana wallet adapter and `@solana/web3.js` 1.x for signing, because the Anchor client and the wallet adapter both require the 1.x line.
6. **Sign-in written for this repo.** GitHub sign-in is a small OAuth flow with no auth library: PKCE, a state value, a single-use flow bound to the browser that started it, and a short claim session. A recipient needs no account. It follows the pattern Dots Pay uses but shares no code with it (decided 14 December).

## Hackathon milestones

### M0 · Foundation
**Target:** 14 December, 18:00

- [x] Commit this plan and the M0 work (branch `m0-foundation`).
- [x] Commit the spec with its private references removed. Section 8 named files in the private Dots Pay repository, and this repository becomes public in M5, so that section now describes the relationship without them. The team's original copy stays local as `Dots-Pay-Meme-Drops.private.md`, which git ignores.
- [x] Solana toolchain: Docker with the pinned Anchor image, wrapped by `scripts/anchor.mjs` (`pnpm program:build`, `pnpm program:test`). A cold build and test takes about three minutes.
- [x] Scaffold the repo: `programs/meme_drops`, `apps/web`, `scripts/`.
- [x] Create devnet keypairs for deploy, approver, two test wallets and the program address. They live in `keys/`, which git ignores.
- [x] Create the `DEMO-BONK` mint on devnet (`CTZ3NABq38pWkjMBLE5N7jaMqfBy5AfKVjapXLGv1FQA`) and a script that mints test tokens to a wallet.
- [x] Add `apps/web/.env.example` with no real keys.

**Done when:** the program builds, the web app starts locally and the `DEMO-BONK` mint address is in config.

**Found during M0:** the devnet RPC faucet is closed, so scripts cannot airdrop SOL. The deployer address is funded by hand at https://faucet.solana.com. Deploying the program in M1 needs roughly 4 to 5 devnet SOL.

### M1 · Solana program
**Target:** 15 December, 00:00

- [x] `create_drop`: create the drop account and vault, lock the exact units, and store mint, expiry, refund wallet, approver, share size, slot count, roster commitment, optional parent and depth.
- [x] `claim`: require the approver and recipient signatures, check the slot is unused and the deadline has not passed, mark the slot and pay once.
- [x] `claim_and_pass`: consume one slot, pay the kept units and fund a child drop from the parent vault in the same instruction. The child's refund wallet is the person passing it on. Cap depth at five.
- [x] `refund_expired`: callable by anyone at or after expiry, pays only unclaimed units to the stored refund wallet.
- [ ] `close_drop` if time allows. Not built: settled gifts keep their accounts, so rent is not reclaimed.
- [x] Deploy to devnet: program `2kfSWENGNzpoo27HvWaX7RGovC4Kb5xGhrXir39PHyzd`.
- [x] Run the whole story on devnet with real transactions (`pnpm smoke --refund`). The transaction links are in the README.

Tests (spec section 10):

- [x] 10M funded, split 6M / 4M, then 3M / 1M, final balances 6M, 3M and 1M with zero outstanding.
- [x] A second claim on the same slot fails.
- [x] A claim without the approver signature fails.
- [x] A failed child creation rolls back the kept payout.
- [x] A claim succeeds strictly before the deadline, a refund succeeds at or after it, never both for the same units.
- [x] An expired child returns its units to the person who passed it on, not the original sender.
- [x] Seven guests and 100 base units reserve 14 each, fund 98 and leave 2 with the host.
- [x] A different mint with the same name is rejected.

**Done when:** all tests pass and the program ID resolves on a devnet explorer. Done on 14 December: 13 tests pass, including five more than listed above (pass everything on, the five-handoff cap, refunds that leave stray tokens out, input checks, and 100 slots).

**Found during M1:**

- Devnet refuses new programs that are not SBPF v3 (SIMD-0500). The stock Anchor image cannot build v3, so the build image adds the Solana 4.x tools, and the program moved from the Anchor 1.0.2 crates to 1.2.2.
- Deploying cost about 0.6 devnet SOL, far less than the 4 to 5 estimated in M0. The deployer holds about 4.9 SOL.
- The public devnet RPC rate-limits hard. A standard deploy crawled for half an hour, so `pnpm program:upload` now fills the deploy buffer at a pace the RPC accepts. The website will hit the same limit: a private devnet RPC URL in `SOLANA_RPC_URL` is strongly recommended before the demo.

### M2 · Identity and the claim path
**Target:** 15 December, 11:00

- [ ] GitHub sign-in with server-side session checks.
- [ ] Database tables: asset, identity, drop, guest slot, handoff, operation (spec section 9).
- [ ] Composer: caption, template or text-only meme, recipient GitHub profile resolved to its numeric ID, token amount, review screen.
- [ ] Funding: wallet approves `create_drop`. Show **Funded** only after confirmation. Then show the link and QR code.
- [ ] Gift page `/g/{publicId}`: readable without a wallet, shows the meme, mint, amount, expiry and a **Devnet · Test tokens** label. Page loads never consume a claim.
- [ ] Claim: verify GitHub, connect wallet, prove wallet control, server builds and co-signs the transaction, **Keep all** pays out.
- [ ] States for wrong account and already claimed.

**Done when:** one GitHub account funds a gift and a second GitHub account claims it on devnet through the deployed program, and a third account is refused.

### M3 · Pass It Forward and the trail
**Target:** 15 December, 16:00

- [ ] Remix drawer: split slider with a numeric alternative, both exact outputs shown, caption edit, next recipient.
- [ ] `claim_and_pass` from the UI, producing a new link for the child gift.
- [ ] The next recipient claims the child.
- [ ] **Follow the meme**: captions in order plus reconciled amounts (funded, kept, passed, waiting). Private by default.
- [ ] Reopening the first link shows **Already claimed**.

**Done when:** the spec's first milestone holds end to end: a second person claims the forwarded portion, the first link cannot pay again and the original budget balances. This is the go or hold gate for the defining feature.

### M4 · CoinGecko intelligence and Token Rain
**Target:** 15 December, 20:00

- [ ] Server-side market data service: token price by mint, SOL and USDC reference price, caching, request coalescing and rate-limit backoff.
- [ ] Freshness policy: retrieval age at most 60 seconds, latest trade age at most five minutes, future timestamps rejected.
- [ ] Enter dollars or tokens in the composer. Show the price time and refresh before signing.
- [ ] Group sizing preview: guest count against a USD minimum, the covered ceiling, and the three actions **Change guest list**, **Increase budget** and **Change my minimum**.
- [ ] Stale or missing price disables USD entry and recommendations. Exact-unit sends, claims and refunds keep working.
- [ ] Token Rain with four slots on devnet.
- [ ] **Why this amount?** detail view and linked **Powered by CoinGecko API** attribution.

**Done when:** a live price visibly changes the sender's choice on screen, and the stale state can be demonstrated. This is the go or hold gate for the sponsor story.

### M5 · Hardening and submission
**Target:** build frozen 16 December, 01:00. Submitted by 03:00. Hard deadline 05:29.

- [x] Refund screen and one expired test gift returned to its sender. The website's refund is tested on the simulated program; `pnpm smoke --refund` already refunded an expired gift on devnet; the live run through the website is check 7 in `docs/devnet-checks.md`.
- [x] Operation recovery after a refresh or a closed wallet (`recovery.test.ts`).
- [x] Small mobile screen, keyboard controls, reduced motion and status that does not rely on color.
- [ ] Deploy the website. A judge can open a public test receipt without a wallet. Steps: `docs/deploy.md`; `next build` passes with production settings.
- [x] README: setup, tests, separate CoinGecko and Solana sections, honest limitations, credit for earlier Dots Pay work and what is new since 1 December.
- [ ] Two to four screenshots or GIFs: split review, next person's claim, share-size warning, completed trail. The share-size warning is in `docs/screenshots/`; the rest need the live run.
- [ ] Demo video of at most three minutes following spec section 12. Shot list: `docs/demo-script.md`.
- [x] Make the repository public after checking it contains no private Dots Pay code or keys. Public since 15 Dec 2026, after a scan of all 10 branches and 30 commits found no secret files, keys or tokens.
- [ ] Recheck the event page, then submit once to Consumer Apps.

**Done when:** the submission is in and a fresh clone runs from the README alone.

**Found during M5:**

- Gifts lasted a fixed seven days, so an expired gift could not be refunded on camera before the deadline. `GIFT_LIFETIME_MINUTES` now sets a short demo lifetime.
- Keyless GitHub lookups allow 60 an hour, shared by everyone on the server. Logins are cached for ten minutes, and a cached answer is dropped once someone else signs in holding that login.
- The first focus ring used the text colour, which vanishes around dark buttons. It now uses the foreground colour.

## After the hackathon

### M6 · Scale and more ways to address people
- X, Discord and Farcaster identity providers, each on a stable account ID.
- Private invitation flow with host approval for recipients with no supported handle.
- Token Rain to 100 guests with an ordered roster tree and per-guest proofs. Tested at 100 before the capacity is advertised.
- Image upload with re-encoding, metadata stripping, size limits, reporting and removal.
- Independent Telegram bot with no Mini App component.

### M7 · Claim Your Way
- Read-only Jupiter quote for the exact input units, labeled and expiring.
- Post-claim swap to USDC with a separate wallet approval and reconciliation.
- Reference-versus-route gap check with a recipient-chosen limit.
- Devnet assets rejected before any order is built.

### M8 · On Me
- Trusted price reporter with signed observations.
- `open_round`: two distinct, consecutive readings at or above the threshold.
- 48-hour claim window and per-host refunds.
- No wagers, paid predictions or gambling mechanics.

### M9 · Real assets
- Independent review of the program, funding, recovery and signing infrastructure.
- Replace co-signature authorization with scoped, short-lived signed approvals verified by the program.
- Separate mainnet configuration, database, program, wallets and service keys.
- Curated mint registry. Token extensions only after testing their exact effects.
- Fee sponsorship with a spending limit.
- Entry points from the existing Dots Pay app and extension.
- Measurement from spec section 11: recipient success, voluntary forwarding, useful sizing, repeat use and money integrity.

## Cut lines

Checkpoints during the hackathon build. Drop items in this order rather than slipping M5.

| Checkpoint | If not met | Drop |
|---|---|---|
| 14 December, 19:00 | Toolchain still not building | Switch to Solana Playground for build and deploy |
| 15 December, 12:00 | M2 not done | Token Rain onchain. Keep the sizing preview as a calculator on live prices |
| 15 December, 17:00 | M3 not done | Trail polish, QR export, `close_drop`, numeric alternative to the slider |
| 15 December, 21:00 | M4 not done | **Why this amount?** detail view and USD entry. Keep the group sizing preview and attribution |

Never cut: the onchain split with a second real claim, the live CoinGecko sizing preview, devnet labels, and the README and video.

## Working in parallel

After M0, the program (M1) and the website shell (M2 against a mocked program client) can proceed at the same time. The market data service in M4 has no dependency on the program and can start whenever someone is free.
