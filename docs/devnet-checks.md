# Live checks on devnet

The program has run on devnet (`pnpm smoke --refund`, see the README). The website has only run against a simulated program in the tests. These are the checks still to run with real wallets, real GitHub accounts and the deployed program, in the order to run them. Each one names what it proves and which screenshot to take.

Record every transaction signature in the table at the end. Those links become the evidence in the README and the submission.

## Before you start

1. Put the keys in `apps/web/.env.local` (see the README's environment table). Set `COINGECKO_API_KEY` and, ideally, a private `SOLANA_RPC_URL`.
2. Check the local keys and balances: `pnpm keys`. The approver needs at least 0.05 devnet SOL. Top it up at https://faucet.solana.com.
3. Create or update the tables: `pnpm --filter web db:migrate`.
4. Line up the people. Each is a GitHub account signed in in its own browser profile or private window, with a devnet wallet (Phantom or Solflare switched to devnet).

   | Who | Used in | Needs |
   |---|---|---|
   | A, the sender | Every check | Devnet SOL for funding fees and DEMO-BONK: `pnpm mint:to <A's wallet> 20000000` |
   | B | Checks 2 to 7 | A wallet. No SOL needed. |
   | C, D, E | Checks 3 to 5 | A wallet each. No SOL needed. |
   | F | Check 5 | Nothing. It is the account that gets refused. |

5. Start the site: `pnpm dev`, then open http://localhost:3000.

## 1. CoinGecko price (PR #3)

1. Open http://localhost:3000/api/market/price?asset=DEMO-BONK. The JSON includes `"source":"onchain"`. Without the key it says `"simple"`; that also works, but check it once with the key.
2. Open `/size`. The BONK price shows **Fresh** and **Powered by CoinGecko API**.

Proves: the live price reaches the site through the server, with attribution.

## 2. Send and claim (PR #4)

1. As A, open **Send a meme**. Keep **One person**, enter B's GitHub username and 1,000 DEMO-BONK, **Review**, then fund with A's wallet.
2. The page shows **Funded** with the gift link and QR code only after the network confirms it. Follow **View the funding on the Solana explorer**.
3. Open the gift link in a private window, signed out. The meme, the amount, the expiry and **Devnet · Test tokens** show without a wallet. Reloading uses nothing up.
4. As C, open the link and sign in. It says **This gift belongs to a different account**.
5. As B, open the link, sign in, connect a wallet that holds no SOL and press **Keep all**. It confirms. On the explorer the approver paid the fee and B's wallet received 1,000 DEMO-BONK.
6. Open the link again as anyone. It says the gift has already been claimed.

Proves: a social account can receive without posting an address, sharing the link does not move the right to claim, and a link pays once.

## 3. Pass It Forward and the trail (PR #6)

1. As A, send 10,000,000 DEMO-BONK to B.
2. As B, open the gift, connect a wallet and choose **Keep some, pass the rest**. Set the slider to 60, change the caption and pass it to C. Press **Review**, check the two exact amounts, then **Sign and pass it on**. **Screenshot: the split review.**
3. On the explorer, one transaction pays B 6,000,000 and funds a new gift holding 4,000,000. The page moves to the new gift's link.
4. As C, open that link, keep 3,000,000 and pass 1,000,000 to D. **Screenshot: the next person's claim.**
5. As D, open the newest link and **Keep all**.
6. Open **Follow the meme** from any of the gift pages, signed in as A, B, C or D. It shows the three captions in order with 6,000,000, 3,000,000 and 1,000,000 kept, nothing waiting, and the balance line. **Screenshot: the completed trail.**
7. As B, open the first link again. It shows you kept your part.

Proves: one gift becomes a payout and a new promise, and the original 10M still adds up after two handoffs.

## 4. Recovery after leaving early (PR #6)

1. As A, send another gift to B. As B, start a pass. When the wallet asks to sign, reject it. Nothing is sent, and B can try again.
2. Start the pass again, sign, and close the tab at once.
3. Reopen the gift. It says **We're checking the transfer. You don't need to send again.** A reload soon shows the pass confirmed and the new link, with no second transaction on the explorer.

Proves: a refresh or a closed wallet never sends twice and never loses a confirmed transfer.

## 5. Token Rain (PR #7)

1. As A, open **Send a meme**. Check that the signed-in page renders: this page has not been seen signed in yet.
2. Choose **Token Rain, up to 4 guests**, add B, C, D and E, switch the budget to **US dollars** and enter $4 while the price is **Fresh**.
3. **Review** shows the exact DEMO-BONK per guest, the price and its time. Fund it.
4. As B, C, D and E in turn, open the link and **Keep all**. Each gets one equal share. A second try by any of them is refused.
5. As F, open the link. It says **You are not on this guest list**.
6. As A, open the share page `/drops/<id>`. It shows **Guests: 4 of 4 claimed** and the guest list. The public gift page shows only the count.

Proves: a live price sets the token amount, and each guest can claim only their own share.

## 6. The share-size warning and the stale price (PR #7)

1. In the composer, choose Token Rain with four guests, a budget of 100,000 DEMO-BONK and a $1 minimum per guest. The warning **Shares are below your minimum** offers **Change guest list**, **Increase budget** and **Change my minimum**. **Screenshot: the share-size warning** (one from `/size` with the live price is already in `docs/screenshots/share-size-warning.jpg`).
2. Restart the site with `MARKET_DEMO_CONTROLS=1` added to `apps/web/.env.local`. Tick **Simulate a stale price** under **Demo controls**. Dollar entry and recommendations turn off, the price is labeled as simulated, and a send in exact DEMO-BONK still works.

Proves: CoinGecko changes the sender's decision, and the app stays honest when the price is old.

## 7. Refunds (M5)

Gifts normally last seven days. For this check set `GIFT_LIFETIME_MINUTES=5` in `apps/web/.env.local` and restart the site. Claims close 90 seconds before the deadline.

1. As A, send 1,000 DEMO-BONK to B. Nobody claims it.
2. After five minutes, open the gift as B. It has expired and can no longer be claimed.
3. As A, open the gift. It offers **Refund unclaimed 1,000 DEMO-BONK**. Press it; no wallet is needed. It confirms, and **View the refund** opens the explorer: the approver paid the fee and A's wallet got the 1,000 back.
4. Open **Follow the meme** for that gift. The step reads **Expired and refunded to whoever sent it**, and says the 1,000 went back to A.
5. A refund for a passed gift goes to the person who passed it, not the original sender. As A, send 1,000 to B. As B, keep 60% and pass the rest to C within the five minutes. C does not claim. After the child gift expires, B opens the child's share page, presses **Refund unclaimed**, and the 400 return to B's wallet. The trail says they went back to B, not A.
6. Remove `GIFT_LIFETIME_MINUTES` and restart.

Proves: unclaimed money returns to whoever funded it, and the server cannot send it anywhere else.

## 8. The deployed site

After following [deploy.md](deploy.md), repeat check 2 on the deployed site and keep its gift link as the public test receipt. Open it in a private window to confirm it needs no wallet and no sign-in.

## Evidence to record

| Check | What | Signature or link |
|---|---|---|
| 2 | Funding of the 1,000 gift | |
| 2 | B's claim | |
| 3 | A funds 10,000,000 | |
| 3 | B keeps 6M and passes 4M | |
| 3 | C keeps 3M and passes 1M | |
| 3 | D keeps 1M | |
| 5 | Token Rain funding | |
| 5 | Four guest claims | |
| 7 | Refund to the sender | |
| 7 | Refund of a passed gift to the passer | |
| 8 | Public test receipt | |

## Screenshots to take

Save them in `docs/screenshots/` and link them from the README. Show only test accounts and test wallets.

1. The split review (check 3, step 2).
2. The next person's claim (check 3, step 4).
3. The share-size warning (done from `/size`; optionally retake it in the composer in check 6).
4. The completed trail (check 3, step 6).
