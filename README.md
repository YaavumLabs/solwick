# Dots Pay · Meme Drops

> Don't just forward the meme. Forward a piece of the coin.

Attach a Solana token to a meme and send it through a normal link to someone's social account. The recipient proves the account is theirs, keeps some, changes the caption and passes the rest to another person. Built for the CoinGecko × Superteam Long Tail event, Consumer Apps track.

- Product and engineering brief: [Dots-Pay-Meme-Drops.md](Dots-Pay-Meme-Drops.md)
- Build plan: [MILESTONES.md](MILESTONES.md)

## Status

**Milestones M0 and M1 are done: the Solana program is live on devnet and tested. M2 adds GitHub sign-in, sending and claiming on the website.**

| Part | State |
|---|---|
| Solana program | Deployed on devnet. Creates gifts, pays claims, splits a share into a payout and a child gift, and refunds what expires. 13 tests pass. |
| Devnet proof | A script runs the whole story with real transactions. Links are under [Evidence on devnet](#evidence-on-devnet). |
| Website (M2) | GitHub sign-in, a composer that funds a gift from your wallet, a gift page anyone can open, and "Keep all" for the GitHub account it was sent to. Built and unit tested; the full devnet run needs the secrets below. |
| Passing a gift forward, CoinGecko pricing | Not built. See the milestones. |

Everything runs on **Solana devnet with test tokens that have no market value**.

## Layout

| Path | What it is |
|---|---|
| `programs/meme_drops` | The Anchor program and its tests. |
| `apps/web` | The Next.js website and its API routes. |
| `scripts` | Devnet setup, deploy and the smoke test. |
| `docker` | The build image for the program. |
| `config/devnet.json` | Public addresses: cluster, program and token mints. No secrets. |
| `idl` | The program's interface files, copied out of each build so the website builds without Docker. |
| `keys` | Local keypairs. Ignored by git. Never commit or share them. |

## Prerequisites

- Node 22 or later and pnpm 12 (`corepack enable`)
- Docker, only to build, test or deploy the Solana program

## Run the website

```bash
pnpm install
pnpm dev
```

The site runs at http://localhost:3000. The setup page works with no secrets. Sending and claiming need a few, described below.

### Set up sign-in, sending and claiming

1. Create a GitHub OAuth app (github.com > Settings > Developer settings > OAuth Apps) with the callback URL `<APP_URL>/api/oauth/github/callback`. It asks for no scopes.
2. Copy `apps/web/.env.example` to `apps/web/.env.local` and fill in `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `SESSION_SECRET` (32 or more random characters), `DATABASE_URL`, `SOLANA_RPC_URL` (a private devnet RPC is best) and one of `APPROVER_KEY_PATH` or `APPROVER_SECRET_KEY`.
3. Keep a little devnet SOL on the approver. It pays the fee and the recipient's token account rent for every claim, so recipients need no SOL.
4. Create the tables: `pnpm --filter web db:migrate`. It is safe to run again.
5. `pnpm dev`, sign in, and open **Send a meme**. The sender's wallet needs devnet SOL for the funding fee and DEMO-BONK to send (`pnpm mint:to <wallet address> 1000000`).

How it fits together:

- **Sign-in.** A small OAuth flow with PKCE and a state value. The flow is saved for the browser that started it and can be used once. A gift is matched to the recipient's numeric GitHub account ID, never the username, so a renamed or re-registered username cannot claim it.
- **Funding.** The server builds the `create_drop` transaction and the sender's wallet signs it. The gift shows **Funded**, with its link and QR code, only after the network confirms it and the server has read the gift back from the chain.
- **Claiming.** Opening a gift page never uses up anything. The recipient signs in with GitHub, connects a wallet and taps **Keep all**. The server checks the account, builds the claim, checks the wallet's signature over exactly that transaction, co-signs as the approver and sends it. Any other account sees "This gift belongs to a different account."
- **If someone leaves early.** A funding or claim that confirms after its sender closed the tab is recorded the next time the gift page or the share page opens. Those pages only read the chain to do this; they never send anything.
- **Who pays for claims.** The approver pays each claim's fee and the recipient's token account rent. To keep that from being drained, one GitHub account can start at most 10 claims a day, and claims pause while the approver holds less than 0.01 SOL. Rate limits are kept in memory per server process, which is enough for one devnet instance; a shared store would be needed to run several.
- **Tests.** `pnpm test` runs the web tests with `node:test`. They use PGlite (Postgres compiled to WebAssembly) and a simulated program, so they need no secrets.

## Solana

### What the program does

Each gift is an account that holds its tokens in a vault only that account can sign for. A gift is split into equal shares called slots, one per recipient.

| Instruction | What it does |
|---|---|
| `create_drop` | Creates a gift and deposits `share_units × slot_count` in the same instruction. Records the mint, the deadline, the funder, the approver and a commitment to who each slot is for. |
| `claim` | Pays one slot's whole share to the recipient's wallet. Once per slot, strictly before the deadline. |
| `claim_and_pass` | Pays the part the recipient keeps and funds a child gift with the rest, in one instruction. If any step fails, nothing moves and the slot stays unclaimed. The child belongs to the person passing it on. |
| `refund_expired` | At or after the deadline, returns unclaimed shares to the wallet that funded the gift. Anyone can send it. Nobody can change where it goes. |

### Who is trusted

- **The program** enforces the amount, the mint, the deadline, one payout per slot and the refund destination.
- **The identity service** decides who a slot is for. Each gift records an approver key, and every claim must be signed by both the approver and the receiving wallet. The service signs only after it has verified the recipient's social account. Whoever holds that key could approve the wrong wallet for shares that are still unclaimed. It cannot touch claimed funds or change a refund.
- **A fee sponsor** can pay network fees for a claim. It cannot choose the destination.
- **The deployer key** can upgrade the program. That is acceptable for a devnet demo and would have to change before real assets.

This build uses the simplest sound form of approval: the approver co-signs the claim transaction. The brief's fuller design, a scoped signed approval the program checks itself, is listed under milestone M9.

### Limits

- Original Token Program only. Token-2022 mints are refused, so transfer fees, hooks and permanent delegates cannot apply.
- Up to 100 slots of equal size per gift, up to five handoffs, and a lifetime between one minute and 30 days.
- There is no instruction to close a settled gift yet, so account rent is not reclaimed.

### Tests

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

### Addresses on devnet

From `config/devnet.json`:

| What | Address |
|---|---|
| Program | [`2kfSWENGNzpoo27HvWaX7RGovC4Kb5xGhrXir39PHyzd`](https://explorer.solana.com/address/2kfSWENGNzpoo27HvWaX7RGovC4Kb5xGhrXir39PHyzd?cluster=devnet) |
| `DEMO-BONK` test mint, 5 decimals, no freeze authority | [`CTZ3NABq38pWkjMBLE5N7jaMqfBy5AfKVjapXLGv1FQA`](https://explorer.solana.com/address/CTZ3NABq38pWkjMBLE5N7jaMqfBy5AfKVjapXLGv1FQA?cluster=devnet) |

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

### Build

The program is built inside a Docker image, so every machine uses the same tools and Windows needs nothing but Docker. The image (`docker/Dockerfile`) is the Anchor 1.0.2 image with the Solana 4.x build tools added. It is built automatically the first time, which takes a few minutes.

```bash
pnpm program:build     # compile the program and write the interface files to idl/
pnpm program:test      # build, then run the tests
pnpm anchor <args>     # any Anchor command in the same image, for example: pnpm anchor keys list
```

The program is compiled for **SBPF v3**. Since [SIMD-0500](https://solana.com/upgrades/sbpfv3-programs), clusters refuse new deployments in any older format, and devnet already enforces it. That is why the build uses the Solana 4.x tools and the Anchor 1.2.2 crates.

### Deploy

```bash
pnpm program:build
pnpm program:upload    # create the deploy buffer and fill it, a few chunks per second
pnpm program:deploy    # send the final deploy transaction
```

The upload is its own step because the standard deploy command sends every chunk at once, and the public devnet RPC refuses most of them for rate limiting. `program:upload` writes only the chunks that are missing and can be run again until the buffer matches.

### Devnet setup scripts

You only need these to deploy your own copy or mint test tokens. The website reads the committed addresses.

```bash
pnpm keys                       # create missing local keypairs, list public keys and SOL balances
pnpm mint:create                # create the DEMO-BONK mint (keeps the existing one if config names it)
pnpm mint:to alice 10000000     # mint ten million DEMO-BONK to a key name or any address
pnpm smoke --refund             # run the whole story on devnet with real transactions
```

The devnet RPC faucet is closed, so `pnpm airdrop` is refused there. Fund the deployer address that `pnpm keys` prints at https://faucet.solana.com instead.

## CoinGecko

Not built yet. The plan (milestone M4) is a server-side price service that sizes a group gift before it is funded: how many shares of a budget clear a chosen dollar minimum at the current price. Because the demo token is a devnet test token, real BONK market data is shown only as a labeled reference. The reference mint in `config/devnet.json` was checked against CoinGecko's `bonk` listing.

## Credits

Meme Drops is a new feature for Dots Pay (now called Fazer), an existing private app for sending USDC to social accounts. This repository contains only new code written for this event. It reuses ideas from that app, not its source: paying an account by its stable numeric ID instead of its username, and a link that cannot move money on its own.
