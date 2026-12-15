# Dots Pay · Meme Drops

> Don't just forward the meme. Forward a piece of the coin.

Attach a Solana token to a meme and send it through a normal link to someone's GitHub account. The recipient proves the account is theirs, keeps some, changes the caption and passes the rest to the next person. CoinGecko prices show how far a group budget stretches before anything is funded. Built for the CoinGecko × Superteam Long Tail event, Consumer Apps track.

Everything runs on **Solana devnet with test tokens that have no market value**.

- Product and engineering brief: [Dots-Pay-Meme-Drops.md](Dots-Pay-Meme-Drops.md)
- Build plan: [MILESTONES.md](MILESTONES.md)
- Deploying: [docs/deploy.md](docs/deploy.md) · Live checks still to run: [docs/devnet-checks.md](docs/devnet-checks.md) · Demo: [docs/demo-script.md](docs/demo-script.md)

## Try it

**Live demo:** not deployed yet. Once it is, the site link and a public test receipt (a gift page anyone can open without a wallet or an account) go here.

## What works

| Part | State |
|---|---|
| Solana program | Deployed on devnet. Creates gifts, pays claims, splits a share into a payout and a child gift, and refunds what expires. 13 program tests pass. A script ran the whole story on devnet ([evidence](#evidence-on-devnet)). |
| Send and claim | GitHub sign-in, a composer that funds a gift from your wallet, a gift page anyone can open, and **Keep all** for the GitHub account it was sent to. |
| Pass It Forward | The recipient keeps part, edits the caption and passes the rest to another GitHub account in one transaction, up to five times. **Follow the meme** shows the trail and where every unit went. |
| Token Rain | One gift split into equal shares for up to four GitHub accounts. Each guest claims only their own share. |
| CoinGecko | A live price in the composer, dollar or token budgets, a group sizing preview that recommends how many people a budget covers, and **Why this amount?** |
| Refunds | Once a gift expires, the account that funded it sees **Refund unclaimed**. The server sends the refund; no wallet is needed. |
| Recovery | A funding, claim, pass or refund that confirms after someone closes the tab is recorded the next time the gift opens. Nothing is sent twice. |

The website is covered by the web test suite against a simulated program. **The full flow through the website on devnet, with real wallets and real GitHub accounts, has not been run yet**: it needs the owner's keys. The steps are in [docs/devnet-checks.md](docs/devnet-checks.md).

## Screenshots

The share-size warning on `/size` at the live BONK price: 10,000,000 DEMO-BONK across 100 guests with a $1 minimum covers only 17 gifts.

![The group gift calculator warning that the shares are below the $1 minimum and suggesting 17 guests, a bigger budget or a lower minimum](docs/screenshots/share-size-warning.jpg)

The split review, the next person's claim and the completed trail need real wallets and accounts. They are taken during the [live checks](docs/devnet-checks.md#screenshots-to-take).

## Layout

| Path | What it is |
|---|---|
| `programs/meme_drops` | The Anchor program and its tests. |
| `apps/web` | The Next.js website and its API routes. |
| `scripts` | Devnet setup, deploy and the smoke test. |
| `docker` | The build image for the program. |
| `config/devnet.json` | Public addresses: cluster, program and token mints. No secrets. |
| `idl` | The program's interface files, copied out of each build so the website builds without Docker. |
| `docs` | Deploy steps, the live checklist and the demo script. |
| `keys` | Local keypairs. Ignored by git. Never commit or share them. |

## Run it locally

### Prerequisites

- Node 22 or later and pnpm 12 (`corepack enable`)
- Postgres 14 or later (any hosted Postgres works)
- Docker, only to build, test or deploy the Solana program

### Set up

1. Install: `pnpm install`.
2. Create a GitHub OAuth app (github.com > Settings > Developer settings > OAuth Apps). Set the callback URL to `<APP_URL>/api/oauth/github/callback`, for example `http://localhost:3000/api/oauth/github/callback`. It asks for no scopes.
3. Copy `apps/web/.env.example` to `apps/web/.env.local` and fill it in. Every variable is listed below.
4. Create the approver key with `pnpm keys` and send it a little devnet SOL at https://faucet.solana.com. It pays the network fee for every claim, pass and refund, and the recipient's token account rent.
5. Create the tables: `pnpm --filter web db:migrate`. It is safe to run again, and it updates a database made by an earlier milestone.
6. Start: `pnpm dev`, then open http://localhost:3000.
7. To send, sign in and open **Send a meme**. The sender's wallet needs devnet SOL for the funding fee and some DEMO-BONK: `pnpm mint:to <wallet address> 1000000`.

### Environment variables

All of them are read on the server only. `apps/web/.env.example` has the same list with no values.

| Variable | Needed | What it is for |
|---|---|---|
| `APP_URL` | Yes | The origin people open the site at, such as `https://memedrops.example`. Share links and the OAuth callback are built from it. It must be `https` unless it is `localhost`. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Yes | The GitHub OAuth app used for sign-in. |
| `SESSION_SECRET` | Yes | At least 32 random characters. Signs the session and sign-in cookies. |
| `DATABASE_URL` | Yes | Postgres connection string. |
| `APPROVER_SECRET_KEY` or `APPROVER_KEY_PATH` | Yes, one of them | The approver keypair: the file's JSON array of 64 numbers, or a path to `keys/approver.json`. Use `APPROVER_SECRET_KEY` on a host without a file system, such as Vercel. |
| `SOLANA_RPC_URL` | Recommended | A private devnet RPC. Without it the public devnet endpoint from `config/devnet.json` is used, which rate-limits quickly. |
| `COINGECKO_API_KEY` | Recommended | A CoinGecko Demo key. Without it prices come from `/simple/price` by coin ID; with it, from the onchain price by mint. |
| `GITHUB_TOKEN` | Optional | A GitHub token with no scopes. It raises the limit on public profile lookups from 60 to 5,000 an hour. |
| `MARKET_DEMO_CONTROLS` | Demo only | Set to `1` to show **Simulate a stale price** on `/size` and in the composer. Leave it unset in production. |
| `GIFT_LIFETIME_MINUTES` | Demo only | Whole minutes a new gift stays claimable, from 5 to 10080. Unset means seven days. A few minutes lets a demo show an expired gift being refunded. |

### Tests

```bash
pnpm test          # the web tests (node:test through tsx)
pnpm typecheck
pnpm lint
pnpm build         # next build
pnpm program:test  # the Solana program tests, in Docker
```

The web tests need no secrets and no network. They use PGlite (Postgres compiled to WebAssembly) and a simulated program that enforces the same rules as the real one. They cover the stories end to end: one account funds and a second claims while a third is refused; a 10M gift passed 6M/4M then 3M/1M still balances; four Token Rain guests each claim once; a guest passes part of their share on; an expired gift and an expired child are refunded to the right wallet; and every flow recovers after a refresh, a closed wallet or a dropped transaction.

## How it works

- **Sign-in.** A small OAuth flow with PKCE and a state value, with no auth library. The flow is saved for the browser that started it and can be used once. Sessions are stored hashed and checked on every request.
- **Who a gift is for.** A gift is bound to the recipient's numeric GitHub account ID, never the username, so a renamed or re-registered username cannot claim it. Logins are looked up through a short cache to spare GitHub's quota; a cached answer is dropped as soon as someone else signs in holding that login.
- **Funding.** The server builds `create_drop` and the sender's wallet signs it. The server accepts only the exact transaction it built. The gift shows **Funded**, with its link and QR code, only after the network confirms it and the server has read the gift back from the chain.
- **Claiming.** Opening a gift page never uses anything up. The recipient signs in, connects a wallet and taps **Keep all**. The server checks the account, builds the claim, checks that the wallet signed exactly that transaction, co-signs as the approver and sends it. Any other account is refused.
- **Passing it forward.** The recipient picks how much to keep with a slider or an exact amount. The server works out both parts in whole token units and builds `claim_and_pass`, which pays the kept part and funds a new gift for the next person in one transaction. The new link appears only after it confirms.
- **Token Rain.** Up to four guests, each with an equal share. The server picks a guest's share from their signed-in account; the browser never chooses it. Guests see only how many shares are claimed; the guest list is shown to the sender alone.
- **Follow the meme.** The captions in order and where the original amount went: kept, passed on, waiting, expired or refunded. Only people in the trail can open it, and each sees the names of the people right before and after them.
- **Refunds.** After the deadline the funder (the sender, or whoever passed a child gift on) can press **Refund unclaimed**. The server sends `refund_expired` with the approver paying the fee. The program decides the amount and sends it to the wallet that funded the gift; the server cannot send it anywhere else.
- **If someone leaves early.** Every transfer is an operation that moves from prepared to sent to confirmed or failed. One that confirms after its sender closed the tab is recorded the next time the gift, share or trail page opens. Those pages only read the chain; they never send. A transfer whose blockhash runs out fails cleanly and can be tried again.
- **Protecting the approver.** One GitHub account can start at most 10 claims or passes a day, and claims, passes and refunds pause while the approver holds less than 0.01 SOL.

## CoinGecko

CoinGecko powers one decision: **how many people a budget can cover** before the sender spends anything.

- **What it powers.**
  - Dollar budgets. A dollar amount becomes exact token units on the server from a fresh price, with decimal math and no floats.
  - The group sizing preview. For a budget, a guest count and an optional dollar minimum per guest, it shows each share in tokens and dollars and how many gifts the budget really covers. When the shares fall short, it offers **Change guest list**, **Increase budget** and **Change my minimum**, each with a suggested value. It never removes people on its own.
  - **Why this amount?**, which shows the price, its source and both timestamps, the freshness limits and the formula with the real numbers.
  - The stand-alone calculator at `/size`.
- **Which price.** The devnet test token DEMO-BONK is priced by its reviewed mainnet reference, BONK (`config/devnet.json`). This is a labeled reference only: the test token has no market value and is never sold.
- **Endpoints** (server side, under `https://api.coingecko.com/api/v3`):
  - `GET /onchain/simple/networks/solana/token_price/{mint}` when `COINGECKO_API_KEY` is set. The key travels only in the `x-cg-demo-api-key` header.
  - `GET /simple/price?ids=bonk,solana,usd-coin&vs_currencies=usd&include_last_updated_at=true` otherwise, and as a fallback.
  - The app's own routes are `GET /api/market/price?asset=DEMO-BONK` and `POST /api/market/sizing`.
- **Freshness.** A price may drive a dollar decision only if it was fetched within 60 seconds and CoinGecko's own timestamp is within 5 minutes. A timestamp in the future, or a missing one, is not fresh.
- **When the price is stale or missing.** Dollar entry and recommendations turn off and say why. Exact token amounts, claims, passes and refunds keep working. Before funding, a dollar budget is priced again; if the token amount changed, the sender reviews it again and the wallet signs only what was reviewed.
- **Protecting the rate limit.** A 20-second cache per asset, one shared request for simultaneous reads, a cooldown after a failure (15 seconds, doubling to 2 minutes, or longer if CoinGecko asks), and visitors cannot force a refetch.
- **Attribution.** A linked **Powered by CoinGecko API** credit sits beside every price and every recommendation.
- **Demo control.** With `MARKET_DEMO_CONTROLS=1`, **Simulate a stale price** shows the stale state on purpose. It is labeled **SIMULATED**, never changes the real price and is ignored when the flag is off.

## Solana

### Addresses on devnet

From `config/devnet.json`:

| What | Address |
|---|---|
| Program | [`2kfSWENGNzpoo27HvWaX7RGovC4Kb5xGhrXir39PHyzd`](https://explorer.solana.com/address/2kfSWENGNzpoo27HvWaX7RGovC4Kb5xGhrXir39PHyzd?cluster=devnet) |
| `DEMO-BONK` test mint, 5 decimals, no freeze authority | [`CTZ3NABq38pWkjMBLE5N7jaMqfBy5AfKVjapXLGv1FQA`](https://explorer.solana.com/address/CTZ3NABq38pWkjMBLE5N7jaMqfBy5AfKVjapXLGv1FQA?cluster=devnet) |

### What the program does

Each gift is an account that holds its tokens in a vault only that account can sign for. A gift is split into equal shares called slots, one per recipient.

| Instruction | What it does | Sent by |
|---|---|---|
| `create_drop` | Creates a gift and deposits `share_units × slot_count` in the same instruction. Records the mint, the deadline, the funder, the approver and a commitment to who each slot is for. | The sender's wallet signs; the server builds it. |
| `claim` | Pays one slot's whole share to the recipient's wallet. Once per slot, strictly before the deadline. | The recipient's wallet and the approver sign; the approver pays the fee. |
| `claim_and_pass` | Pays the part the recipient keeps and funds a child gift with the rest, in one instruction. If any step fails, nothing moves and the slot stays unclaimed. The child belongs to the person passing it on. | Same as `claim`. |
| `refund_expired` | At or after the deadline, returns unclaimed shares to the wallet that funded the gift. Anyone can send it. Nobody can change where it goes. | The approver signs and pays, when the funder presses **Refund unclaimed**. |

### Who is trusted

- **The program** enforces the amount, the mint, the deadline, one payout per slot and the refund destination.
- **The identity service** (this website's server) decides who a slot is for. Each gift records an approver key, and every claim must be signed by both the approver and the receiving wallet. The server signs only after it has verified the recipient's GitHub account. Whoever holds that key could approve the wrong wallet for shares that are still unclaimed. It cannot touch claimed funds or change a refund.
- **The deployer key** can upgrade the program. That is acceptable for a devnet demo and would have to change before real assets.

This build uses the simplest sound form of approval: the approver co-signs the claim transaction. The brief's fuller design, a scoped signed approval the program checks itself, is milestone M9.

### Limits

- Original Token Program only. Token-2022 mints are refused, so transfer fees, hooks and permanent delegates cannot apply.
- Up to 100 slots of equal size per gift (the website offers up to four), up to five handoffs, and a lifetime between one minute and 30 days (the website uses seven days unless `GIFT_LIFETIME_MINUTES` sets a shorter demo lifetime).
- There is no instruction to close a settled gift yet, so account rent is not reclaimed.

### Program tests

```bash
pnpm program:test
```

13 tests run the real program inside LiteSVM with the real SPL Token program. They cover the money rules from the brief:

- 10,000,000 funded, split 6M / 4M, then 3M / 1M, ending at 6M, 3M and 1M with nothing waiting.
- A slot pays only once.
- A claim needs the gift's approver and the recipient's own signature, and a fee sponsor cannot redirect it.
- A failed split rolls back the kept part too.
- Claims stop and refunds start at the same moment, and the same units are never both claimed and refunded.
- An expired child refunds the person who passed it on, never the original sender.
- Seven guests and 100 units reserve 14 each, fund 98 and leave 2 with the host.
- A lookalike mint is rejected.
- A refund returns only unclaimed shares, only to the funder, and leaves stray tokens out.
- A gift can be passed on five times, then only claimed in full.
- 100 slots fit in one gift.

### Evidence on devnet

`pnpm smoke --refund` ran this on 14 December 2026 against the deployed program. Local keys stand in for the people, and the local approver key stands in for the identity service.

| Step | Transaction |
|---|---|
| Sender funds 10,000,000 DEMO-BONK | [`2VJmsQiU…`](https://explorer.solana.com/tx/2VJmsQiU6QsPP52dSYkRamM44wjdwsLqjhcEUDSgCA2K3RWh3S3whJsWdSnD8ACNxVBeqGqqxehX3vww8aNm1Cyi?cluster=devnet) |
| Creator keeps 6M and passes 4M on | [`2jmyMoCo…`](https://explorer.solana.com/tx/2jmyMoCopd79QPgUFXCbNSbv2AxZWWMZAXdphiWTSeTt95dMP71i3zyoxM4fXQ5zBgyfSpr45qMSgiMWqBEUKetk?cluster=devnet) |
| Developer keeps 3M and passes 1M on | [`3yeb4CRr…`](https://explorer.solana.com/tx/3yeb4CRr4iUiNAbRcvNCsSE9fyTPNeU53LrtxoW9CrrSXANxN9ZvyyKwmWaRaWu798HpA8yS7GopxkjaAxBxoEcd?cluster=devnet) |
| Friend keeps the last 1M | [`56Pi7Jxf…`](https://explorer.solana.com/tx/56Pi7JxfV559TmrZuZQErgywsKwBwJzYZHHyZmLhxNxFrf59WEvGi7MZtkYJhuUu5KEdmnSDECN8FUpn3KKm6ghm?cluster=devnet) |
| The first link is tried again | Refused: already claimed |
| A 1,000 DEMO-BONK gift nobody claims is refunded after it expires | [`2knvwoFh…`](https://explorer.solana.com/tx/2knvwoFhjZUB4DUUQNa6ejPAms4YNjBMwRki5o22RYcnQgRBKRfbMj7KoXupv6HtA48pawcAvuJS8RjYow4d9AgN?cluster=devnet) |

The script checked the balances afterwards: the sender paid 10M, the three recipients hold 6M, 3M and 1M, and nothing is left waiting.

### Build and deploy the program

The program is built inside a Docker image, so every machine uses the same tools and Windows needs nothing but Docker. The image (`docker/Dockerfile`) is the Anchor 1.0.2 image with the Solana 4.x build tools added. It is built automatically the first time, which takes a few minutes.

```bash
pnpm program:build     # compile the program and write the interface files to idl/
pnpm program:test      # build, then run the tests
pnpm program:upload    # create the deploy buffer and fill it, a few chunks per second
pnpm program:deploy    # send the final deploy transaction
pnpm anchor <args>     # any Anchor command in the same image, for example: pnpm anchor keys list
```

The program is compiled for **SBPF v3**. Since [SIMD-0500](https://solana.com/upgrades/sbpfv3-programs), clusters refuse new deployments in any older format, and devnet already enforces it. The upload is its own step because the standard deploy command sends every chunk at once, and the public devnet RPC refuses most of them. `program:upload` writes only the missing chunks and can be run again until the buffer matches.

### Devnet setup scripts

You only need these to deploy your own copy or mint test tokens. The website reads the committed addresses.

```bash
pnpm keys                       # create missing local keypairs, list public keys and SOL balances
pnpm mint:create                # create the DEMO-BONK mint (keeps the existing one if config names it)
pnpm mint:to alice 10000000     # mint ten million DEMO-BONK to a key name or any address
pnpm smoke --refund             # run the whole story on devnet with real transactions
```

The devnet RPC faucet is closed, so `pnpm airdrop` is refused there. Fund addresses at https://faucet.solana.com instead.

## Limitations

- **Devnet only.** The token is a test token with no market value. Dollar figures are a reference from the mainnet BONK price, not a price for the test token.
- **Live checks not run yet.** The website's flows are tested against a simulated program and PGlite. The full run through the website on devnet, with real wallets and GitHub accounts, is listed in [docs/devnet-checks.md](docs/devnet-checks.md) and waits on the owner's keys. The program itself was exercised on devnet by `pnpm smoke`.
- **Authorization by co-signature.** The server's approver key decides who a slot is for. Whoever holds that key could approve the wrong wallet for shares that are still unclaimed. A program-checked signed approval is planned (M9).
- **The approver pays.** It pays the network fee for every claim, pass and refund, and token account rent for recipients who have no token account yet, and for a funder whose token account was closed before a refund. A daily allowance on claims and passes, a rate limit on refunds and a SOL floor limit the drain. Refunds have no daily allowance, so someone funding and refunding many gifts from many accounts could still spend the approver's fees.
- **In-memory state.** Rate limits, the CoinGecko cache and backoff, and the GitHub lookup cache live in each server process. One instance is fine for a demo. Several instances or serverless functions do not share them, so limits are per instance and each instance spends its own CoinGecko and GitHub quota.
- **A cached GitHub lookup can be up to ten minutes old.** If a login changes hands inside that window and the new owner has not signed in here, a new gift can still be bound to the old owner's account ID. Claims always match the numeric ID, so the new owner of the login cannot claim it.
- **GitHub only.** It is the one identity provider. X, Discord and Telegram are later milestones.
- **Not built:** converting tokens on claim (Claim Your Way), On Me, closing settled gifts, a public opt-in for the trail, a downloadable QR file, and the browser extension entry point.
- **Any price move asks for a new review.** A dollar budget whose token amount changes by even one unit between review and funding is sent back for review. This is deliberate, but it can happen often while a price is moving.

## Credits and what is new

Meme Drops is a new feature for Dots Pay, an existing private app for sending USDC to social accounts. This repository contains only code and material written for this event, from 1 December 2026: the Solana program, the website, the scripts and the documents. None of that app's source is included or needed.

It reuses ideas from that app, not its code:

- paying an account by its stable numeric ID instead of its username;
- a link that cannot move money on its own.

New here: the Solana program with partial claims, child gifts and refunds; the GitHub-verified claim flow; Pass It Forward and the trail; Token Rain; and the CoinGecko-powered group sizing. Market data is provided by [CoinGecko](https://www.coingecko.com/en/api).

## License

MIT. See [LICENSE](LICENSE).
