# Demo video script

At most three minutes, following the judge walkthrough in section 12 of [the brief](../Dots-Pay-Meme-Drops.md). Every transaction shown is a real devnet transaction. Run [devnet-checks.md](devnet-checks.md) first: it creates most of what the video needs.

## Set up before recording

- **Three browser profiles**, each signed in to its own GitHub account with its own devnet wallet:
  - A sends;
  - B receives and passes on;
  - C is the next person.
  
  Keep a private window for "anyone with the link".
- **`apps/web/.env.local`** holds `COINGECKO_API_KEY` and `MARKET_DEMO_CONTROLS=1`, and the site is running.
- **A finished trail.** The 10,000,000 gift from check 3, with 6M, 3M and 1M kept. The video shows its trail rather than waiting on three more transactions.
- **An expired gift.** Ten minutes before recording, start the site with `GIFT_LIFETIME_MINUTES=5` and send 1,000 DEMO-BONK from A to B. Leave it unclaimed, then restart without the setting. The gift keeps its five-minute deadline, so it is expired when you need it.
- **A fresh gift from A to B** for the first shots, not yet claimed.
- **Recording setup.** Browser zoom at 125%. Bookmarks bar, other tabs and notifications hidden. No `.env.local`, key file, email address or seed phrase on screen.

## Shot list

| Time | Screen | Do | Say |
|---|---|---|---|
| 0:00–0:15 | The fresh gift link, private window | Show the meme card, the amount, the expiry and **Devnet · Test tokens**. No wallet is connected. | "What if the funniest thing in your group chat could carry a tip, and whoever got it could pass part of it on? This is a gift on Solana devnet, and anyone can read it without a wallet." |
| 0:15–0:35 | A's profile, **Send a meme** | Enter B's GitHub username and 1,000 DEMO-BONK, **Review**, approve in the wallet, then show **Funded** with the link and QR code. | "I send it to a GitHub account, not a wallet address. The server pins the account's numeric ID, so a renamed username can't take it. **Funded** shows only after the network confirms." |
| 0:35–0:50 | C's profile, then B's | Open the same link as C: **This gift belongs to a different account**. Switch to B. | "Sharing the link doesn't share the gift. Only the account it was sent to can claim." |
| 0:50–1:20 | B's profile, the 10M gift | **Keep some, pass the rest**: drag the slider to 60, edit the caption, enter C, **Review** to show both exact amounts, then **Sign and pass it on**. | "B keeps 60% and passes the rest to C with a new caption. One transaction pays B and funds C's gift. If any part fails, nothing moves." |
| 1:20–1:45 | C's profile, then **Follow the meme** | Show C's gift from B. Open the finished trail and point at 6M, 3M and 1M, nothing waiting, the balance line, and one explorer link. | "C can do the same again. The trail shows every caption and where the original 10 million went: kept, passed on or waiting. It always adds back up to 10 million." |
| 1:45–2:15 | `/size` | Budget 10,000,000 DEMO-BONK, 100 guests, $1 minimum. Point at the live BONK price, its age, **Fresh** and **Shares are below your minimum**. Press **Change guest list** and show the smaller group clearing $1. | "This is where CoinGecko changes the decision. At the live BONK price, this budget covers about 17 gifts of a dollar, not 100. The app suggests a smaller group, a bigger budget or a lower minimum, and never drops anyone by itself." |
| 2:15–2:30 | `/size`, **Demo controls** | Tick **Simulate a stale price**. Dollar recommendations turn off and the price is labeled as simulated. Untick it. | "If the price is too old, dollar amounts and suggestions switch off. Exact token gifts, claims and refunds keep working. This switch is a labeled simulation for the demo." |
| 2:30–2:50 | B's profile on the original 10M link, then A's on the expired gift | Show B's kept notice on the original gift. In A's profile, open the expired gift and press **Refund unclaimed**, then **View the refund**. | "The first link can't pay twice. A gift nobody claims goes back to whoever funded it, at a destination the program fixes and the server can't change." |
| 2:50–2:58 | The trail | Scroll back to the three captions. | "One meme. Three people. One original gift." |

## Rules for the recording

- Keep **Devnet · Test tokens** visible whenever an amount is on screen. Call dollar figures "at the BONK reference price". Never suggest the test token can be sold for that amount.
- Show only real transactions. A transaction recorded earlier is fine with its real signature and a "recorded earlier" caption.
- Converting tokens on claim is not built. If asked, recipients finish by keeping the tokens.
- **Accessibility.** Add captions: burned in, or an `.srt` uploaded with the video. Say what is being clicked, keep the cursor large, and avoid fast flashing transitions.
- **Length.** Trim pauses for the network; a cut is fine. The finished video must be 3:00 or less.
