# Simple onboarding with money: cards, ID checks, token sales and app stores (4 December 2026)

Research, not legal advice. Written 2026-12-04 to answer the owner's question: how do we make onboarding simple and
smooth? The ideas on the table were a card top-up of up to about $1,000 with no ID check; Stripe or Stripe Connect so
people pay by card and get project tokens; Crossmint, Mercuryo or Paybis; a PWA to avoid Apple's cut; or an App Store
app if "we are just a marketplace" holds.

This builds on the October research (`docs/v3-review/ONRAMP-OPTIONS-2026-10.md` and `docs/onramp.md`, both on branch
`onramp-options`). Five research lanes re-read the providers' and regulators' own pages on 2026-12-04, and a second pass
checked each lane's main claims against the sources. Where that check corrected a claim, this doc uses the corrected
version. "Not confirmed" means no primary page said so.

## The short answer

1. **"$1,000 by card with no ID" doesn't exist as a general offer, and in the EU it isn't allowed.**
   - **The US is the only place with a real no-ID path.** Coinbase's Apple Pay checkout needs only a US phone number
     and an email, up to $500 a week. After the first purchase, the last four digits of the SSN and a date of birth
     lift the limit to up to $2,500 a week.
   - **Elsewhere, the no-ID bands are small.** Banxa: €500, first purchase only. Transak: a light tier in the UK,
     Canada, Australia and a few others, but none in the EU.
   - **Everywhere else, plan for one ID check, once.**
2. **Card in, project tokens out: build it as two steps that feel like one.**
   - The card provider sells USDC into the person's own wallet.
   - The app then buys the tokens from the sale contract in the same tap.
   - Stripe Connect selling tokens is out: Stripe prohibits ICOs and restricts crowdfunding and investment services.
     It would also make Creaton or the project the merchant, carrying chargebacks.
   - Crossmint is out: it refuses tokens with a financial use, and it closed token checkout to the EU, the UK and
     Brazil on 1 July 2026.
3. **The real gate for selling tokens is the law, not the payment plumbing.**
   - Selling Shares to the public is very likely a securities offering. That holds whoever takes the card.
   - Stages 1 and 2 (social, then contributor projects with no sale) need none of this.
   - Stage 3 (the raise) needs a legal route in each region first. In the US, that is likely Reg CF through a
     registered funding portal; a $1,000 purchase fits every buyer's cap.
4. **"We're just a marketplace" doesn't get past Apple.**
   - Apple judges what the app sells. Digital goods go through Apple's own payments.
   - Crypto may not unlock features.
   - Token sales that look like securities must come from banks, securities firms or other approved institutions
     (guideline 3.1.5).
   - So: launch as a PWA. Stages 1 and 2 can go into the stores later, since nothing is sold in them. The raise
     stays on the web.
5. **The launch app is now installable (added the same day).** `web/` has a manifest, icons and a service worker that
   keeps the page for offline use, ported from the phone app (`app/`). Push alerts wait until wallet linking is on (see To do).

## 1. Card top-ups with the least checking

What the person sees: "Add funds", then pay by Apple Pay or card. USDC arrives in their own wallet on Base. Creaton
never holds the money; the provider is the seller.

| Provider | Lightest check (as documented) | Where | Notes |
|---|---|---|---|
| **Coinbase Headless Onramp** | US phone (no VoIP) + email; **$500 per rolling week**, 15 purchases in total, 10 a day. After one purchase, SSN last 4 + date of birth lifts it to a weekly limit "up to $2,500" and no purchase cap | US only | Apple Pay or Google Pay; no prepaid cards; app needs Coinbase's approval; web needs a registered domain. Already built on `onramp-options`. [C1][C2] |
| **Banxa Express** | Name, address, date of birth + SSN (US) or tax number (EU); **no ID document, no selfie** | US: up to $760 a week, $1,000 a month, $12,000 a year (not Virginia). Europe: **€500, first purchase only** (not Croatia). Canada: CAD 940 in total, at most 5 purchases. Not the UK or Australia | Europe's standard tier above €500 needs ID and a liveness check. [B1] |
| **Transak Light KYC** | Name, phone, date of birth, address, no ID | Its live country list marks AU, CA, GB, HK, IL, MX, MY, PE, PH. The US is marked no; no EU country appears in the list | Transak got a MiCA licence (Austria) for on- and off-ramps, announced 25 Nov 2026. [T1][T2] |
| **Paybis** | "No KYC" to $500 a year (high risk) or $1,000 a year (low risk); a VPN makes you high risk | Not stated by region | The figures come from a **sandbox** reference page, so they aren't confirmed for live use. The UK adds a cooling-off period and questions. [P1] |
| **Crossmint** | Up to $1,000 in 12 months with name, date of birth, address and phone, plus an SSN (US) or ID number (EU) | Not stated for the UK | Declined Creaton at low volume. Many purchases also trigger full checks. [X1] |
| **Mercuryo** | The only no-document route is US-only (SSN flow). EU: ID + questionnaire + selfie | | Its "€699 without documents" (overview page) and "€900" (a blog post) aren't tied to any region. [M1] |
| **Stripe onramp** | Always checks. US: name, phone, email, address (L0), then date of birth + SSN (L1). **EU: photo ID + selfie for everyone**, with no lighter tier | US; EU in some versions | Stripe publishes no dollar limit per tier. A "reduced KYC flow" went into public preview in Nov 2026, with no public details. [S1][S2][S3] |

Not checked or not usable: Guardarian's "€700 without KYC" appears only in its blog. Revolut Ramp checks identity.
Peer (formerly ZKP2P) is peer-to-peer, not a card. thirdweb only resells Coinbase, Transak and Stripe and adds a fee.
Meld can share one ID check across Mercuryo and Topper.

**Peer (peer.xyz, formerly ZKP2P), checked 2026-12-04 on its own site, docs and terms.** The only route found with
**no identity check at all**.
- **How it works.** The buyer sends a stranger money in an app they already use: Venmo, Cash App, Zelle, PayPal,
  Revolut, Wise, Monzo, Chime and a few others. A cryptographic proof of that payment releases the seller's USDC from
  an escrow contract on Base, straight to the buyer's own wallet. P2P Labs Inc says it never holds funds. Its terms ask
  only that you're not under sanctions.
- **Where it falls short as Creaton's main onramp:**
  - **It isn't a card.** The person pays an unknown individual, which is a hard ask for someone new to crypto. Payment
    apps' own rules for personal accounts, and Venmo/PayPal reversals, sit with the people trading. Peer's own
    merchant product holds Venmo and PayPal payouts for 14 days.
  - **The embedded onramp needs the Peer Chrome extension on a desktop** to capture the payment proof. A phone has
    no documented embedded path: the buyer uses Peer's own app, or a seller on "Seller Autopilot", where the
    seller's side proves receipt.
  - **The rate and how much can be bought depend on who is selling** at that moment.
  - **No KYC is also the regulatory weak spot.** US guidance treats people who exchange crypto for others as money
    transmitters; the EU and UK expect a licensed provider for exchange services. Steering members there is a
    question for counsel.
  - **Apple's 3.1.5 limits exchange features to licensed providers,** so a Peer lane could live only on the web, not
    in a store app.
- **Verdict:** a good optional second lane ("Pay with Venmo, Revolut or Wise") for people comfortable with it, or
  where cards and ID checks fail. Not the default. Keep the licensed card onramp first, and add Peer behind a switch
  after counsel's view and a real-phone test. [PE1][PE2][PE3]

**Reusing a check people already did (added 2026-12-04).** The owner's point: an ID upload loses people, so it works
only when the person already verified somewhere (Coinbase, Stripe Link). The providers' own pages, re-read the same
day, mostly agree:
- **Coinbase account holders skip the new check.** Onramp works in every country Coinbase serves except Japan. People
  sign in and pay from their Coinbase balance, or by card in the US and 90+ other countries (EU, UK and Canada
  included). They verified when they opened the account. [C3]
- **Coinbase's progressive check is US-only.** A guest with no account gives a US mobile number and an email: $500 a
  rolling week, 15 purchases in total. After the first purchase, the last four SSN digits and a date of birth lift the
  weekly limit "up to $2,500" (Coinbase raises it over time) and remove the purchase cap.
  - Coinbase's FAQ also names the UK and Canada for guests, but under its old hosted guest checkout, which it said
    would end on 30 June 2026.
  - The headless guest flow that replaces it is documented for US numbers only.
  - So no Coinbase guest path outside the US is documented today; worth asking Coinbase directly. [C1][C2][C4]
- **Stripe Link reuses details, but EU buyers still upload ID once.** A returning Link user doesn't re-enter forms or
  re-upload documents. In the US the first tier asks for name, phone, email and address, with no document. In the EU,
  every buyer gives a photo ID and a selfie the first time, and Stripe's USDC on Base is US-only. Stripe's Sessions
  2026 roadmap lists "KYC sharing" across businesses and a "lightweight KYC flow", with dates it calls non-binding.
  [S1][S2][S9][S10]
- **Sending from an exchange account is the cheapest reuse, everywhere.** Show the member's address and a QR code with
  "Send USDC on Base". Anyone with Coinbase, Kraken, Binance, Revolut or the like can send it, already verified there,
  with no provider contract on Creaton's side. The risk is the wrong network, so the screen names Base plainly. From
  Coinbase, a send on Base costs little or nothing.
- **Light tiers with no photo of an ID, re-checked:**
  - **US:** Coinbase guest ($500 a week); MoonPay Express, basic details only (also Canada; New York excluded) [MP1]; Banxa
    Express ($760 a week, with SSN).
  - **EU:** Banxa Express (€500, first purchase, with a tax number). Crossmint asks for a typed ID number but no photo,
    up to $1,000 in 12 months, with USDC on Base, in 160+ countries. Production needs a signed order form, and it
    declined Creaton at low volume in October. Worth asking again once there is volume. [X1][X4][X5]
  - **UK:** Transak's light tier ($10–150 a purchase) adds the FCA's questions and a 24-hour wait before a first
    order. [T5]

**So the Add funds screen offers, in this order:**
1. "Send from an exchange" (address and QR; anywhere; no new check).
2. "Pay with Coinbase" (sign in; anywhere Coinbase serves except Japan; no new check).
3. Apple Pay or Google Pay (US guests, $500 a week).
4. A card through the country's lightest licensed provider.

An ID check appears only past a light tier's limit. Two facts make this less urgent than it looks:
- **Stages 1 and 2 need no money at all,** so joining never meets an ID check.
- **Stage 3 will check identity anyway:** a Reg CF portal must verify each investor. There the aim is one check that
  counts for both, not none.

**Why there is no EU "$1,000 without ID".**
- **A licensed crypto seller must know its customer when the relationship starts, whatever the amount.** Stripe's
  EU rules also ask for proof of wallet control from €1,000 (the EU Travel Rule).
- **The EU's new anti-money-laundering rules start 10 July 2027.** Per legal commentary, they still require
  identification below €1,000 for crypto. This wasn't read in the official text.
- **The UK sets a £800 threshold for one-off crypto transfers.** An ongoing customer relationship still triggers
  checks.
- **In the US, no rule lets a crypto seller skip identity below an amount.** The Coinbase and Banxa limits are each
  company's own risk choice. [L1][L2]

**What to promise:** "In the US, pay with Apple Pay, no ID, up to $500 a week. Elsewhere, a quick ID check once, then
top up in a tap." Keep the default first top-up at or under $500 / €500, so both Coinbase's and Banxa's light tiers
apply.

## 2. Card in, project tokens out

**Products that buy a token with a card by calling a contract:**
- **Crossmint:** its rules exclude tokens that "may be classified as a currency or security, have financial use
  cases". Token checkout (not NFTs) is closed to buyers in the EEA, the UK and Brazil from 1 July 2026. [X2][X3]
- **Wert:** can call any contract, and the payment can be an ERC-20. Base is not on its listed networks. [W1]
- **Transak NFT Checkout:** pays, then calls the partner's contract. NFT standards only, and the contract needs an
  audit and approval. "Transak One" is marketed as card to any contract, but its page gives no detail. [T3][T4]
- **Stripe onramp:** sells a fixed list of coins (USDC on Base is one), never an arbitrary token. Its EU terms bar
  buying for someone else and require a wallet you control yourself. [S4][S5]
- **Halliday, Sardine, Decent, MoonPay NFT checkout:** no documented token-plus-contract-call route that fits.

**The design that works today, as two steps in one tap:**

1. The card provider sells USDC into the member's own passkey wallet. The provider is the merchant and carries fraud
   and chargebacks.
2. The app sends one batched operation, "approve USDC, buy from the sale contract", signed with the same passkey.

No provider explicitly forbids or explicitly supports this. Two points to settle with each provider:
- Does a wallet that isn't deployed yet count as a valid destination? Stripe's check says yes; Coinbase hasn't said.
- How do they want ownership signed? Crossmint asks non-US buyers to sign from the receiving wallet above $1,000 and
  says smart-contract wallets use the same flow.

**Stripe Connect, the owner's idea: what it can and can't do.**
- **Can:** take card payments for things that aren't tokens. That covers memberships priced in money, paid work and
  tickets, on Creaton's account or on each project's connected account.
  - With "direct charges", the project carries the chargebacks.
  - With destination charges, Creaton does.
- **Can't:** sell project tokens. Stripe's restricted-business list (updated 2026-09-22):
  - prohibits ICOs;
  - puts crypto exchanges and wallets, and investment and crowdfunding platforms, behind "contact sales" (case by
    case);
  - allows equity crowdfunding only in Australia, Germany, France, Singapore, the UK and the US.
  - Stripe has no category for "tokens sold to fund a project". [S6]
- **Also no:** Connect stablecoin payouts are a private preview, for US platforms and individuals only, not
  companies. [S7]
- **Useful later:** Stripe stablecoin payments (people who already hold USDC pay with it; no chargebacks; US live, EU
  private preview). [S8]

## 3. What the law needs before anyone buys tokens (stage 3 only)

Shares carry votes and a claim on the project's outcome, so assume they are securities until counsel says otherwise.
Nothing here is decided. The questions for counsel are already in `DIRECTION-REVIEW.md` section 9.

- **US: the cheapest route that admits everyone is Reg CF.**
  - It runs through a registered funding portal or broker-dealer. The money sits with a qualified third party until
    the target is met, so Creaton never holds it.
  - It allows up to $5M in 12 months.
  - A non-accredited buyer may put in at least $2,500 a year across all Reg CF deals, so $1,000 fits. [R1][R2]
  - The SEC's proposed "Regulation Crypto Assets" (18 Aug 2026) would add a $5M-over-four-years startup exemption
    with no investor caps.
    - It is still a proposal: comments closed 20 Oct 2026, and no final rule is expected before Q1 2027.
    - It also counts tokens given for services toward the cap.
  - The CLARITY Act stalled (Senate vote failed 49-50 on 15 Sep 2026). [R3][R4]
  - A March 2026 SEC/CFTC interpretation says most crypto assets aren't securities in themselves. A token sold for
    money, with promises of the team's work, can still be part of an investment contract. [R5]
- **EU: a no-licence pilot exists, but it's small.**
  - If Shares are crypto-assets and not financial instruments, MiCA Article 4(2) lifts the white-paper duty under
    any one of three conditions:
    - fewer than 150 buyers per member state;
    - at most €1M raised in 12 months;
    - qualified investors only.
  - The offeror must be a legal person. Listing on an exchange or pool can lose the exemption.
  - If Shares are financial instruments, it's the prospectus or crowdfunding-licence route (ECSPR) through a licensed
    platform. [R6]
- **UK: block sales until counsel says otherwise.** Crypto promotions need a 24-hour cooling-off. The new crypto
  public-offer regime starts 25 Oct 2027.
- **Stage 2 isn't automatically exempt.** Tokens earned for work aren't sold, which lowers the risk. But the SEC
  proposal counts service distributions, and MiCA says a token isn't "free" if the offeror gets a benefit for it.
  Keep earned Shares non-transferable until counsel signs off, as the business plan already says.

## 4. App stores and the PWA

**Apple (guidelines read 2026-12-04).**
- **Apple's own payments.** Digital goods or features used in the app must use Apple's in-app purchase.
  Cryptocurrencies and wallets "may not be used to unlock content or functionality" (3.1.1). NFT services may use
  in-app purchase; fungible tokens aren't named.
- **Exceptions.** None of the 3.1.3 cases fits: reader apps, physical goods, one-to-one services.
- **Crypto (3.1.5).**
  - Storing crypto is allowed for developers enrolled as an organisation.
  - Exchange features only where licensed in that country.
  - ICOs and "crypto-securities or quasi-securities trading must come from established banks, securities firms ...
    or other approved financial institutions".
- **Links out.** In the US, apps may link out to a web purchase with no Apple fee for now. That follows the April
  2025 court order. Apple proposed about 15% in August 2026, but it isn't in effect, and the Supreme Court took the
  case. In the EU, under terms from 1 Oct 2026, a linked-out purchase costs 15%. A link out only helps for things the
  app may sell at all. [A1][A2][A3]
- **Precedent.** Republic is on the App Store as an investing app, with issuers making the offers. It's a regulated
  investment business, not a precedent for a small startup. [A4]
- **Thin wrappers.** A repackaged website risks guideline 4.2 ("minimum functionality").

**Google Play.** Apps that sell or let people earn tokenised assets must declare it. Crypto exchange and wallet apps
need a licence: MiCA (EU), FinCEN plus state money-transmitter licences or a bank charter (US), or FCA registration
(UK). [G1][G2]

**PWA on iOS, as far as could be confirmed.**
- **Installing.** iOS 26 opens any site added to the Home Screen as a web app by default. This is from WebKit's
  WWDC 2025 post; the shipped behaviour was seen only in press excerpts.
- **Push.** Works for Home Screen web apps since iOS 16.4, after a tap.
- **Apple Pay.** Works inside a cross-origin frame since Safari 17, with `allow="payment"`. Coinbase's checkout
  relies on this.
- **Storage.** A Home Screen app gets the same quota as Safari. [A5][A6][A7]
- **Untested.** Passkeys inside a Home Screen app and inside a cross-origin frame (the reports conflict), and how
  much stored data iOS 26 clears. Both need a real-device test before launch.

**Recommended path.**
1. **Now:** the web app as an installable PWA (manifest, offline worker, push ported from `app/`), with Add funds
   through licensed onramps. No store apps, no sales.
2. **When a native feature is worth it:** stage 1 and 2 apps in both stores (Capacitor for iOS, a Trusted Web
   Activity for Android).
   - They must add something real (push, secure keys), or 4.2 bites.
   - They show balances and earned Shares but don't sell anything.
   - If Apple objects to wallet or USDC features, keep those on the web.
3. **Stage 3 sales stay on the web**, through the legal route chosen per region, until a licensed partner can carry
   them in a store app.

## 5. The onboarding this adds up to

1. **Join:** passkey, name, done. No money, no ID. (This is how sign-up works today.)
2. **Take part:** post, join projects, earn Shares for work (stages 1 and 2). Still no money.
3. **Add funds, only when someone wants to pay:** one button, offering first what reuses a check the person already
   did.
   - Anyone with an exchange account: send USDC on Base to their address (QR), or pay with Coinbase.
   - US guests: Apple Pay, no ID, up to $500 a week.
   - Elsewhere: the lightest licensed provider for that country (Banxa Express up to €500 first, Transak Light where
     offered, otherwise one ID check).
   - First top-up $500 / €500 or less.
4. **Back a project (stage 3, after counsel and a portal or exemption):** "Pay $X" runs add-funds and the purchase as
   one flow, with legal terms and limits shown, and sales blocked where they aren't allowed.

## 6. To do

- **`web/` is installable** (manifest, icons, offline service worker; `web/tests/e2e/install.spec.ts`). Still to do:
  a test on a real iPhone over https: passkeys in standalone mode, Coinbase's Apple Pay frame, storage. A service
  worker needs https, so the plain-http phone test server can't show it.
- **Push alerts wait for wallets.** The server's alerts (`crates/buzz-relay/src/web_push/`) cover tasks planned, taken
  or ended on a project, sent only to accounts that proved a wallet holding its Shares. The launch app has wallet
  linking switched off, so nobody could receive one yet. Port `app/src/features/alerts/push/` to `web/` together with
  the payment-wallet card, not before. Alerts for replies and mentions would be new server work.
- **A receive screen:** the member's address, a QR code and "Send USDC on Base", next to Add funds. It needs no
  provider. It belongs on the payment-wallet card, which stays switched off until stage 3.
- **Merge `onramp-options` into the launch branch.** It's built for Coinbase and Mercuryo. Add Banxa and Transak as
  lanes, chosen by country.
- **Apply now:**
  - Coinbase Headless: ask for embedded orders, whether an undeployed smart wallet is fine, and whether guest
    checkout runs outside the US.
  - Stripe onramp: ask about the reduced-KYC preview's limits and regions, and EU support for USDC on Base.
  - Banxa: ask about Express on Base, and whether a smart wallet is fine.
  - Transak: ask about Light KYC countries, and Transak One for ERC-20 on Base.
- **Counsel, before any sale:**
  - Are Shares securities, and are earned Shares exempt?
  - Which US route (a Reg CF portal partner, or wait for Regulation Crypto Assets)?
  - Does an EU Article 4(2) pilot work?
  - Is Creaton a broker, portal or money transmitter in each design?
  - Get a written answer from Apple App Review before submitting anything that touches tokens.

## Sources (read 2026-12-04 unless noted)

| Tag | Source |
|---|---|
| C1 | [Coinbase Headless Onramp overview](https://docs.cdp.coinbase.com/onramp/headless-onramp/overview) |
| C2 | [Coinbase Headless limits upgrade](https://docs.cdp.coinbase.com/onramp/headless-onramp/limits-upgrade) |
| C3 | [Coinbase Onramp payment methods](https://docs.cdp.coinbase.com/onramp/additional-resources/payment-methods) (all Coinbase countries except Japan) |
| C4 | [Coinbase Onramp FAQ](https://docs.cdp.coinbase.com/onramp/additional-resources/faq) (hosted guest checkout ending 30 June 2026) |
| X4 | [Crossmint onramp overview and FAQ](https://docs.crossmint.com/onramp/overview) (USDC on Base, 160+ countries, $2,000 a day) |
| X5 | [Crossmint data requirements](https://docs.crossmint.com/identity/data-requirements) (Occasional User tier by region) |
| S9 | [Stripe stablecoin availability](https://docs.stripe.com/stablecoins/availability) (USDC on Base: US only) |
| S10 | [Stripe Sessions 2026 announcements](https://stripe.com/blog/everything-we-announced-at-sessions-2026) |
| T5 | [Transak KYC levels](https://docs.transak.com/guides/transak-different-kyc-levels); [requirements by region](https://docs.transak.com/guides/requirements-by-user-region) |
| MP1 | [MoonPay verification tiers](https://dev.moonpay.com/platform/guides/verification-tiers) |
| B1 | [Banxa global KYC framework](https://docs.banxa.com/products/native-api/docs/compliance/global-kyc-framework) |
| T1 | [Transak countries API](https://api.transak.com/api/v2/countries) (live; 25 countries returned) |
| T2 | [Transak MiCA licence](https://transak.com/blog/transak-mica-license-europe) (25 Nov 2026) |
| T3 | [Transak NFT Checkout](https://docs.transak.com/products/nft-checkout.md) |
| T4 | [Transak One](https://docs.transak.com/docs/transak-one) |
| P1 | [Paybis KYC (sandbox reference)](https://docs.payb.is/reference/kyc-sandbox) (updated 2026-03-11) |
| X1 | [Crossmint onramp KYC](https://docs.crossmint.com/onramp/introduction/user-onboarding) |
| X2 | [Crossmint: which tokens checkout supports](https://help.crossmint.com/articles/8719615099-which-tokens-are-supported-with-crossmint-checkout) |
| X3 | [Crossmint payments overview](https://docs.crossmint.com/payments/introduction.md) (EEA/UK/Brazil from 2026-07-01) |
| M1 | [Mercuryo KYC](https://widget.docs.mercuryo.io/guide/features/kyc) |
| PE1 | [Peer home and FAQ](https://peer.xyz/) |
| PE2 | [Peer onramp integration](https://docs.peer.xyz/developer/integrate-zkp2p/integrate-redirect-onramp) (desktop extension) |
| PE3 | [Peer terms](https://peer.xyz/tos) (last modified 26 Mar 2026); [Peer Pay](https://pay.peer.xyz/) |
| W1 | [Wert smart-contract FAQ](https://docs.wert.io/docs/smart-contract-faq) (updated 2026-08-18) |
| S1 | [Stripe onramp KYC tiers](https://docs.stripe.com/crypto/onramp/kyc-integration-guide) |
| S2 | [Stripe onramp EU KYC](https://docs.stripe.com/crypto/onramp/eu-kyc-integration-guide?platform=web) |
| S3 | [Stripe changelog](https://stripe.com/changelog) (Nov 2026: reduced KYC flow, public preview) |
| S4 | [Stripe Embedded Components overview](https://docs.stripe.com/crypto/onramp/embedded-components-overview) |
| S5 | [Stripe onramp EU user terms](https://link.com/ie/terms/crypto-onramp) (last updated 1 Apr 2024) |
| S6 | [Stripe restricted businesses](https://stripe.com/en-gb/legal/restricted-businesses) (updated 2026-09-22) |
| S7 | [Stripe Connect stablecoin payouts](https://docs.stripe.com/connect/crypto-payouts) |
| S8 | [Stripe stablecoin payments](https://docs.stripe.com/payments/stablecoin-payments) |
| L1 | [UK MLR 2017 reg. 27](https://www.legislation.gov.uk/uksi/2017/692/regulation/27) (amended 30 Jun 2026) |
| L2 | EU Transfer of Funds Reg. 2023/1113 and AMLR 2024/1624: official text did not load; legal commentary only |
| R1 | [17 CFR 227.100 (Reg CF limits)](https://www.law.cornell.edu/cfr/text/17/227.100) |
| R2 | [17 CFR 227.303 (portal and escrow)](https://www.law.cornell.edu/cfr/text/17/227.303) |
| R3 | [SEC: Regulation Crypto Assets proposed](https://www.sec.gov/newsroom/press-releases/2026-76-sec-proposes-new-regulation-crypto-assets); [Davis Polk summary](https://www.davispolk.com/insights/client-update/sec-proposes-regulation-crypto-assets-meaningful-offering-framework-though) |
| R4 | [DLA Piper: Senate fails to advance CLARITY](https://www.dlapiper.com/en/insights/publications/2026/09/senate-fails-to-advance-the-clarity-act) |
| R5 | [SEC: crypto-asset interpretation, 17 Mar 2026](https://www.sec.gov/newsroom/press-releases/2026-30-sec-clarifies-application-federal-securities-laws-crypto-assets) |
| R6 | [MiCA Article 4](https://www.springlex.eu/en/packages/mica/mica-regulation/article-4/) (third-party copy; EUR-Lex did not load) |
| A1 | [Apple App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) (3.1.1, 3.1.3, 3.1.5, 4.2) |
| A2 | [MacRumors: Apple's proposed link-out fees](https://www.macrumors.com/2026/08/13/app-store-fees-apple-link-outs/) (13 Aug 2026) |
| A3 | [Apple: DMA and apps in the EU](https://developer.apple.com/support/dma-and-apps-in-the-EU) |
| A4 | [Republic on the App Store](https://apps.apple.com/us/app/republic-private-investing/id1475230022) |
| A5 | [WebKit: WWDC25 web technology](https://webkit.org/blog/16993/news-from-wwdc25-web-technology/) |
| A6 | [WebKit: web push for web apps](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) |
| A7 | [WebKit: storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/) |
| G1 | [Google Play: blockchain-based content](https://support.google.com/googleplay/android-developer/answer/13607354) |
| G2 | [Google Play: crypto exchanges and wallets](https://support.google.com/googleplay/android-developer/answer/16329703) (Oct 2026) |
