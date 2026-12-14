# Dots Pay · Meme Drops

> Don't just forward the meme. Forward a piece of the coin.

Attach a Solana token to a meme and send it through a normal link to someone's social account. The recipient proves the account is theirs, keeps some, changes the caption and passes the rest to another person. Built for the CoinGecko × Superteam Long Tail event, Consumer Apps track.

- Product and engineering brief: [Dots-Pay-Meme-Drops.md](Dots-Pay-Meme-Drops.md)
- Build plan: [MILESTONES.md](MILESTONES.md)

## Status

**Milestone M0, foundation, is in place. Nothing can be sent or claimed yet.**

| Part | State |
|---|---|
| Solana program | A skeleton that builds and passes its template test. No gift logic yet. Not deployed. |
| Website | Starts and shows which network, program address and test token this build points at. |
| Devnet setup | Local keypairs, a `DEMO-BONK` test mint on devnet and a script that mints test tokens. |
| Identity, sharing, pass it forward, CoinGecko pricing | Not built. See the milestones. |

Everything runs on **Solana devnet with test tokens that have no market value**.

## Layout

| Path | What it is |
|---|---|
| `programs/meme_drops` | The Anchor program. |
| `apps/web` | The Next.js website and its API routes. |
| `scripts` | Devnet setup: keypairs, the test mint, and the Docker wrapper for Anchor. |
| `config/devnet.json` | Public addresses: cluster, program and token mints. No secrets. |
| `idl` | The program's interface files, copied out of each build so the website builds without Docker. |
| `keys` | Local keypairs. Ignored by git. Never commit or share them. |

## Prerequisites

- Node 22 or later and pnpm 12 (`corepack enable`)
- Docker, only to build or test the Solana program

## Run the website

```bash
pnpm install
pnpm dev
```

The site runs at http://localhost:3000. For the features in later milestones, copy `apps/web/.env.example` to `apps/web/.env.local` and fill it in.

## Solana

The program is built with Anchor 1.0.2 inside the pinned image `solanafoundation/anchor:v1.0.2`, so every machine uses the same toolchain and Windows needs nothing but Docker.

```bash
pnpm program:build     # anchor build, then copies the interface files to idl/
pnpm program:test      # builds, then runs the Rust tests
pnpm anchor <args>     # any other Anchor command, for example: pnpm anchor keys list
```

With Anchor installed locally you can call `anchor` directly instead.

Addresses on devnet, from `config/devnet.json`:

| What | Address |
|---|---|
| Program (not deployed yet) | `2kfSWENGNzpoo27HvWaX7RGovC4Kb5xGhrXir39PHyzd` |
| `DEMO-BONK` test mint, 5 decimals, no freeze authority | [`CTZ3NABq38pWkjMBLE5N7jaMqfBy5AfKVjapXLGv1FQA`](https://explorer.solana.com/address/CTZ3NABq38pWkjMBLE5N7jaMqfBy5AfKVjapXLGv1FQA?cluster=devnet) |

### Devnet setup scripts

You only need these to deploy your own copy or mint test tokens. The website reads the committed addresses.

```bash
pnpm keys                       # create missing local keypairs, list public keys and SOL balances
pnpm mint:create                # create the DEMO-BONK mint (keeps the existing one if config names it)
pnpm mint:to alice 10000000     # mint ten million DEMO-BONK to a key name or any address
```

The devnet RPC faucet is closed, so `pnpm airdrop` is refused there. Fund the deployer address that `pnpm keys` prints at https://faucet.solana.com instead.

## CoinGecko

Not built yet. The plan (milestone M4) is a server-side price service that sizes a group gift before it is funded: how many shares of a budget clear a chosen dollar minimum at the current price. Because the demo token is a devnet test token, real BONK market data is shown only as a labeled reference. The reference mint in `config/devnet.json` was checked against CoinGecko's `bonk` listing.

## Credits

Meme Drops is a new feature for Dots Pay (now called Fazer), an existing private app for sending USDC to social accounts. This repository contains only new code written for this event. It reuses ideas from that app, not its source: paying an account by its stable numeric ID instead of its username, and a link that cannot move money on its own.
