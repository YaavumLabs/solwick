# Deploying the website to Vercel

These steps put the website online so a judge can open a public test receipt without a wallet. They were written against the code; nobody has run them on Vercel yet. Everything stays on Solana devnet.

`next build` passes with production settings and does not touch the database at build time, so the database and secrets are only needed when the site runs.

## What you need first

- A Vercel account.
- A Postgres database. Neon (Vercel > Storage > Create > Neon) works. Any Postgres 14 or later does.
- A GitHub account to own a second OAuth app, the one for the deployed site.
- The approver keypair, `keys/approver.json`, with some devnet SOL on it. Its public key is recorded on every gift it approves, so use the same key everywhere you want those gifts to stay claimable. Use a key made for this devnet demo only, never one that holds anything of value, and replace it if it is ever pasted somewhere it should not be.
- Recommended: a CoinGecko Demo API key and a private devnet RPC URL. The public devnet RPC rate-limits quickly.

## 1. Choose the address

Decide the site's address before anything else, because `APP_URL` and the OAuth callback must match it exactly. Without a custom domain it is `https://<project-name>.vercel.app`. Below it is written `https://<your-domain>`.

## 2. Create the database tables

Copy the database's connection string. On Neon, use the pooled one (its host contains `-pooler`) and keep `?sslmode=require` at the end.

From the repository root on your computer, in PowerShell:

```powershell
$env:DATABASE_URL = "<the production connection string>"
corepack pnpm@12.3.4 --filter web db:migrate
Remove-Item Env:DATABASE_URL
```

It prints `Schema applied. 1 token(s) recorded.` It is safe to run again, and it upgrades a database made by an earlier version. A `DATABASE_URL` set in the shell wins over `apps/web/.env.local`, so this cannot touch your local database by mistake.

## 3. Create the GitHub OAuth app for the site

GitHub > Settings > Developer settings > OAuth Apps > New OAuth App:

- Homepage URL: `https://<your-domain>`
- Authorization callback URL: `https://<your-domain>/api/oauth/github/callback`

It asks for no scopes. Generate a client secret and keep it for step 5. Keep the local OAuth app as it is; one OAuth app has one callback address.

## 4. Import the project

Vercel > Add New > Project > import the repository.

| Setting | Value |
|---|---|
| Root Directory | `apps/web` |
| Framework Preset | Next.js (detected) |
| Include files outside the root directory in the Build Step | On (the default). The site reads `config/devnet.json` and `idl/` from the repository root. |
| Node.js Version | 22.x (Settings > Build and Deployment) |
| Build and install commands | Leave the defaults. |

The repository pins pnpm 12.3.4 in `package.json`. If the install step uses a different pnpm and fails, add the environment variable `ENABLE_EXPERIMENTAL_COREPACK=1` so Vercel uses the pinned one.

## 5. Set the environment variables

Settings > Environment Variables, for Production. Mark the secret ones as Sensitive.

| Variable | Value |
|---|---|
| `APP_URL` | `https://<your-domain>`, the origin only: no path and no trailing slash. |
| `GITHUB_CLIENT_ID` | From step 3. |
| `GITHUB_CLIENT_SECRET` | From step 3. Sensitive. |
| `SESSION_SECRET` | At least 32 random characters. Sensitive. Make one with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`. |
| `DATABASE_URL` | The pooled connection string from step 2. Sensitive. |
| `APPROVER_SECRET_KEY` | The whole contents of `keys/approver.json`, a JSON array of 64 numbers. Sensitive. Vercel has no key files, so do not set `APPROVER_KEY_PATH`. |
| `SOLANA_RPC_URL` | A private devnet RPC URL. Optional, but the public endpoint rate-limits. |
| `COINGECKO_API_KEY` | A CoinGecko Demo key. Optional: without it prices come from `/simple/price` by coin ID. |
| `GITHUB_TOKEN` | A GitHub token with no scopes. Optional: it raises profile lookups from 60 to 5,000 an hour. |
| `MARKET_DEMO_CONTROLS` | Leave unset in production. Set it to `1` only where you record the stale-price shot. |
| `GIFT_LIFETIME_MINUTES` | Leave unset in production (gifts last seven days). Set it to `5` only where you record the refund shot. |

Every variable is read on the server only; none is sent to the browser.

## 6. Deploy and check

Deploy, then check each of these:

1. `https://<your-domain>/` loads and shows **Devnet · Test tokens**.
2. `https://<your-domain>/size` shows a BONK price marked **Fresh** and **Powered by CoinGecko API**.
3. `https://<your-domain>/api/market/price?asset=DEMO-BONK` returns JSON. With `COINGECKO_API_KEY` set it includes `"source":"onchain"`.
4. **Sign in with GitHub** returns to the site signed in. A `redirect_uri` error means the callback in step 3 does not match `APP_URL` exactly.

In Settings > Functions, choosing the region closest to the database makes pages faster.

## 7. Make the public test receipt

1. Sign in as the sending account, connect a devnet wallet that holds a little SOL and some DEMO-BONK (`pnpm mint:to <wallet address> 1000000`), and send 1,000 DEMO-BONK to a second GitHub account.
2. Wait for **Funded**, then copy the gift link: `https://<your-domain>/g/<publicId>`.
3. Open that link in a private window. It must show the meme, the amount, the expiry and **Devnet · Test tokens** without a wallet and without signing in. Opening it never uses anything up.
4. Optionally sign in as the second account and **Keep all**, so the receipt shows the claim with its explorer link.
5. Put the link in the README under **Try it** and in the submission.

## If something goes wrong

| What you see | Likely cause |
|---|---|
| An error that names `APP_URL` | It has a path, a trailing slash or `http` on a public host. |
| GitHub says the redirect URI does not match | The OAuth app's callback is not exactly `<APP_URL>/api/oauth/github/callback`. |
| Gift pages fail but `/size` works | `DATABASE_URL` is wrong, `sslmode=require` is missing, or step 2 was not run. |
| "Claims are paused" or "Refunds are paused" | The approver holds less than 0.01 SOL. Fund its address at https://faucet.solana.com. |
| An error that names `APPROVER_SECRET_KEY` | The value is not the full 64-number array from the key file. |
| Prices show as unavailable | CoinGecko is rate-limiting or the key is wrong. Sends in exact token amounts still work. |

## What the deployment does not change

- Rate limits, the CoinGecko cache and the GitHub lookup cache live in each server instance. On Vercel several instances can run at once, so each keeps its own. That is fine for a demo and would need a shared store for real traffic.
- The approver pays the fee for every claim, pass and refund. Watch its balance during judging.
