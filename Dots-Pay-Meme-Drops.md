# Dots Pay · Meme Drops

> **Don't just forward the meme. Forward a piece of the coin.**

**Product and engineering brief** · 14 December 2026 · Solana · USD · [CoinGecko × Superteam Long Tail, Consumer Apps](https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data/)

**What we're building.** Attach a supported Solana token to a meme, send it through a normal link and let the intended recipient keep some, add a caption and pass the rest to another person. Everyone can verify where their share went. Nobody has to post a wallet address in a group chat.

**Status.** This is a build specification for a new Dots Pay feature. The existing app is also called Fazer. Section 8 explains how this feature relates to it. All new screens, onchain actions, integrations and success criteria below are proposed. The walkthrough uses a published historical price and fictional gifts. No deployment, working swap or user activity is claimed.

[Opening demo](#1-the-meme-that-keeps-going) · [Product flow](#3-the-product-flow) · [CoinGecko](#5-the-decision-coingecko-powers) · [Engineering](#7-how-the-money-moves) · [Tests](#10-acceptance-tests) · [Judge walkthrough](#12-the-judge-walkthrough)

### Build this first

| Decision | Recommendation |
|---|---|
| First audience | Creators and small communities that already share memes in chats |
| Hero interaction | One person receives a tip, changes the caption and forwards a chosen portion to someone else |
| First runnable path | Website, GitHub sign-in, two separate accounts, Solana devnet wallets and one clearly labeled test token |
| CoinGecko moment | Before funding, change the number of recipients and show how many shares clear a chosen USD minimum |
| Proof of completion | The second person claims the forwarded portion, the first link cannot pay again and the original budget balances |

The story below shows the complete cross-platform vision. Start with two GitHub accounts so nobody needs a paid social API just to reproduce the core handoff.

---

## 1. The meme that keeps going

A developer posts a photo of a cat asleep on a keyboard with the caption **“Me waiting for the build to pass.”** A friend tips the creator. The creator remembers who actually fixed the build.

| Moment | What the person sees | What happens to the money |
|---|---|---|
| 1. Send | The friend taps **Send a meme tip**, picks BONK and addresses the gift to the creator's X account. | The friend funds 10,000,000 BONK. |
| 2. Open | The creator opens the link in a group chat. Someone else who opens it sees a preview. | The creator verifies the intended account and a destination wallet. The link alone cannot spend the gift. |
| 3. Remix | The creator changes the caption to **“Me finding out who fixed it.”** They tap **Keep 60% · Pass 40%** and select the developer's GitHub profile. | 6,000,000 go to the creator. 4,000,000 are reserved for the developer in a new gift. |
| 4. Pass it on | The developer adds **“It was the intern.”** They keep 3,000,000 and send the rest to a friend who verified a Discord account. | 3,000,000 reach the developer. 1,000,000 remain for the last friend. |
| 5. Finish | The last friend taps **Keep all**. The card unfolds into the three captions. | All 10,000,000 have reached recipients. The outstanding balance is zero. |

This example assumes the sender or fee sponsor covers network and account setup costs separately. Every person can keep the entire gift. Forwarding is optional and earns no referral reward.

### The moment to show a judge

Ask **“How much BONK did this group actually give away?”** The three links displayed 10 million, 4 million and 1 million. Adding them produces 15 million. Open **Follow the meme** to reveal the original 10 million moving through three hands.

```text
Original gift                      10,000,000 BONK
  ├─ Creator kept                   6,000,000
  └─ Passed to the developer        4,000,000
       ├─ Developer kept            3,000,000
       └─ Final friend kept         1,000,000

New money added      0     ·     Waiting to claim      0
```

The order of the captions tells the story. The original deposit, final payouts and outstanding amount tell the truth. Only show a public trail if the participants opt in. The private view still works if nobody opts in.

**One exact design choice.** Tapping the phone's ordinary Share button only copies the current link. Tapping **Pass it forward** creates a funded child gift after the recipient approves the split. Sending a screenshot never gives away coins.

## 2. Who would use this again?

| Person | Recurring situation | Reason to choose Dots Pay |
|---|---|---|
| A creator or community member | A funny post deserves a tip and the person behind it hasn't shared a wallet. | Address it to an account they can prove they own. |
| A small community host | A group deserves a reward after shipping something together. | Reserve a share per person and see whether the budget stretches far enough before paying. |
| A recipient new to Solana | A friend sends a token they don't recognize. | Inspect the token, its estimated value and the choices available before connecting a wallet. |
| A returning recipient | Someone else deserves part of the credit. | Share a real portion of the same tip with a personal caption. |

**The reason to build this instead of another tip link.** [PigeonSend](https://pigeonsend.app/terms) describes sending to social accounts and by link. [Giftly](https://giftly.lol/) already offers personalized token claim links. Dots Pay's pitch should lead with the **remix, split and onward gift**, plus the ability to size a group reward using actual market conditions. These public descriptions establish overlap. They do not prove exclusivity or confirm hackathon entry.

**What would disprove the idea?** If recipients consistently keep everything and hosts ignore the share-size preview, the strongest two product hypotheses are weak. Measure those behaviors before building more social integrations.

## 3. The product flow

```mermaid
flowchart TD
    A["Pick meme and recipient"] --> B["Choose token and budget"]
    B --> C["Preview value, fees and each share"]
    C --> D["Approve deposit on Solana"]
    D --> E["Share link or QR"]
    E --> F["Verify account and receiving wallet"]
    F --> G{"Recipient chooses"}
    G --> H["Keep all"]
    G --> I["Keep some and fund a new meme"]
    G --> J["Claim tokens, then review USDC swap"]
    I --> E
    E --> K["Return unclaimed funds after expiry"]
```

### Screen 1 · Create

Lead with **Send a meme**. Secondary actions are **Open a gift** and **My drops**. Let the user try the composer before connecting a wallet. A shared link opens the gift directly.

- Pick an original template or upload an image the sender has permission to share. Support static PNG, JPEG and WebP first. Let the sender crop it, add a short caption and provide alt text. Offer a text-only gift.
- Give the recipient a choice to keep the original image, change the caption or choose their own image for a child. Preserve the parent's original card. Ask for permission before carrying private media into a public card.
- Choose **One person**, **Token Rain** or **On Me**. Start on One person. Keep the first screen free of price charts and unnecessary wallet controls.
- Preserve an unfinished draft locally. Never save wallet secrets, authorization codes or other people's private images in analytics.

### Screen 2 · Pick who can claim

| Starting point | How to address the person | How the gift travels |
|---|---|---|
| X | Select a profile with the extension or resolve a pasted profile to its stable account ID. | Copy a reply or DM link. The sender decides where to post. |
| GitHub | Paste the contributor's profile or pick the existing profile action. | Share a link to the verified GitHub account. |
| Discord | Use an explicitly invoked user action or choose a previously verified contact. | Show a private review link to the sender. |
| Telegram | Use a verified contact or a reply handled by a standalone regular bot. | Open the independent Dots Pay website. |
| Farcaster | Resolve the account to its verified numeric identifier. | Share an ordinary URL. |
| WhatsApp, email or QR | Name a supported account the recipient can prove, or use the private invitation flow below. | Paste the same URL or display its QR code. |

**Delivery and ownership are separate.** A gift addressed to a GitHub account can arrive through WhatsApp. The recipient signs in with GitHub. The product has no reason to read WhatsApp contacts or assume who opened the link. Native buttons are conveniences. Plain links are the universal path wherever URLs are allowed.

**When the sender knows no supported handle.** Offer a private invitation. A visitor opens it, signs in and proves control of a destination wallet. The sender sees a claim request and confirms the person through a channel they already trust. Approval binds one verified identity and wallet to the gift. Until then the money stays reserved. Never pay the first browser to load a URL. Show the sender that this option requires them to come back.

**Telegram boundary.** [Telegram's blockchain guidelines](https://core.telegram.org/bots/blockchain-guidelines) restrict Mini Apps and associated bots. Ship the independent web link first. A regular bot without a Mini App component is a possible separate integration. Keep the Solana flow out of the existing Mini App and its connected bot.

### Screen 3 · Pick a coin and amount

Start with a short reviewed list of Solana tokens. BONK is the example memecoin and USDC is the stable-denominated option. Show only mints approved for the selected network. A **mint** is the token's unique onchain address. Never accept a ticker or logo as proof of identity.

- **Enter dollars.** The sender types $5. Calculate the token quantity with a fresh CoinGecko reference and show the exact amount before signing. The sender must own enough of that token. Any purchase or exchange to fund a gift is a separate future action.
- **Enter tokens.** The sender enters a quantity such as 10 million BONK. Display the current USD estimate, price timestamp and any concerns about selling a small share.
- **Show the promise.** “You’re sending 10,000,000 BONK. Its dollar value can change.” Display the receiving account, chain, token address, claim deadline, fees and refund destination in the review.
- If someone pastes an unfamiliar mint, open a read-only information view. Explain what is missing. A token becomes sendable only after support is verified.

### Screen 4 · Fund and share

A wallet approval moves the exact units into an account controlled by the Solana program. Check final confirmation before showing **Funded** or enabling the share button. If the device disconnects, reopen the same pending operation.

Generate a non-secret gift URL such as `https://example.com/g/7mQk…` and a QR code for the same address. The real URL uses a long random identifier. The QR contains no key, private claim code or authorization. Provide **Copy link**, **Share**, **Show QR** and **Download card**. Only a deliberate sender action shares anything externally.

The default social preview can say **“Someone sent you a meme.”** Keep the name, amount and private media hidden unless the sender explicitly chooses a richer preview. Do not count link previews as opens, reserve a share on a page load or imply a cached preview reflects live funds.

### Screen 5 · Open and decide

The recipient first sees the meme, the chain, the token address, the token amount, an estimated dollar value when available and the expiry time. Use a clear **Devnet · Test tokens** label in the demo. Offer **Verify it’s me** before asking for a wallet connection. Ask only for the relevant social account.

After verification, the recipient connects a Solana wallet or chooses a supported embedded wallet. Show the destination and have the recipient prove control. For a first release, a connected wallet is sufficient. If embedded setup has not shipped, say a wallet is needed at claim time.

1. **Keep all** transfers the full share to the verified wallet.
2. **Keep some and pass the rest** opens the remix drawer in section 4.
3. **Claim, then swap to USDC** first delivers the original tokens. A separate quote and wallet confirmation follow if available. If the swap fails, the original tokens remain with the recipient.

There is no request to send money to the sender, reveal a recovery phrase or approve unlimited token access. If sponsored claims are unavailable, show the exact network costs before the user decides to proceed.

### Screen 6 · My drops and the meme trail

Use three tabs, **Sent**, **Received** and **Waiting**. Each gift opens its own page with the original caption, network, exact token amounts, evidence links, expiry, timestamped estimates and any outstanding action.

In **Follow the meme**, each step shows the caption, how much the person kept and how much they passed on. Collapse private steps to an anonymous marker. Public sharing starts off. Use separate permissions for media, names and transaction links. Explain that public blockchain transactions can remain traceable even if the app hides identities.

## 4. Six features that work together

### Meme Drops

The meme is the front of the gift. The funded claim lives behind its link. Share the meme as a preview image, a link or a QR. A copied image contains no private key. Let the sender report misuse or hide the image without preventing a legitimate recipient from reaching their funds through a plain receipt.

### Pass It Forward

The recipient selects a percentage or an exact quantity, previews both amounts, verifies the next account and edits a caption. One approval pays their kept share and reserves the rest for the next recipient. If either leg fails, both changes roll back. The first recipient can still keep everything.

A child gift belongs to the person who passed it on. Their wallet is the refund destination if the next person never claims. The original host cannot reclaim a completed handoff. Every child gets a fresh ID, recipient, expiry and privacy decision. Disable self-forwarding in the UI, cap demo depth at five handoffs and keep **Claim all** available at the cap. No leaderboard or payout rewards the number of hops.

### Token Rain

Distribute a fixed budget to a named group of up to **100 friends** in the full design. A friend may join by explicit invitation before funding. The host confirms the final roster and every share. One reserved share per selected identity means a slow recipient gets the same amount as the first person online.

For a large group, store a compact commitment to the roster in the gift account. Each person proves membership for one numbered place. Track used places in a bitmap. Avoid sending 100 transfers in a single wallet approval. Prove the first working flow with four recipients and test at 100 before advertising that capacity.

### Claim Your Way

Offer **Keep BONK** as the default. For supported, actively traded assets, compare the estimated dollar value with what a quote provider would return for this exact size. Label the expected USDC, costs, price impact when reported and minimum output when enforceable. Let the recipient decline and keep their tokens. The USDC option is an exchange, not a bank withdrawal.

### CoinGecko Intelligence

Help the sender decide **how much to fund, how many people the budget can cover and whether conversion is practical**. Use one sentence on the primary screen. Put source, timestamp and calculation behind **Why this amount?** Section 5 defines these rules.

### On Me

Keep the prepaid group promise as an optional mode. One host offers coffee when SOL reaches a milestone and another adds pizza under a different rule. Both pre-fund fixed USDC amounts for named guests. Guests put up no money, make no predictions and cannot lose a stake.

Each offer uses two consecutive scheduled CoinGecko SOL/USD readings at or above the chosen threshold after funding. In the proposed live mode, check every ten minutes and require a distinct timestamp no older than two minutes. A stale, absent or lower reading breaks the streak. Once open, a later price drop cannot close the offer. Give guests 48 hours from opening to claim. If the milestone is missed, refund the full offer after the final reporting window. If only some friends claim, refund the remaining shares to that particular host after 48 hours.

The app reports observed prices to the program using signed messages. The program checks the authorized reporter, time slots and threshold. The app must disclose that the reporter is trusted. No hardcoded price can release a funded gift. Keep the feature separate from the core send path. Follow [CoinGecko's terms](https://www.coingecko.com/en/api_terms) and keep wagers, paid predictions and gambling mechanics out of the product.

## 5. The decision CoinGecko powers

### The $18.70 group experiment

A host has 10,000,000 BONK and wants each friend to receive **at least $1 of estimated value at the time of funding**. They select 100 friends. Dots Pay shows the result before they spend a network fee.

Using the [CoinGecko BONK close for December 13, 2026](https://www.coingecko.com/en/coins/bonk/historical_data) of **$0.00000187** per BONK, the example budget has a reference value of **$18.70**. This is a historical illustration using the displayed rounded close. It is not a live quote.

| Guests | BONK per guest before any remainder | USD reference per guest | Meets the host's $1 setting? |
|---:|---:|---:|---|
| 100 | 100,000 | $0.187 | No |
| 20 | 500,000 | $0.935 | No |
| 10 | 1,000,000 | $1.87 | Yes |
| 4 | 2,500,000 | $4.675 | Yes |

**The product says** “At this price, your budget covers up to 18 gifts of about $1. You selected 100 people.”

Offer **Change guest list**, **Increase budget** and **Change my minimum**. Never silently remove people. Show the host the exact token units each person receives before approval. The $1 is a preference, not a lasting guarantee. A screen showing only two decimal places must still compare unrounded values.

**A second test** uses a made-up quote to show the interaction. A 1,000,000 BONK share has a $1.87 reference in this scenario. Suppose a current route would return 1.69 USDC and the example USDC price is $1.00. That is about 9.6% below the reference. If the user set a 5% maximum gap, show **Keep BONK or refresh quote**. Never present this example as a fetched price or a real swap.

### Data calls and behavior

| Question | Source | Product decision |
|---|---|---|
| What is this exact asset worth? | [CoinGecko price by token address](https://docs.coingecko.com/demo/reference/onchain-simple-price) using the Solana network and reviewed mainnet mint | Calculate the token amount for a USD budget. Recalculate the group preview and show price age. |
| Is there enough trading activity to consider a conversion? | Same response with 24-hour volume, total reserve and latest trade time where available | Flag missing or inactive data and avoid offering a conversion based on a stale reference. |
| What is the USD reference for SOL or USDC? | [Simple Price](https://docs.coingecko.com/demo/reference/simple-price) with reviewed IDs, USD and update timestamps | Estimate network cost in dollars and compare a USDC route with the original token's USD reference. Power On Me observations. |
| How did the price move? | [Historical chart by ID](https://docs.coingecko.com/demo/reference/coins-id-market-chart) for a reviewed asset with coverage | Explain price movement since creation. Show the actual sample time. Hide unavailable history. |
| What could this wallet receive if it sold now? | [Jupiter Swap API](https://developers.jup.ag/docs/swap), requested for the exact input units | Give a separate, expiring conversion quote. Refresh after claiming. |

A valid CoinGecko price cannot establish token authenticity or guarantee a sale. The exact mint and allowed token program identify the asset. Volume and reserves are context. Only a current route for the actual amount can support a conversion preview.

### API contract for the build

Use server-side calls. The following are proposed Demo API request paths under `https://api.coingecko.com/api/v3`. Bind identifiers from the approved asset registry. Never accept a full upstream URL supplied by a visitor.

```http
GET /onchain/simple/networks/solana/token_price/{mint}?include_24hr_vol=true&include_total_reserve_in_usd=true&include_inactive_source=false
GET /simple/price?ids=solana,usd-coin&vs_currencies=usd&include_last_updated_at=true
GET /coins/bonk/market_chart?vs_currency=usd&days=1
```

Read the token price, latest trade timestamp, total reserve and 24-hour volume by exact mint. Keep both the provider's source time and the app's retrieval time. If fields are absent, show **Unavailable**. Do not infer zero or label a token safe. Cache and batch requests by mint, coalesce simultaneous reads and back off on rate limits. Keep raw responses out of public gift URLs and client logs.

- **Fresh.** Proposed defaults for the initial actively traded set are a retrieval age of at most 60 seconds and a latest trade age of at most five minutes. Reject timestamps in the future. Expose the policy in the review.
- **Stale or missing.** Disable USD-based creation, minimum-value recommendations and conversion suggestions. A supported token can still be sent in exact units after confirmation. Previously funded claims and refunds stay available even if every market service is down.
- **Before signing.** Refresh the reference. If the intended USD amount now produces a different token quantity, ask the sender to review it again. After funding, token units are fixed.
- **Conversion.** Compare the route's expected output in USD with the input reference. Show route fees already included and any separate network charges without double counting. Use the host's minimum only for the funding estimate. The recipient chooses their own conversion limit. Never execute from a background refresh.
- **Attribution.** Place linked **Powered by CoinGecko API** beside prices and market-derived recommendations using the [attribution guide](https://brand.coingecko.com/resources/attribution-guide). Distinguish quotes from market data.

### Amount rules

Use integer token base units for all transfers and decimal arithmetic for USD. Read decimals from the approved mint. Reject a quantity with more precision than the token permits.

```text
base units for a USD budget = floor(budget USD × 10^decimals / token price USD)
equal share units           = floor(total units / guest count)
unallocated remainder       = total units − guest count × equal share units
share reference USD         = equal share units × token price USD / 10^decimals
keep units                  = floor(claimable units × keep percent / 100)
child gift units            = claimable units − keep units
```

For Rain, fund only the allocated shares and leave the remainder with the host. For forwarding, preserve every unit in the two outputs. Reject a zero-size share. Show **Keep all** for 100% and **Pass all** for 0%, if supported. For a minimum-value request, calculate the required units per guest by rounding up first. Divide the budget in base units by that requirement and round down. Cap the result at the supported group size.

## 6. What the app should feel like

**A message first, a wallet review second.** The meme and its caption are the largest objects. One primary action sits within thumb reach. Show the chain and the exact token quantity together. Put valuation, timing, routing and proof one tap away without hiding fees or irreversible actions.

| View | Primary action | Visible before the tap |
|---|---|---|
| Home | Send a meme | Recent drafts and gifts waiting for you |
| Composer | Choose recipient | Cropped art, caption and visibility setting |
| Review | Fund gift | Account, token, amount, USD estimate, fees, expiry and refund terms |
| Funded | Share link | Confirmed status, QR, private preview and link-copy action |
| Recipient | Verify account | Who can claim, asset, amount, deadline and test-network warning |
| Remix | Review split | Two exact outputs, next recipient and caption preview |
| Receipt | Follow the meme | Amount delivered, amount passed on, pending balance and transaction evidence |

Match the existing app's typography, light and dark modes and bottom-sheet pattern. Use a bottom sheet for review and remix, a clear loading screen for cold start and a toast for copy feedback. An implementation inside the existing app follows that app's own design system. The public module has its own styling.

**Motion.** A single token counter divides into two labeled amounts as the user moves the split slider. Once finalized, the new caption peels away into a second card. Never animate success before confirmation. Provide keyboard controls, a numeric alternative to the slider, a reduced-motion state, alt text and a text equivalent for the trail. Status changes must not depend on color.

**Recovery copy.** Use clear, specific states. “This gift belongs to a different account.” “We’re checking the transfer. You don’t need to send again.” “Price unavailable. You can still claim 1,000,000 tokens.” “The swap didn’t go through. Your tokens are in your wallet.”

## 7. How the money moves

### Network boundary

**Hackathon build.** Move an explicitly named token such as `DEMO-BONK` between Solana devnet wallets. Use a separate test USDC mint for On Me if implemented. Test tokens have no market value. Fetch real mainnet BONK data only as a labeled reference for showing the USD and group-sizing experience. Store the demo-to-reference mapping separately. Never send the devnet mint to a mainnet exchange.

**Real-asset version.** Support a curated set of mainnet mints only after independent review of the program, funding, recovery and signing infrastructure. Use separate network configuration, databases or strict partitions, programs, wallets, service keys and explorer links. Do not add a one-click mainnet switch to the judge demo.

### Component map

```mermaid
flowchart LR
    A["Profile button, chat or QR"] --> W["Dots Pay website"]
    W --> I["Account verification"]
    W --> M["Market data service"]
    M --> C["CoinGecko"]
    W --> S["Sender or recipient wallet"]
    I --> V["Scoped claim approval"]
    S --> P["Solana gift program"]
    V --> P
    P --> E["Token vault and claim records"]
    E --> R["Confirmation and receipts"]
    R --> W
    W -. "Optional after payout" .-> J["Separate USDC swap"]
```

**Who is trusted.** Solana enforces the amount, mint, deadline and permitted payout. The identity service confirms the offchain account and issues a narrow approval. A compromised identity signer could misidentify a recipient. On Me adds a trusted price reporter. The app must describe those dependencies. Do not advertise fully trustless identity or permissionless price verification.

### Program accounts and actions

Use a [program-derived address](https://solana.com/docs/core/pda) for each gift's state and as authority over a dedicated token vault. Begin with the original [Solana Token Program](https://solana.com/docs/tokens). Use [checked transfers](https://solana.com/docs/tokens/basics/transfer-tokens) and validate the mint, token program, account owner and decimals. Exclude tokens with unreviewed transfer fees, freeze behavior, permanent delegates or transfer hooks. Add support for [token extensions](https://solana.com/docs/tokens/extensions) only after testing their exact effects.

| Proposed action | Required behavior |
|---|---|
| `create_drop` | Lock the sender's approved token quantity and immutable guest commitment, expiry, mint, refund destination and optional parent. Creation and funding succeed together. |
| `claim` | Verify destination wallet approval, intended account proof, network, correct share, open status, time and unused slot. Mark the slot used and pay it once. |
| `claim_and_pass` | Consume one share, pay the kept units and fund the child from the same parent vault in one [atomic transaction](https://solana.com/docs/core/transactions). Bind the next guest and refund address in the approval. |
| `open_round` | For On Me only, accept two authorized, distinct and consecutive price reports meeting the pre-funded rule. Never reopen a resolved offer. |
| `refund_expired` | After the cutoff, return only unclaimed units to that gift's original refund wallet. A scheduled worker or another caller can submit the instruction. They cannot change the beneficiary. |
| `close_drop` | Close settled accounts only when liabilities are zero. Return account rent according to the disclosed funding policy. Preserve evidence of settled outcomes. |

**Guest commitment.** Generate a different random secret salt for each guest and drop. Commit to the drop ID, slot, amount and salted stable identity. Keep the social mapping private. For Rain, commit to an ordered tree of those entries and give each authenticated guest only their own proof. Keep an encrypted backup and recovery procedure for the mapping. Never put raw social IDs or reusable credentials in a public account.

**Authorization.** Verify the account using the platform's sign-in flow. Bind a fresh wallet challenge to the domain, network, gift and action. The service signs a short-lived approval for the exact program, slot, action, mint, units, destination, split details, nonce and deadline. The wallet also approves the intended action. The program verifies the trusted authorization, the wallet signature and the unused slot. A fee sponsor may pay network costs but cannot select a different destination. For an unnamed invitation, require separate host approval of the chosen identity and destination before any payout.

**State and finality.** Draft → Funding → Funded → Claimable → Partly claimed → Settled. Direct gifts can skip Partly claimed. On Me inserts Waiting for condition. Default ordinary gifts to seven days from funding, with the precise date and time visible before signing. Each child starts its own countdown. At expiry, only the outstanding amount becomes refundable. The program's clock decides the boundary. Allow claims strictly before the deadline and refunds at or after it. Distinguish **Refund available** from **Refund finalized**. The worker reconciles chain state before every retry.

**Accounting.** In base units, for each vault, deposited = kept payouts + child funding + refunds + unspent balance. Across the entire family of gifts, count only outside deposits, final payouts, actual refunds and remaining balances. Internal handoffs cancel out. Track transaction fees, account rent and optional swap fees separately. Disallow unsupported transfers that would break this invariant. If unrelated tokens are sent directly to a vault, quarantine the excess in accounting and never add it to a guest's entitlement.

### USDC conversion

Use a [Jupiter order](https://developers.jup.ag/docs/swap) for an exact input amount with the correct mainnet token and USDC mints. An indicative quote may be requested before claiming. After the original asset arrives, refresh the quote, show the receiving address and amounts, verify the intended transaction, get separate wallet approval, then execute and reconcile.

Do not call the result a guaranteed USDC payout. If the route disappears, the recipient rejects it or the quoted minimum no longer holds, retain the received tokens and allow a fresh review. If execution is uncertain, reconcile before retrying. In a devnet presentation show a labeled read-only mainnet quote or a clearly labeled example. Do not simulate a successful mainnet transaction.

## 8. How this relates to Dots Pay

Dots Pay, now called Fazer, is an existing private app for sending USDC to a social account. Meme Drops is a separate feature built for this event. The existing app's source stays private, so this section describes the relationship without naming its files.

| Dots Pay already does | Meme Drops adds |
|---|---|
| Pays an account by its stable numeric ID on X, GitHub, Discord and Telegram, never by its username | A private mapping between one verified account and a guest slot in a gift. A username change cannot redirect a gift. |
| Gives the sender a claim link that cannot move money on its own | Rich previews, QR export, private invitations and a clear separation of sharing from funding |
| Sends one token, USDC | A separate, validated multi-token gift on Solana with a reviewed list of mints |
| Holds unclaimed payments in a contract on another chain, with deadlines and refunds | A new Solana-native program with partial claims and child gifts. The existing contract does not provide this settlement layer. |
| Uses CoinGecko only to estimate network fees | Token pricing and share-size recommendations. A fee estimate is never reused as a transfer price. |
| Offers profile buttons through a browser extension | An optional **Send meme** entry to the web composer. No signing logic in the extension. |

**Submission boundary.** The existing app's repository and history stay private. This repository contains only new code and material the contributors have agreed can be shared. The feature must run from a clean checkout without any private service. A standalone web composer, one functioning identity provider, the devnet program and a public receipt view make that possible. The existing app can link into it. Credit previous work and document what changed since December 1.

## 9. Proposed service and data contracts

### Minimal records

| Record | Required fields |
|---|---|
| Asset | Network, mint, token program, decimals, display name, approved status, reviewed market ID and optional demo reference mapping |
| Identity | Internal user, provider, stable provider ID, verified time, private display preferences and revocation status |
| Drop | ID, network, program, vault, parent, mint, sender, refund wallet, funded units, confirmed signature, expiry, mode, visibility and state |
| Guest slot | Drop, index, committed identity, share units, status, bound destination, authorization expiry and final claim signature |
| Media | Owner, content hash, sanitized file location, alt text, caption, visibility, permission to remix and moderation state |
| Observation | Purpose, asset, USD reference, source time, retrieval time, freshness decision, attribution and optional trigger slot |
| Handoff | Parent slot, child drop, kept units, passed units, destination and final signature |
| Operation | Idempotency key, intended action, request digest, pending signature, last chain check, result and failure reason |

Use unique constraints for a claimed slot and a consumed authorization. Reject reuse of the same idempotency key with a different request. Derive public status from confirmed events. The database helps recover the UI and must never authorize an additional payout by itself.

### Suggested web routes

These paths describe the new module. They do not claim the current repo exposes these endpoints.

| Request | Result |
|---|---|
| `POST /api/drops/preview` | Validate recipient, mint and budget. Return the exact units, per-guest preview, fees, source time, warnings and expiry of the preview. |
| `POST /api/drops` | Build the funding request from a reviewed draft. Never publish a funded link until confirmation. |
| `GET /g/{publicId}` | Read a privacy-filtered card without consuming a claim or revealing its authorization. |
| `POST /api/drops/{id}/verify` | Match a verified account and proven wallet to a guest slot. Request host approval for an unnamed invitation. |
| `POST /api/drops/{id}/claim` | Prepare the exact full claim or split after validation. Return a wallet review and a recoverable operation ID. |
| `GET /api/operations/{id}` | Return the latest confirmed status to an authorized participant. Recover after a refresh or lost connection. |
| `GET /api/drops/{id}/trail` | Return consent-filtered captions and reconciled amounts. Hide private participants. |
| `POST /api/drops/{id}/refund` | Check expiry and prepare a return to the immutable refund address. |
| `POST /api/swaps/preview` | Return a separately labeled, expiring quote for a supported real asset. No automatic trading. |

### Privacy and recovery

- Verify sign-in state and callbacks server-side. Use an explicit session, short-lived authorization, rate limits and access checks for every private operation. A viewer never needs a password, seed phrase or private key in a message.
- Enforce upload size and type limits. Decode and re-encode images, strip metadata, escape captions and keep user-supplied active content out of previews. Do not fetch arbitrary third-party image URLs in the first release.
- Keep signing keys and API credentials on the server. Isolate identity verification, price reporting and fee sponsorship. Set a spending limit for sponsored transaction costs and show when it is exhausted.
- Avoid tracking real names, raw social IDs, wallet addresses or private image URLs in product analytics. Offer blocking, reporting, private previews and removal of hosted media. Explain what cannot be removed from a public chain.
- If a sign-in provider is unavailable, keep the slot reserved under the original terms. Never silently reassign the recipient. Show the expiry and sender refund path.

## 10. Acceptance tests

A release passes when a person outside the team can reproduce the core story and each relevant money rule holds.

| Test | Expected result |
|---|---|
| A crawler visits a new link repeatedly | No transfer, consumed claim, reservation or artificial recipient count. |
| A friend forwards the link to the wrong person | The visitor sees the permitted preview. The original recipient retains the share. |
| A username changes owners | Only the previously bound stable account can claim. |
| A token copies the BONK name and logo | A different mint is rejected. The review still shows the correct network and address. |
| Price service fails midway | USD creation pauses. Supported exact-unit claims and refunds continue. |
| A host asks for 100 gifts from the example budget | Show the $0.187 per-person reference and 18-person ceiling at the $1 preference. Do not change the guest list. |
| Seven people split 100 base units | Reserve 14 each, fund 98 and leave 2 with the host. |
| Duplicate guests or an invalid proof appear in Rain | Duplicate IDs are removed before final review. A proof for another slot cannot consume this one. |
| Two devices claim the same share | One payment finalizes. Both views converge on the same receipt. |
| A split fails while creating the child | The kept amount and child both roll back. The parent share remains available. |
| A child expires after the 6M / 4M split | 6M remain with the creator and 4M return to that creator as the child funder. The original host receives no second refund. |
| The original 10M completes all three steps | Final recipients have 6M, 3M and 1M. The trail reports 10M funded and zero pending. |
| A wallet closes after approval | Restore the original operation and check the chain before offering a retry. |
| A claim and refund arrive at the cutoff | Exactly one eligible disposition is allowed for the remaining units. |
| A swap is declined or no route is available | The recipient keeps the original token. The app never marks a USDC payment complete. |
| A delayed observation arrives twice | It cannot count as two On Me checks. Missing data never opens a gift. |
| A devnet asset is supplied to the production swap path | Reject it before building an order. The demo cannot submit a real trade. |
| A guest removes their caption from the public trail | Their personal content disappears from the hosted view. Funds and private receipts remain correct. |

Also test a small mobile screen, a desktop browser, keyboard-only controls, reduced motion, slow connections, missing wallet, insufficient fee sponsorship and a fresh checkout with no private services. Exercise the 100-slot case before claiming support.

## 11. Build order and release decisions

| Workstream | First working deliverable | Evidence to capture |
|---|---|---|
| Solana program | Deposit, exact claim, atomic child creation and expiry refund with test tokens | Explorer links, unit balances, duplicate-claim and partial-failure tests |
| Identity and sharing | One verified social account, wallet proof, restricted gift page and working copy or QR path | Successful recipient claim and wrong-account denial |
| CoinGecko and conversion | Fresh token lookup, per-person sizing, disabled stale state and optional route preview | Real source timestamps, reproducible group example and a no-route case |
| Product and demo | Composer, split slider, remix, private trail and receipt recovery | Mobile recording and clean-install walkthrough |

**First milestone.** Fund a gift on devnet, send the link through any channel, verify a real account, keep part and create a second funded gift. The second person can claim. The first link cannot pay again. This is the core story.

**Second milestone.** Turn on the live CoinGecko budget preview, four-person Token Rain, refunds, receipt recovery and privacy controls. Show a case where live data changes the sender's choice.

**Full release.** Add more identity providers, 100-person scale, optional post-claim conversion, the independent bot and On Me. Each capability earns a “working” label only after an end-to-end test. Keep unsupported actions out of the public demo.

**Go or hold.** If the split is only an animation or a second wallet cannot claim the child, the defining feature is missing. If the price feed becomes decorative, the sponsor story is missing. Prioritize those two before adding another channel.

### What to measure

- **Recipient success.** Of verified eligible people who started a claim, how many reached a finalized payout without help?
- **Voluntary forwarding.** Of successful claims, how many created a funded child and how many children were actually claimed by another person?
- **Useful sizing.** Of hosts shown a minimum-value warning, how many adjusted the budget, roster or preference before funding?
- **Repeat use.** How many recipients initiated a separate gift within seven days? Exclude staff and test wallets.
- **Money integrity.** Report unique outside deposits separately from handoffs, final payouts, refunds and outstanding amounts. Never count previews or repeated links as money sent.

A useful first research session is to give a small creator group an unprompted choice between **Keep all** and **Pass some**. Ask what they think a forwarded link does before they open it. If they believe anyone can take the money, fix the wording. If nobody voluntarily passes a share, the remix needs stronger evidence before it becomes the main growth claim.

## 12. The judge walkthrough

**Opening line** · “What if the funniest thing in your group chat could carry a tip, and the person who received it could pass part of it along?”

| Time | Show | Point to prove |
|---|---|---|
| 0:00–0:15 | Open the sleeping-cat meme. Reveal the funded gift and its devnet label. | The product is understandable before a wallet connects. |
| 0:15–0:35 | Show the sender picking a real verified account and approving an exact test-token amount. | A social identity can receive a gift without posting an address. |
| 0:35–0:50 | Open the same URL from a different account, then the intended account. | Sharing the URL does not transfer claim rights. |
| 0:50–1:20 | Move the slider to 60/40, change the caption and fund the child in one action. | One gift becomes a payout and a new promise. |
| 1:20–1:45 | Show the next recipient, then unfold a completed trail with explorer evidence. | A 10M gift remains 10M after multiple handoffs. |
| 1:45–2:15 | Switch to Token Rain. Move from 100 guests to a smaller group. Show the live price, time and actual calculated limit. | CoinGecko changes a decision. Use the historical example only if visibly labeled. |
| 2:15–2:35 | Show the choice to keep tokens when a conversion is unavailable, or a separately labeled read-only mainnet preview. | The recipient can finish without trading. |
| 2:35–2:50 | Reopen the original link and show **Already claimed** and an expired test gift returned to its sender. | The product handles both success and failure. |
| 2:50–2:55 | Return to the three captions. | “One meme. Three people. One original gift.” |

Use a second supported account type only if it really works. Otherwise demonstrate two accounts on the same provider using links shared across different apps. A previously recorded transaction can be shown with its real signature and a replay label. Never imply that the devnet token can be sold for the USD estimate.

### Submission copy to adapt after verification

**Title** · Dots Pay · Meme Drops

**One-liner** · Send a memecoin with a meme. The recipient can keep some, change the caption and send the rest to a friend.

**Short description** · Dots Pay lets creators and friends send supported Solana tokens to a verified social account through an ordinary link. CoinGecko shows how far the budget stretches before a group gift is funded. Recipients can keep their share or pass some forward. A privacy-aware trail shows the captions and where the original amount went.

Only use that description after those capabilities work. Clearly identify the test network, supported accounts, unavailable features and any read-only market previews.

### Submission checklist

The [official Consumer Apps brief](https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data/) allows a clearly separate feature built from December 1. The [builder kit](https://faint-thicket-5vqq.here.now/) lists December 15, 2026 at 23:59 UTC, equivalent to **December 16 at 5:29 AM IST**.

- [ ] A working demo that opens without access to the private app. A judge can inspect a public test receipt without a wallet.
- [ ] A public repo containing only authorized material. Credit the earlier Dots Pay work and name the distinct new contribution.
- [ ] A README with setup steps, test instructions, an example environment file without real keys, and separate sections for CoinGecko and Solana.
- [ ] Two to four screenshots or GIFs. Prioritize the split review, the next person's claim, the share-size warning and the completed trail.
- [ ] An accessible demo video of at most three minutes. Use real test evidence and clear network labels.
- [ ] Price attribution, honest limitations and no fabricated traction, exchange results or duplicate volume.
- [ ] Submit once to Consumer Apps. Recheck the event page before submitting.

**Final design test.** After the demo, a new user should be able to explain who can open the gift, what happens if they share the original link, how much a friend will receive and where the unclaimed money goes.
