# Private video and pay-as-you-watch: a design note for the owner

Status: **design, with steps 1 and 2 of the build order built in shared code (end of section 8).** No contract, screen or product app code has been changed for it. The
files touched are this note, `scripts/storage-pay-model.mjs` (the numbers, and a check run of the key-splitting scheme),
one pointer line in [CREATE-STAKING.md](CREATE-STAKING.md) section 8.2, the shared code under
`packages/creaton-core/src/storage` (new sealing, key desk, key box and player files, and small edits to
`video-build.ts`, `video-list.ts` and `video-session.ts`) and the two browser proofs `scripts/storage-video-proof.mjs`
and `scripts/storage-sealed-video-proof.mjs` (with `scripts/storage-proof-shared.mjs`). Written to be read by a product owner:
section 1 is the whole story, section 7 is what you must decide, and the rest is the reasoning behind them.

It replaces an earlier draft that recommended one key keeper. **You decided the other way: keys are released by staked
operators, each holding a piece of the key, and these may be the storage operators themselves.** This note is written
around that decision. Parts marked "technical details" use engineers' words on purpose; the rest does not.

Read with [CREATE-STAKING.md](CREATE-STAKING.md) section 8.2 (stored video), [STORAGE-DELIVERY.md](STORAGE-DELIVERY.md)
and [PQ-AGENT-WALLET.md](PQ-AGENT-WALLET.md).

How to read the numbers. Every figure in a table comes from running one script:

```
node --experimental-strip-types --no-warnings scripts/storage-pay-model.mjs
```

The script marks each figure as *model* (plain arithmetic from stated assumptions), *measured* (timed in Node on one
core, so only a rough guide; browsers and Rust will differ) or *simulated* (a random run with a fixed seed). Before it
prints the operator-network tables it **runs the key-splitting scheme end to end** (a creator splits a key, operators
check their pieces, readers combine them, a wrong piece is caught, a forged complaint is refused, an honest answer from
one deal cannot be used against the same operator in another deal, chain or contract, and a holding proof made in advance
is refused) and stops if any check fails. It does not run a contract, so the gas figures are precompile prices times counted operations, not measurements.
Prices, transaction costs, operator counts and the number of viewers are **assumptions**, not facts: no chain,
stablecoin or price has been chosen. Measured figures change a little from run to run; this note rounds them and is
taken from one run.

---

## 1. The short version

### What you asked for

1. **Private content.** A payer holds the key. If they stop paying (a creator, or Creaton's own premium), they cannot
   open **future** content. What they already saw stays seen.
2. **Pay as you watch.** Money flows per second (or per megabyte) while someone streams. You asked to be told before
   anything for this is built. So that part of this note ends in a recommendation and decisions, not code.

### What you decided

**Key release by staked operators holding pieces of the key** (a threshold release), and these may be the storage
operators. This note works that out: how the key is split, who checks what, what the chain can punish, what it cannot,
and what to build first.

### The one idea behind both

**The files stay public. Only the keys are private.** A private video is stored as scrambled bytes. Anyone may fetch the
bytes, and the storage network cannot read them. A payment buys a **key**, and a key opens a stretch of the video.
Because the scrambled file is still just a file with a hash, the storage network, its deals, its proofs and the player's
"check before showing" all keep working as they are. Stopping payment means no new key arrives. That is the whole trick.

### How one month works, in six lines

1. The creator makes a **new random key for the month** and splits it into 9 pieces. Any 5 pieces rebuild it; 4 give
   nothing. The creator posts a public fingerprint of the split, so anyone can check a piece without learning the key.
2. The chain **draws 9 operators at random** for this creator and this month. The creator seals one piece to each, so
   that only that operator can open it. Then the creator may go offline.
3. Each of the 9 checks its piece against the fingerprint and says "I hold it". The month cannot be sold until enough of
   them have said so, so a creator who deals bad pieces is caught **before anyone pays**.
4. A person pays for the month (one tap). Their app asks 7 of the 9 operators. Each operator **reads the chain**, sees
   the payment, and sends its piece locked to that person's reading key. The app checks each piece, combines 5 and has
   the month's key.
5. Next month the person stops paying. Next month's key is a different random key, split among a different random
   group, and those operators send them nothing. Last month's key stays with them.
6. An operator that sends a **wrong piece**, **refuses** someone who paid, or **loses** its piece can be proved wrong on
   the chain, and loses stake. What cannot be proved is **operators trading pieces in secret**. So groups are small,
   random, new every month, and hold a piece only until three months after its month.

### What we recommend

| | Private content and subscriptions | Pay as you watch |
|---|---|---|
| What we build | Seal each video. Each month the creator splits that month's key among a random group of 9 operators (5 needed). A small contract pulls the monthly payment and shows "paid until". An operator releases its piece only when the chain shows the person paid. | Seal each video in short steps (32 seconds). The viewer locks a small cap once, then sends a signed running total every step. A key desk answers each total with the next step's key. One chain payment at the end; the rest of the cap goes back. |
| Who holds the keys | The creator makes them. Operators hold the pieces. No operator alone, and not Creaton, can open a month. **On the test network, until the operator network exists, one program run by Creaton (or by the creator) hands keys out, and the page says so.** | **One key desk** (the creator's or Creaton's). Independent operators cannot count a viewer's steps by themselves: a viewer could get about 1.8 times the steps they paid for (section 4.9). Not decided. |
| Smallest first slice | The sealed video format, a "key desk" socket in the player and a stand-in desk. No money, no contract, no operators. About 3 to 3.5 weeks. The format already has the 32-second steps and their keys, so a video sealed now can be metered later (decision 7.1). | Not started until you say yes. If yes: the signed-total format and a key desk checked against a stand-in for the contract, in shared code with tests. No contract, no screen. About 2 weeks. |
| Then | A test-network desk, the subscription contract and the screens (about 10 weeks in all). In parallel and after the format: the split-key code, the operators' key job, the key network's contract and a watcher (about 15 to 16 more weeks of one engineer's work, then an outside review). | The channel contract, then the screens. |
| Order | Format and test desk first; **the operator network before any real money.** | **Second**, after subscriptions work on a local chain. It reuses the sealed format and a desk. |
| What we do **not** do now | Hidden subscribers, zero-knowledge, operators re-splitting keys among themselves, one stake shared with storage, sealing that survives a quantum computer, watermarks. | Per-megabyte pricing, paying operators for bandwidth, a third-party payment service, metered keys through operators. |

### Things you should know before you read on

- **We cannot stop a paying viewer from recording the screen or passing on a key.** Nobody can. What we can do is make
  sure that stopping payment stops *new* access, and keep the damage of one leaked key small. The screens must not
  promise copy protection (section 6).
- **Five of the nine operators of one group, acting together, can open that month, and the chain cannot see it.** The
  chain can punish a wrong piece, a refusal and a lost piece. It cannot punish secret trading of pieces. That is why the
  groups are small, random and short-lived, and why the pool must be wide. **Stake does not stop this**: an operator's
  own pay carries the stake it can afford, so it deters nothing against a group that cheats together (section 3.5). The honest promise on
  the page is: "private from the public, from any one operator, from Creaton, and from people who stopped paying; not
  from a group that agrees to cheat together".
- **The creator is trusted with their own content**, because they make the keys. What the creator cannot do is cheat
  their own subscribers on the chain: a month with bad pieces cannot be sold (section 3.2).
- **Until the operator network exists, Creaton's test desk can read every test key.** That is acceptable for play money
  and it is said on the page. It is not acceptable for real money.
- **Sealed video hides the pictures and the sound, not their sizes.** Everyone can still see how big each frame and each
  sound packet is, and where a new picture starts (section 6).
- **Free to watch stays the default.** Private and metered are choices a creator makes per post, with a free preview.
  Nothing here charges anyone to watch public video.

### What is not built (honest list, full version in section 5)

What is built is listed at the end of section 8 (sealing, the key desk socket with the hand desk, the key box's file and
reading side, the "earlier months" file and the locked backup, list version 2, and the player's unseal step). Not
built: the desk program, the plan record, deriving period keys from the account, a signature on the key box, the split-key code, the operators' key job, the key network's contract, the
subscription contract, the channel contract, any screen, and any change to the Rust server. The wallet in use today has
no session-key module and needs none for this design. The agent wallet cannot subscribe or open a channel. **Not
checked:** whether the chain Creaton picks has the point-addition and point-multiplication functions this design needs
(section 5.2). How a passkey account gives a creator the secret that their keys come from now has a design (section 5.4);
what is still open is a creator who signs in on a second device.

### Answer these now (five), then the rest can wait

1. **Start the sealed-video slice, with the 32-second step keys (7.1).** Recommended: **yes.** No money, no contract.
   Say no only if you may never want pay as you watch.
2. **Who runs the test desk (7.4).** Recommended: **a desk run by Creaton on the test network**, labelled "Creaton can read
   test keys", replaced by the operator network before any real money.
3. **Sealed video as a narrow exception to VISION.md's one-model statement on encryption (7.8).** Recommended: **yes**, narrow,
   with report-with-key moderation and no key for Creaton. VISION.md is yours to edit; this note does not.
4. **Group shape and stake (7.11, 7.12).** Recommended: **5 of 9, separate key stake**, same operators and program.
5. **The chain's point functions and the reading key (7.17).** Recommended: **check the chain before any contract is
   written**, and derive the reading key from the account on day one.

**Can default; tell us if you disagree:** 7.2 look-back (12 months), 7.3 a full month on joining when back catalogue is on,
7.5 no fee on the test network, 7.6 public subscriptions on the test network, 7.7 Creaton's premium decided later,
7.9 allowance pull, 7.10 prepared videos only, 7.13 operator pay, 7.14 how long a key is held and how far ahead it is
dealt, 7.15 a keeper that holds one three-month window at a time, 7.16 the launch rule, 7.18 paid proofs of holding,
7.24 play money only.

**Not started until you answer (pay as you watch, 7.19 to 7.23):** recommended answers are yes, second after subscriptions;
our own channel; one key desk, not the operator network; by the second in 32-second steps; only when a creator turns it on.

---

## 2. How private content works

### 2.1 In plain words

- A creator marks a post "for subscribers". Everyone sees the poster, the title, the price and a free preview (the
  first few seconds, if the creator allows it). Only paid-up people see the rest.
- To subscribe, a person taps once: they allow a monthly amount and pay the first month. Each month the same amount is
  pulled automatically, never more, until they cancel. The page shows "Paid until 31 January", read from the chain.
- Cancel any time. They keep watching until the end of the period they paid for. After that, **new** posts stay locked.
  Posts they were able to watch stay watchable on every device they sign in on, because the page keeps a locked backup
  of the keys they hold, for as long as the creator's files are stored.
- The creator chooses what a **new** subscriber can watch from before they joined: everything, the last 12 months, or
  only what is posted from now on. A plan that shows back catalogue charges a **full month** on joining, so joining on
  the last day of a month does not buy a year of posts for a few cents (decision 7.3).
- The page keeps a creator's keys one step ahead. Before a post can go out for a month, that month's keys must be ready
  (enough operators have confirmed their pieces). The creator's app deals three months ahead and warns when fewer than
  two are left.
- A line that must be shown to creators and subscribers: *"A subscriber can record the screen or share a month's key.
  We can't stop that. We can make sure that stopping payment stops new access."* And a second line: *"Private from
  casual viewers. Not from someone who studies the size of every frame."* And a third: *"A month's key is held by nine
  independent servers. Private from any one of them, but not from five that agree to cheat together."*
- Creaton's own premium works the same way, with Creaton as the creator.

### 2.2 A month, from sign-up to cancel (a made-up plan)

Mia posts videos for subscribers at $5 a month. Billing months start on the 1st. On 20 December her app made and split
the keys for January, February and March, each among its own random group of nine operators.

1. **Jan 3, sign-up.** Sam taps Subscribe. The page says: "$5 a month. Up to $60 over the next year, never more than
   $5 a month. You will pay $5.00 now: this plan shows new members the last 12 months, so the first month is a full
   month." He confirms with his passkey, once. His browser
   makes a reading key from his account (nothing new to remember) and sends its public half with the payment. The chain
   records "Sam paid until 31 January". The contract only took the money because January's keys were **ready**: seven
   of the nine operators had confirmed that they hold a valid piece.
2. **Jan 3, once the payment is final.** Operators count a payment only when the chain says it can no longer be undone.
   That takes seconds on some chains and minutes on others, and no chain is chosen, so the page shows "Getting your
   key" until then. Sam's page asks seven of January's nine operators (it needs five). Each one reads the
   chain, sees that Sam paid for January, and sends a piece locked to Sam's reading key. The page checks each piece
   against Mia's public fingerprint, combines five and has January's key. It also fetches January's small public
   "earlier months" file and opens it with that key. Mia's plan lets new people see the last 12 months, so Sam gets the
   keys to her older posts too. The page then saves a locked backup of the keys under Sam's own reading key.
3. **Jan 10, Mia posts.** Her app works out January's key herself, scrambles the video with a fresh random key, locks
   that key with January's key, and signs the list with the lock inside. Anyone can fetch the scrambled bytes. They look
   like noise.
4. **Jan 10, Sam watches.** His player reads the list, sees it is for subscribers, takes January's key from its cache,
   checks each piece of video against its hash as always, unscrambles it and plays. A visitor who is not subscribed sees
   the poster and the free preview, then "Subscribe to watch".
5. **Jan 20, Sam cancels.** He taps Cancel. No more pulls happen. The page says "You can watch until 31 January".
6. **Feb 1.** Nothing happens, which is the point. February's key was made and split on 20 December among a different
   random group. If Sam's page asks them, each operator reads the chain, finds that Sam has not paid for February, and
   sends nothing. February's key is a fresh random value, not worked out from January's, so nothing Sam holds can open
   it.
7. **Feb 3, Mia posts.** Sam's player cannot open it ("Subscribe to watch"). January's posts still play for him. On a
   new phone his page fetches the backup, opens it with his reading key and gets January's key back without asking any
   operator.
8. **What Sam could have done.** Screen-record January. Or send January's 32-byte key to a friend, who could then open
   January's posts. That cannot be prevented, and it is why a plan can set "only from now" for new subscribers. **What
   January's operators could have done:** five of the nine could have agreed to open January and share the key. Nobody
   could have proved it.
9. **Mar 10, Sam comes back.** He pays for March and gets March's key from March's group. Because Mia's plan shares the
   last 12 months with new and returning subscribers, March's "earlier months" file also gives him February's key, so he
   can open February's posts, which he never paid for. Creators who do not want gaps to be bridged choose "only from
   now".
10. **A bad month.** On 25 January Mia's app tells her that two of February's nine operators have left, so only seven
    are left (it wants at least seven). She taps "Top up". The app makes a new random split of the **same** February
    key among a new group. If she had ignored it and four more had left, new February subscribers would have been
    stuck, and no renewal for February would have been pulled until a new group was ready (section 3.7).

### 2.3 Technical details (engineers' words on purpose; collapsed in the app)

- **What is scrambled.** The bytes inside each segment's `mdat` box, with a cipher that keeps the length the same
  (AES-256 in counter mode). The 16-byte counter block is fixed by rule, not stored: 4 bytes for the track slot, 4
  bytes for the segment number, then an 8-byte block counter that starts at 0 on the first byte of the `mdat` payload.
  Nothing else goes in it. A 32 MiB segment is 2^21 blocks, far below what 8 bytes can count, so no two blocks under
  one key ever share a counter value. The `moof` and
  `moov` boxes stay in the clear. **Why not scramble the whole segment:** the server's pack check
  (`crates/buzz-media/src/video_pack.rs`) requires the file to be `ftyp`, `moov`, then `moof` + `mdat` pairs, and says
  it never reads frame data in `mdat`. A fully sealed segment (nonce in front, tag behind) would not start with a
  `moof` and would be refused at upload. Scrambling only the payload passes the check unchanged. The cost is that
  the `moof` stays readable, and it lists, for every picture frame and every sound packet, its length, its size and
  whether it starts a new picture (`video-mux.ts` writes all three into the `trun` box). So those are public (section
  6). There is also no per-segment tag: the index's hash already
  catches any change to the stored bytes, and it is checked **before** anything is unscrambled.
- **Hashes are over the scrambled bytes.** The index's segment hashes, each pack's sha256, the chunk tree and every deal
  are taken over what is stored. So operators, deals, proofs, web caches and the player's `partMatches` need no
  change. `buildList` seals at the point where a segment becomes a `PackIndexer.add`; the player opens it in
  `VideoSession.step` right after `readPart` returns checked bytes, through a new `unseal` hook that is empty for
  public videos.
- **Three layers of keys.**
  1. A **period key** (32 random-looking bytes), one per plan per period. The **creator works it out**, with one
     derivation and no chain of earlier values: a **window secret** is HKDF of the creator's **plan secret**, the plan and a window
     number (a window is three months, an assumption), and a period key is HKDF of that window secret and the period
     number. The plan secret itself comes from the account's identity root with its own label (section 5.4). So there is
     nothing to back up and the creator can always make any key again. The keys of different months are independent of
     each other: knowing one tells you nothing about another, and nobody without the plan secret (or, for one window,
     its window secret) can work out any of them. **That is a property of the maths; it is not the whole "no future
     access" guarantee.** Whether a person who stopped paying is *given* a future key is decided by the operators of that
     month's group, who must read the chain and agree (section 3), and on the test desk by one program's policy. Section 3
     says how a paid-up person gets the key.
  2. A **video key** (32 random bytes) made in the uploader's browser and never sent to anyone. For a metered video a
     copy locked to the key desk's public key goes into the list, so the desk can read it (section 4.4).
  3. **Step keys** for pay as you watch, worked out from the video key (section 4.4). Every sealed video has them (see
     decision 7.1).
  The video key is wrapped under the period key current **when the list is built**, not when encoding began: a long
  encode that started in one period and ends in the next would otherwise be readable by people who cancelled at the
  boundary. The creator's app works that period key out itself, but it **does not publish a post for a period until
  that period's keys are ready** (section 3.2), or nobody but the creator could open it.
- **The "earlier months" file (the vault).** One small public file per plan per period: the period keys of up to L
  earlier periods, sealed under this period's key (12-byte nonce, 16-byte tag, then 36 bytes per earlier period: 0.4 KiB
  for 12, 1.9 KiB for 52, 9.2 KiB for 260). L is the creator's lookback setting (decision 7.2). Its hash goes into the
  month's split file, so the chain's record of the month names it. It is stored like any public file.
- **A locked backup for each subscriber.** When a page gets a key it saves `{plan, period, key}` sealed under the
  person's own reading key, on the community server or wherever the person chooses. A new device opens it after
  sign-in. This is what keeps "what you already saw stays watchable" true after the operators' pieces have been deleted
  (section 3.7).
- **Rules for keys and counters.** These are what keep a counter-mode cipher safe, and each one is a test to write.
  (a) **A new random video key for every encode.** The key is never carried over to a re-encode, a changed source or a
  different trim. A resumed upload may keep sealed bytes it already made, whole and with the key they were made under,
  and nothing else. Two different plaintexts under one key at the same track slot and segment number would let anyone
  XOR the two stored files and read the XOR of the videos. (b) **The list build only wraps the key again.** It never
  seals anything new under a key that has already sealed bytes. (c) **Step keys are bound to the video.** Each is
  worked out with a key-derivation function from the video key, with the video's random 16-byte id and the step number
  as the "info" input, so a step key from one video never opens another. (d) **A fresh one-off key for every locked
  thing**: every sealed piece in a split file and every release (and, for the symmetric locks of a vault or a backup, a
  fresh random 12-byte nonce). Reusing one would reuse the locking keys under it.
- **The list changes.** A sealed list is `version: 2`, so old players refuse it ("this video cannot be read here")
  instead of feeding noise to the decoder: today `parseVideoList` requires `version === 1` and ignores fields it does
  not know. It carries one new block of about 170 bytes: the plan, the period number, the wrapped video key (which
  carries its own tag, so a wrong period key fails to open it), the video's id, how many opening segments are in the
  clear (the preview), and the track slot of each track. **The list does not say where the key comes from.** A
  separate signed **plan record** says, for each period, which key desk answers (the test desk, or a key group on the
  chain), so a plan can move to the operator network for future months without touching a post. A video that can be
  metered adds a second block (section 4.4) with one 8-byte check value per step: 152 bytes for ten minutes, against a
  list limit of 64 KiB (table in section 4.4). The list is named by the signed post, so a server cannot alter any of it.
  The post gains one optional tag naming the plan, so the feed can show a lock and a price without fetching the list.
- **What cannot be sealed in v1.** A plain original MP4 (no segments), pictures and private text. Pictures and text
  could use the same envelope later; not designed here.

---

## 3. Who releases the keys

### 3.1 The chosen way, in plain words

Four parties, each with one job:

| Party | Job | Trusted with |
|---|---|---|
| **Creator** | Makes each month's key, splits it, seals one piece per operator, posts the fingerprint. The creator is the "dealer": they already know the key, so no joint key-making among operators is needed. | Their own content. |
| **Operators** (a random group of 9 for each creator and month) | Hold one piece each. Hand it, locked to the reader's key, to anyone the chain shows paid. Say "I hold it" once a month. | One piece. Five of nine together can open that month. |
| **Reader** | Asks 7, checks each piece, combines 5, caches the key, saves a locked backup. | Their own reading key. |
| **Chain** | Says who paid for which month (the subscription contract), draws groups, records the fingerprint, takes complaints and slashes (the key network contract). | Nothing secret. |

Why this shape:

1. **No single party can read.** Not Creaton, not one operator. Creaton cannot be asked to open creators' content,
   because it cannot.
2. **The creator may disappear.** Once the month is split and ready, releases need nothing from the creator.
3. **A wrong piece or a refusal can be proved**, and the chain can punish it (section 3.4).
4. **The chain fact is the only gate.** An operator needs no login system and no list of customers: "has this reading
   key paid for this month?" is a read of the chain.

### 3.2 The creator is the dealer

**What the creator does each month** (the app does it; the creator taps once, or the app does it three months ahead):

1. Works out the month's secret from their own plan secret (section 2.3). The month's key is a one-way function of it.
2. Splits the secret into 9 pieces so that any 5 rebuild it and 4 give nothing, not even a hint.
3. Publishes **commitments**: a few public values from which anyone can work out the *public fingerprint* of each piece
   and check a piece against it, without learning the piece.
4. Asks the chain to draw the group (section 5.2), then seals each piece so that only its operator can open it.
5. Saves the **split file** (the commitments, the 9 sealed pieces, the "earlier months" file's hash) and posts its hash
   on the chain. The file is put on the community server and also pushed straight to each operator, the way storage
   files already are (STORAGE-DELIVERY.md; each key operator publishes its own signed note saying where it listens for
   key requests, a separate document from its storage announcement: section 3.6).
6. Each operator opens its piece, checks it against the commitments, and posts a **proof that it holds it** (without
   showing it) once the chain opens a proof window (section 3.4). The month is **ready** when 7 of 9 have (5 needed, plus
   2 spare).

<details><summary>Technical details: how the pieces are made and checked</summary>

The split is Shamir's: a random polynomial of degree 4 whose constant term is the secret; piece *j* is its value at *j*.
Any 5 values fix the polynomial; 4 fit every possible secret equally well. The commitments are one curve point per
coefficient (5 points), so the public fingerprint of piece *j* is the sum of each point times *j* to the power of its
index. A sealed piece is the piece plus a hashed Diffie-Hellman pad (a one-off point and a number per operator, 64
bytes each), and **the pad is bound to the chain, the key network's address, the deal, the commitments' hash, the seat and
the operator's address**, so a sealed piece opens only in its own place. (It names the commitments' hash and not the
whole split file's, because the split file contains the sealed pieces.)

</details>

Sizes (model; table from the script): the split file is 0.91 KiB for 5 of 9, 0.60 KiB for 3 of 5 and 1.23 KiB for 7 of
13. It is hashed on the chain, so the chain stores 32 bytes; in a complaint the whole file is sent as call data (1.35 KiB
for 5 of 9).

| Group (needed of total) | Split file, compressed | The same as call data in a complaint | A piece held | Reader asks | Reader's work to open and check the needed pieces (measured, pure-JS) |
|---|---|---|---|---|---|
| 3 of 5 (test network) | 0.60 KiB | 0.85 KiB | 32 bytes | 5 operators | 35 ms |
| **5 of 9 (recommended)** | **0.91 KiB** | **1.35 KiB** | **32 bytes** | **7 operators** | **58 ms** |
| 7 of 13 | 1.23 KiB | 1.85 KiB | 32 bytes | 9 operators | 81 ms |
| 9 of 17 | 1.54 KiB | 2.35 KiB | 32 bytes | 11 operators | 104 ms |

**Which way of checking a piece.** There are two. One is small and cheap to check, and a contract can check it with the
functions the chain already has. Its one weakness is that the public values carry a fingerprint of the month's key;
getting the key back from it means solving a maths problem believed out of reach for an ordinary computer. The other hides
even that fingerprint, at double the size and double the checking. **Recommendation: the small one.** The creator knows
the key anyway, and the cheaper check matters on the chain. The one reason to prefer the other would be a quantum computer;
section 6 says why it would not rescue this scheme alone.

<details><summary>Technical details: the two ways</summary>

*Feldman* commitments publish a point per coefficient, including one for the secret itself (so that point is a public
fingerprint of the key, and the reader also uses it to check the rebuilt key). *Pedersen* commitments mix in a second
random value and a second base point nobody knows the secret of; they reveal nothing about the key even to an attacker with
unlimited computing power, cost two values per piece and double the checks. Feldman is the recommendation.

</details>

**What trust this leaves.** The creator can read their own content (obviously). The creator **cannot** sell a month
with pieces that do not work, and **cannot get an honest operator punished**, because of what happens next. The creator *can* seal their video under a different key
than the one they split; that only breaks their own subscribers' playback, which the preview and a "check my keys"
button in the creator's app catch, and is the creator's loss.

**What if a creator deals a bad piece.** Operator 3 opens its piece and the check against the commitments fails.
Three things can follow, and all are cheap:

- Operator 3 says nothing. It cannot post a proof of holding (it does not hold a valid piece). If enough operators are
  in the same position, the month never reaches ready, **the subscription contract refuses to pull money for that month,
  and nobody pays for keys that do not work.**
- Operator 3 shows the chain that it was dealt a wrong piece. It reveals the shared secret between its key and the
  sealed piece (with a proof that this is the real shared secret, section 3.4) and the contract checks the piece against
  the commitments. The month's group is marked void and nobody is slashed. The creator must split again.
- **A seat that never proved it holds a valid piece is never slashed for a miss.** If its first proof does not arrive in
  the first window, it is unpaid and freed, and that is all. Only a seat that proved holding once, and then missed a later
  month, is slashed for a lost piece. A slash for a miss is **never paid to the creator** (it goes through the pot's payout
  path, with a part to whoever calls it). So dealing garbage cannot earn a creator anything, an honest operator does not
  have to race a complaint deadline to stay safe, and a creator cannot frame one. (The contract cannot check a sealed piece
  itself at deal time: it is locked to the operator's key, and opening it on the chain would publish it.) If three or more
  operators of nine cannot prove holding, the month never becomes ready and the deal is void.
- A **lazy operator** that never checked its piece, and later releases it, is not slashable for a wrong release unless
  its seat has proved holding: the chain only slashes a wrong release by a seat that has already proved it holds a valid
  piece.

**Why no dealer-less key generation.** A protocol in which the operators make the key together, without any one of
them knowing it, would let content be sealed to a key nobody holds. We do not need that: the creator is the party who
has the key. Skipping it removes a heavy build (operators online together at every setup, rounds of messages, its own
complaints).

### 3.3 The release

**What an operator does when a reader asks** (one request, no login):

1. The request names the plan, the month and the reader's key. It carries no signature: the answer is **locked to the
   reader's key**, so whoever asks, only the key's owner can open it.
2. The operator checks that it is in that month's group and its seat is live (a chain read, cached).
3. The operator reads the subscription contract: **is this reading key paid for this month**, or is it the plan
   owner's own key? The read goes through its own node and counts only blocks that are deep enough to be safe (an
   assumption: the chain's "safe" tag), so a payment that is later reorganised away cannot buy a key. **This sets how long
   a new subscriber waits**: seconds on some chains, minutes on others; no chain is chosen, so no promise is made yet.
   A "yes" never becomes a "no" (paying for a month is final), so it is cached; a "no" is read again at most every few
   seconds.
4. If paid: the operator makes a one-off key, seals its piece to the reader's key with it, signs the answer and sends it.
   **What it signs** (section 3.4): the chain, the key network's address, the deal, the split file's hash, the seat, its own
   address, the reader's key, the one-off public key and the sealed piece. The answer is kept and sent again for free if the
   same reader asks again.
5. If not paid: it says so and sends nothing.

**What the reader does.** Asks 7 operators in parallel. Opens each answer as it arrives and checks it against the
public fingerprint of that piece, which anyone can work out from the commitments. Stops at 5 good ones. Combines them
(a small sum of 5 pieces). Checks that the result matches the fingerprint of the key. Works out the month's key from it.
Caches the key, saves the locked backup. All of this took about 58 ms of one core here, in a pure-JavaScript library.

**Load on an operator.** A release costs the operator about 3.1 ms (two point multiplications and a signature). At a
million subscriptions paid a month spread over 100 operators, with 7 asked each, one operator answers 70,000 releases a
month, 583 in the busiest hour, which is about 0.05% of one core.

| Subscriptions paid a month | Releases a month per operator (100 operators, 7 asked each) | Releases in the busiest hour (20% of a month's asks come on day one) | CPU of one core in that hour (measured) |
|---|---|---|---|
| 10,000 | 700 | 6 | 0.001% |
| 100,000 | 7,000 | 58 | 0.005% |
| 1,000,000 | 70,000 | 583 | 0.051% |

**A metered watch is a different kind of fact.** It needs a running count, not a yes-or-no, and it does not fit here
without a further decision: section 4.9 says why.

### 3.4 What the chain can prove, and punish

A chain can decide only what it can check from data put in front of it. Here is each fault, and what happens.

| Fault | Can the chain decide it? | What a complaint holds, and who files | Result |
|---|---|---|---|
| **An operator that held a valid piece lost it** | **Yes.** Each seat must post a **proof of holding** once a month, answering a **fresh challenge the chain fixes when that month's window opens** (anyone may open it; it is a short window, a day is the suggestion). A month with no proof is a miss. | Nothing but the clock. Anyone calls "miss" after the window. | Only a seat that has proved holding once can be slashed for a miss. Its penalty is slashed and **paid through the pot's payout path (a part to the caller), never to the creator**; the seat is freed. A seat that never proved is unpaid and freed, not slashed (section 3.2). |
| **An operator sent a reader a wrong piece** | **Yes.** | The operator's signed answer, the reader's **proof of the shared secret** (shows the real unlock value for that answer without showing the reader's key), and the split file as call data. The **reader** files **against one named deal**. The chain rebuilds what the operator should have signed from **its own record of that deal** (chain, contract, deal id, split-file hash, seat, operator), checks the signature and the proof, unlocks the piece, and checks it against that deal's commitments. | The seat is slashed; the reader is paid the fault's penalty; the reader keeps the prover's share. An answer given for one deal cannot be used to slash in another. |
| **An operator refused a reader who paid** | **Yes, if it is forced to answer on the chain.** A reader's word that "nobody answered" is not evidence. So a refused reader files a **request** on the chain (the chain checks that they paid). The operator then has a window (a day, an assumption) to post its sealed answer on the chain. | The **reader** files the request; **anyone** calls "refused" after the window. | If no answer by the window's end, the seat is slashed a smaller fixed penalty, paid to the reader. If the answer is posted and is wrong, the wrong-piece rule above applies. |
| **The creator dealt a wrong piece** | **Yes.** The operator shows the chain it was dealt a wrong piece (same kind of proof). | The **operator** files. | The month's group is marked void and the creator's money for it is refunded. **Nobody is slashed**: the creator has no stake. The month cannot be sold. The operator does not have to file to be safe (section 3.2). |
| An operator released a piece to someone who had not paid | **Not in general.** Only if the released answer was shown to a watcher, and the person who got it has no reason to. | | See section 3.5. |
| Operators trading, selling or leaking pieces; five of nine agreeing to open a month | **No.** It happens off the chain and leaves no trace. | | See section 3.5. |
| An operator is offline for a few hours | Not a fault by itself. | | A complaint's answer window or a monthly proof deadline is the only place it can cost money. |

**What is signed and proved, and to what it is bound.** Every signed answer, holding proof and sealed piece names the chain,
the key network contract's address, the deal's id, the deal's split-file hash, the seat and the operator's address. The
holding proof also names the window's fresh challenge. The contract builds all of these from its own record of the deal, never
from what a complainant supplies. Why it matters: a top-up makes a second deal for the same plan and month, with the same
operators and a new split. An operator's honest answer from the first deal is a good piece of the first and a wrong piece of
the second. If the answer were not bound, a reader could file it against the second deal and an honest operator would be
slashed; the same would work between a test chain and a main chain that share operator keys. The script runs this:
without the binding the replay works, with it the replay and the cross-chain and cross-contract versions all fail
(section 8, step 7).

**What a holding proof shows.** That the seat could answer a challenge it could not have known in advance, with a number
behind the piece's public fingerprint: that it holds the piece now, or can fetch it from someone who does within the window.
It does not show that no one else holds a copy. A proof made earlier, or for another deal, seat, operator or chain, is
refused (script checks). Without the fresh challenge an operator could make all of a deal's proofs on day one, delete the
piece and keep collecting fees; the script shows that too.

**What the contract can and cannot decide.** It can decide: that a given operator signed a given answer for a given
deal; that the reader who complains owns the reading key the chain has on record; that an answer, once unlocked, fails
that deal's commitments; that a seat did not post its monthly proof; that a reader paid. It cannot decide: whether an operator was reachable at some
moment; whether it was asked off the chain; who leaked a key; whether five operators agreed. That is why a refusal needs
an on-chain request and a window.

**Gas (model: Ethereum's precompile and storage prices; no contract exists to measure).**

| Operation (recommended group) | Gas (model) |
|---|---|
| Open a key deal: draw the group (new code: the registry reads), take the fees | about 325k |
| Open a monthly proof window (anyone may; fixes the challenge) | about 45k |
| Post the split file's hash | about 45k |
| One seat's proof of holding, the first time (it works out and keeps the piece's public fingerprint) | about 120k |
| One seat's proof of holding, later months | about 45k |
| Complaint: an operator sent a wrong piece | about 230k |
| Complaint: an operator did not answer (it answers on the chain) | about 45k |
| Complaint: nobody answered, after the window | about 145k |
| Operator shows it was dealt a wrong piece | about 130k |

### What would change in `contracts/stake`, exactly

**Nothing in the three existing contracts, for the first release.** `StorageNetwork` makes its own `CreateStake` in
its constructor and is its only slasher (`slasher` is an `immutable` of `CreateStake`); `CreateStake` makes its own
`SlashPayout`. So each network already has **its own stake pool of the same CREATE**. The key network is a **new
contract, `KeyNetwork.sol`, that does the same**: it makes its own `CreateStake` and `SlashPayout` and is the only
slasher of that stake. Slashed key stake goes out through the same payout path as storage's (`SlashPayout.record`, a
take-out of CREATE from Creaton's pot, the harmed paid, the prover's part). The deployment script gets a second network
to deploy. That is all the "existing staking contracts" need.

What would have to change if **one stake were shared** by storage and key duty (decision 7.12, not recommended for the
first release):

1. `CreateStake.slasher` is one immutable address. It would become a fixed list set at construction, and `slash` would
   accept any of them.
2. The bookkeeping of what an operator has already promised (`committed` and `needed` in `StorageNetwork`) would move
   to the stake contract, or two networks could promise the same CREATE twice and the second slash would take nothing.
3. `StorageNetwork` would stop creating its own stake and take the shared one; its `accept`, `evict` and cover checks
   would read the shared numbers.
4. All 106 tests in `contracts/stake` rerun, the invariants re-argued, and the findings of the four reviews rechecked.
   My estimate: 150 to 250 lines changed in code that has been reviewed four times.

### 3.5 What cannot be proved, and how it is limited

**Collusion and selling a piece cannot be proved.** Five operators of one group can combine their pieces off the chain,
read that month, and sell the key or the content. Nothing on the chain shows it. A key that appears on the internet
cannot be traced to the operators either. **Stake is not slashed for this, because nothing can be shown.** So the
protection is not punishment. It is making the attack **unlikely, small, short and costly to set up.**

| Measure | What it does | Recommended (all assumptions) | What it does not do |
|---|---|---|---|
| **Threshold** (needed of total) | An attacker needs the needed number of seats in *one* group. | 5 of 9; 3 of 5 on the test network; 7 of 13 for a plan the creator calls high-value. | Raise the threshold and a few absent operators can block everyone (see availability, section 3.7). |
| **Random group per creator and month** | An attacker cannot choose whose key to capture, and has to be lucky in each group. | Drawn by the new key network contract from a seed fixed after the creator opens the deal. | The seed comes from the chain's own randomness, which a block producer can bias a little, and **the person who opens the deal can try the draw on their own computer first and send the transaction at a moment that gives them the group they want** (a creator could pick friendly operators this way; an attacker could pick a victim). Fine for a test network. Before real money: the opener commits first and the draw uses a block that comes later, with the fee kept if they walk away, or an outside source of randomness. Which is not chosen. |
| **New group every month** | A captured group opens one month, not the next. | Always. | A plan whose lookback is "everything" lets a captured month also open the earlier ones its vault holds. The lookback setting is also the blast radius. |
| **A piece is held for a short time** | Limits the time a captured piece is useful and the seats an operator carries. | From the day its deal opens until three months after its month: up to seven months when dealt three months ahead (decision 7.14). Operators delete expired pieces. | Cannot be enforced: an operator may keep a piece. A kept piece is only useful with four others of the same group. |
| **Cap on seats per operator** | One operator is not in too many groups; bounds what it must stake. | 200 seats at a time (assumption) per address. | **A cap per owner cannot be enforced on a chain:** one owner can run many addresses. The cap limits an honest large operator, not a determined one. The real brake is the price of stake (next row). |
| **Minimum stake per operator** | An entry price for each seat, and cover for the penalties of the faults that can be proved. | Not set here (decision 7.13). | **It does not deter collusion.** Collusion cannot be slashed, and the attacker's own seats earn pay that carries its stake (the tables below). |
| **A wide pool** | The chance of capture falls very fast as the pool grows. | At least 50 key operators from at least 15 different owners before real money (assumption). | Cannot be enforced on a chain; a rule for when we choose to launch. |
| **Reputation** | A public count of proofs made, missed and complaints upheld per operator, readable from the chain's events. Creators can see it. | Show it; do not build selection by it yet. | Collusion leaves no trace, so reputation cannot see it. |

**Chance a group is captured** (model: a group is drawn at random with equal chance per operator, the attacker holds the stated number of
operators in the pool). "Never" means fewer attacker seats than the threshold.

| Operators, attacker holds | 3 of 5 | 5 of 9 | 7 of 13 | 9 of 17 |
|---|---|---|---|---|
| 20 operators, 1 (5%) | never | never | never | never |
| 20 operators, 2 (10%) | never | never | never | never |
| 20 operators, 4 (20%) | 3.2% | never | never | never |
| 20 operators, 7 (33%) | 20.7% | 10.2% | 2.2% | never |
| 100 operators, 5 (5%) | 1 in 1,668 | 1 in 597,520 | never | never |
| 100 operators, 10 (10%) | 1 in 151 | 1 in 2,843 | 1 in 92,685 | 1 in 8,497,200 |
| 100 operators, 20 (20%) | 5.3% | 1.5% | 1 in 267 | 1 in 1,207 |
| 100 operators, 33 (33%) | 20.0% | 12.9% | 8.4% | 5.3% |

What this says: with 100 operators and 5 of 9, an attacker holding 10% of the pool captures about 1 group in 2,800;
holding a third of the pool, about 1 in 8. At 20 operators a third of the pool is only 7 operators and still captures
10% of groups. **The pool must be wide before this is more than a test network.** An attacker cannot choose which
creator they capture, so for a creator the risk is the odds above for each month.

**Stake does not stop collusion. Here is why, with numbers.** Stake is not lost when keys are traded, so it can only deter
by being costly to hold. But an attacker who holds part of the pool is also an operator: its seats earn the same pay as
everyone's. Size the stake to what an honest operator's pay can carry (the most it can lock and still break even, at 1%
a month for locking) and holding it costs the attacker exactly what its own seats earn. What is left is the resale
winnings. The first table shows that at a 2% take (model; 100 operators; recommended group; $100,000 of plan revenue
protected a month; the attacker nets 25% of every captured month; locking stake costs 1% a month; a captured month also opens
up to 12 earlier months through the look-back, each taken as worth one month's revenue, an upper bound):

| Attacker holds | Chance one group is captured | Resale winnings a month, no back catalogue | Resale winnings a month, 12 months back | Pay its own seats earn a month | Cost of locking the stake that pay carries | Net a month, no back catalogue | Net a month, 12 months back |
|---|---|---|---|---|---|---|---|
| 10% (10 of 100 operators) | 1 in 2,843 | $8.79 | $114.31 | $200.00 | $200.00 | **+$8.79** | **+$114.31** |
| 20% (20 of 100 operators) | 1.5% | $367.47 | $4,777.11 | $400.00 | $400.00 | **+$367.47** | **+$4,777.11** |
| 33% (33 of 100 operators) | 12.9% | $3,224.97 | $41,924.61 | $660.00 | $660.00 | **+$3,224.97** | **+$41,924.61** |

Every row is a profit. To make a 20% attacker lose money, the stake per seat would have to be higher than what honest
operators' pay can carry, at every take rate:

| Key service takes | Stake per seat an honest operator can carry | Stake per seat to make a 20% attacker lose money, no back catalogue | ... with 12 months back | Needed against carried, no back catalogue |
|---|---|---|---|---|
| 0.5% | $500 | $2,337 | $24,386 | 4.67 times |
| 1.0% | $1,000 | $2,837 | $24,886 | 2.84 times |
| 2.0% | $2,000 | $3,837 | $25,886 | 1.92 times |

So **no take rate does both**: what deters costs more than what operators can afford to lock. We do not claim that a take
of 2%, or any stake, stops a group that cheats together. Stake still does two other jobs: it is an entry price (every seat
needs something locked) and it covers the penalties of the faults that *can* be proved. The real defences are the ones in
the table above: a wide pool, small random groups, a new group each month, short holding, and the look-back setting (the
last column shows how much it multiplies a captured month's value). This is a model of a profit-seeking attacker only, not of
bribery of named operators, a state, or one owner who hides behind many addresses.

**A later idea, not designed:** a signal that can be slashed, such as a decoy month whose key, if it ever shows up in use,
proves a leak, or a reward for reporting one. Each needs a way to show *which* operators leaked, which is the hard part.

What operators earn is the key service's share of plan revenue, split over the pool (model; 100 operators share the take;
and the stake that income can carry at 1% a month):

| Value the network protects a month | Key service takes 0.5% | 1% | 2% |
|---|---|---|---|
| $10,000 | $0.50: carries $50 | $1.00: carries $100 | $2.00: carries $200 |
| $100,000 | $5.00: carries $500 | $10.00: carries $1,000 | $20.00: carries $2,000 |
| $1,000,000 | $50.00: carries $5,000 | $100.00: carries $10,000 | $200.00: carries $20,000 |

The take is set from what it must pay for (the operator's proof transactions and the cost of capital on the stake that the
provable penalties need), not from deterrence: decision 7.13.

**Released to someone who had not paid.** An operator that sends a piece to a non-payer is not caught unless the
answer, which carries its signature, reaches a watcher. The person who got it will not report it. A public receipt log
(each operator publishes the hash of every answer it sends, a watcher compares the reader keys with the chain) would
catch a careless operator, but not a deliberate one that skips the log. Recommended: **not built in the first
release.** The risk is the same size as one operator giving one piece away, which alone is worthless (4 pieces open
nothing).

### 3.6 The storage operators as the key operators

You now want the storage operators themselves to be the key operators. That works, with one job added to the same
program.

**What is reused.**

- **The operator program** (`scripts/storage-node.mjs`): its key file or environment key, its bounded rounds, its
  backoff and exit codes, one copy per key and data directory, its `stake`, `unstake` and `withdraw` commands, and its
  watcher role. The key job is a second job in the same program, switched on by a flag.
- **The idea of an announcement** (`receive-announcement.ts`): a signed note, in the operator's own chain key, saying where
  it listens, with an expiry. **The storage announcement itself is not reused.** Its format has exactly nine parts and one
  version that a reader insists on, and it travels as a tag on one replaceable event per operator, so adding a second
  address or a field would break every old reader, and a second announcement in the same event kind would replace the
  first. The key job gets **its own announcement**: its own text format and version, signed by the same chain key, on its
  own event kind or tag. Storage readers and their tests are untouched.
- **The staking contracts' code and the payout path** (not the same pool: next paragraph), CREATE as the stake and the
  pot's fee. **The draw is not reused**: `StorageNetwork._seed` is one hash per period that only picks which chunk a seat
  must prove; operators take seats themselves. Choosing nine distinct, stake-eligible operators is new code
  (section 5.2).
- **The same people.** An operator already knows how to stake, watch its logs and be slashed.

**What is separate.**

- **A second job and its own proof of liveness.** Storage operators prove a chunk of a file each period. Key operators
  prove, each month, that they hold a piece. The proofs are different; the rhythm is the same.
- **A second secret on the operator's disk.** The operator's **share key** (a number, with a public point on the chain)
  opens the sealed pieces. It is not the chain key that signs storage proofs, because the two work in different groups
  of points. And the pieces themselves are secrets: a file of 32-byte pieces, readable only by the operator's user,
  backed up, since a lost disk is a lost piece and a missed proof.
- **A different contract and its own stake pool** (below).
- **Different failure.** A storage operator that loses a file is repaired from other copies. A key operator that loses
  a piece is repaired only by the creator splitting again.

**Shared stake or separate stake: recommended separate for the first release.** You now want the same operators, which
makes shared stake tempting. The reasons to keep two pools anyway:

1. **No change to the contracts that have been reviewed four times.** A bug in the new key contract could drain only the
   key pool, not storage stake.
2. **No cascade.** With one pool, a key slash lowers an operator's stake and can make its storage seats evictable at
   once (the storage network evicts an operator whose live stake falls below what its seats set aside). That is a
   surprise coupling between two faults.
3. **Different minimums.** The key pool's minimum has to be high (the tables in section 3.5). Storage's can stay low. One
   pool forces one number.

The cost is **capital**: an operator that does both stakes twice. On a test network of play money that costs nothing. If
real operators say it is too much, and the key contract has been reviewed and run for a while, section 3.4's list shows
what sharing would take. This is decision 7.12.

**Concentration risk.** Using the same operators concentrates three things. (a) The key pool starts as small as the
storage pool, which makes the capture table above matter on day one. (b) A hosting provider's outage that takes down
storage operators also takes down key operators, and groups are hurt more than copies by shared failure (the erasure
note's table). Choosing operators so that at most one seat of a group is in one cloud account or place cannot be enforced
on a chain; an operator may declare its host in its announcement, which helps only honest ones. (c) A rich operator
buys more seats in both networks. Mitigation is the same as for storage: a wide pool, a launch rule (decision 7.16),
and a cap on seats per address.

**What an operator earns** is the key service's share of plan revenue (decision 7.13), split over its seats, less its
own proof transactions. At a 2% share a seat of a $5, 100-subscriber plan earns about $1.11 a month (a $500 plan pays
$10 to its nine seats; model). A proof of holding is one transaction per seat per month. At a seat fee of $0.01 a month, a
proof costing $0.01 to send leaves nothing; at $0.05 an operator keeps $0.04 (table):

| Seat fee for a month held | A proof costs $0.001 to send | $0.010 | $0.050 |
|---|---|---|---|
| $0.01 | $0.009 left | $0.000 left | loses $0.040 |
| $0.05 | $0.049 left | $0.040 left | $0.000 left |
| $0.25 | $0.249 left | $0.240 left | $0.200 left |

So the fee needs a flat floor that covers the proof transaction, plus a share of revenue. A seat's proofs can be sent
in batches (one transaction for many seats), which lowers the floor; not measured.

### 3.7 When operators fail: availability, loss and repair

**Fewer than 5 answer.** The chance that fewer than the needed number answer at one moment, when each operator is down
that often (model; binomial, the same maths as the erasure note's "shared event" table):

| Group | Each down 1% of the time | 5% | 10% | 20% |
|---|---|---|---|---|
| 3 of 5 | 1 in 101,517 | 1 in 863 | 1 in 117 | 5.8% |
| **5 of 9** | **1 in 82,065,634** | **1 in 30,100** | **1 in 1,122** | **2.0%** |
| 7 of 13 | 1 in 61,429,282,266 | 1 in 975,091 | 1 in 10,072 | 1 in 143 |
| 9 of 17 | 1 in 44,219,685,269,066 | 1 in 30,421,561 | 1 in 87,226 | 1 in 387 |

The reader asks seven and waits for five good answers, so one slow operator does not stall them. If fewer than five
answer, the page says "Keys are not available right now. Try again in a minute" and the reader may file a refusal
request after a while (section 3.4).

**Pieces lost for good.** The chance that so many pieces are lost that the key cannot be rebuilt from the survivors.
A piece is held **from the day its deal opens until three months after its month**. The creator's app deals three months
ahead (so a creator can be away), which makes **seven months** (model: the erasure note's repair maths. A lost piece is
replaced when a group is topped up; repair works only while at least 5 pieces are alive; operators fail independently,
which is the big assumption):

| Group | 10% a year lost, topped up after 30 days | 10%, never topped up | 20%, topped up after 30 days | 20%, never topped up |
|---|---|---|---|---|
| 3 of 5 | 1 in 9,643 | 1 in 517 | 1 in 1,074 | 1.5% |
| **5 of 9** | **1 in 7,053,903** | **1 in 12,923** | **1 in 181,425** | **1 in 449** |
| 7 of 13 | 1 in 5,498,854,477 | 1 in 300,284 | 1 in 32,702,043 | 1 in 2,834 |
| 9 of 17 | 1 in 4,415,101,196,426 | 1 in 6,722,656 | 1 in 6,074,225,428 | 1 in 17,285 |

How far ahead a deal is opened sets how long its pieces are held, and it moves these numbers a lot (5 of 9):

| Deal opened | Months held | 10% a year, topped up after 30 days | 10%, never topped up | 20%, topped up after 30 days | 20%, never topped up |
|---|---|---|---|---|---|
| in its own month | 4 | 1 in 17,219,328 | 1 in 182,176 | 1 in 439,379 | 1 in 5,361 |
| 1 month ahead | 5 | 1 in 11,710,506 | 1 in 62,806 | 1 in 299,978 | 1 in 1,954 |
| **3 months ahead (the app's default)** | **7** | **1 in 7,053,903** | **1 in 12,923** | **1 in 181,425** | **1 in 449** |

Dealing ahead is what lets a creator be away; dealing late is what keeps keys safer. The recommendation keeps three months
ahead and relies on the app's warning and top-up (the "topped up" columns); the "never topped up" columns are what happens
when the creator is gone and no keeper exists (decision 7.14 asks you to choose the lead time). The same groups would be much
worse if they had to hold a key for a **whole year** with no top-up: 1 in 1,122 for 5 of 9 at 10% a year lost, against
1 in 12,923 for seven months. **That is why a key is held for a bounded time (decision 7.14), and why older months come
from the "earlier months" file and the subscriber's own backup instead of from the old group.**

**How a group is repaired.** A group is short when operators leave or vanish. Two ways to top it up:

- **The creator splits again** (the first release). The creator's app checks each month's group and shows "February's key
  group is short: top up". The new split uses the **same month key** with a **new random polynomial** and a new group,
  so nothing the old group knows combines with the new one's pieces, and anyone who already has the key still has it.
  It costs a new key deal. If the creator is away, the plan's **optional keeper** can do it: a program that holds the plan's
  **window secret** for the current window (a window is three months, section 2.3). From it the keeper can work out the keys
  of **every month in that window, the ones it deals and the ones it does not, including posts already made** (so it is
  trusted with that window's content). It cannot work out any month in an earlier or a later window. The creator hands over
  one window at a time; revoking a keeper means not handing over the next window, and a leaked window secret exposes at most
  those three months. (A plan that gave a keeper a forward-only chain of secrets instead would give it every future month for
  good; this design does not.) The creator authorises its address on the plan; it needs no money of its own if the plan
  holds a small prepaid balance for the key service. Decision 7.15.
- **The operators re-split among themselves.** A group of at least 5 survivors can give new pieces to a replacement
  without anyone learning the key. It is a known technique and it needs rounds of messages among operators. **Not
  designed here, not in the first release.**

An operator that asks its stake back while it holds a seat is slashed like a storage seat that does so (the same eviction
rule, section 3.4), so leaving early costs the seat's penalty; the stake's own wait is the notice. Disappearing without
notice (a crash) is what leaves holes.

**For the current month, what is lost** when a group falls below five:

| Who | What happens |
|---|---|
| People who already hold the month's key, and their backups | Nothing. |
| New subscribers and new devices without a backup, this month | Cannot get the key until the group is topped up. |
| The creator is reachable (or the keeper is) | The creator splits the same key to a new group. A few minutes' work and one new key deal. |
| The creator is gone and no keeper exists | **The month's key is lost to everyone who does not already hold it**, unless a later month's "earlier months" file holds it and the reader holds that later key. The odds are the "never topped up" column above: 1 in 12,923 at 10% a year lost, held seven months. |
| Money | The subscription contract does not pull a renewal for a month that is not ready, so nobody pays for a month they cannot open. A reader who paid and then found the group fell below five has no automatic refund in the first release (decision 7.13). |

### 3.8 Late join, the back catalogue, cancelling, moderation, a creator who is away

- **Late join and the back catalogue.** A person who joins asks the current month's group and gets that month's key;
  the month's public "earlier months" file then opens as many earlier months as the plan's lookback allows. No operator
  of an old group is asked. A change to the plan's lookback takes effect from the next month's file (this month's is
  already public). **Price:** if the plan's lookback is above zero, a joiner pays a **full period**, whatever day they
  join. Charging only the days left would sell a year of back catalogue for a few cents on the last day of a month, and
  the key can then be passed on. A plan set to "only from now" can charge the days left (decision 7.3).
- **Cancelling.** Next month's pieces are simply never released to a reader who has not paid for next month, and next
  month's key is not worked out from this month's. Nothing the person holds opens it. What they already hold stays.
- **Moderation.** No operator can open a post alone (five are needed) and Creaton cannot either, because it holds no
  piece and no key. **The test desk is the exception**, and says so. On the operator network, reports on sealed posts
  carry the key if the reporter chooses to give it (a subscriber holds it), owners' queues then read the post as for any
  other, and takedown by file hash works as for any stored file, since hashes are of the stored bytes. No "break-glass"
  piece for Creaton is proposed: it would make Creaton one of the five and defeats the point. A court order could try to
  compel five operators; that is not a feature and not prevented.
- **A creator who is away.** The app deals three months ahead. Past that, either the optional keeper deals for them or
  later months are not ready, which stops new sales for those months, not existing readers.

### 3.9 The first desk, and the socket for desks

The player and the apps never talk to operators directly. They talk to a **key desk**: one question, "give me this reader
the key for this plan and month", and one of two kinds of answer: the key, or a reason in plain words ("not paid up", "not
ready yet", "the key service is not answering", "too few keepers answered"). Everything else sits behind that socket:

| Desk | What it is | When |
|---|---|---|
| **Hand desk** | A key typed or pasted by hand. | The first slice. No money, no contract. |
| **Box desk** (test network) | One program, run by Creaton (or by a creator), makes each month's key, reads the chain for who has paid and publishes a public **key box**: one small record per paid-up person, each locked to that person's reading key, plus one for the creator. The page fetches the box and opens its record. | The test network, so that subscriptions can run before the operator network exists. |
| **Operator desk** | The scheme of sections 3.2 to 3.8. | The chosen end state, before real money. |

A plan moves from one desk to another **for future months**; past months stay where they are. The box desk's file is
named by its hash and is public, so nobody has to be online after it is published.

The box desk's numbers, for a creator who runs it or for Creaton's test desk (model, with measured CPU; the storage
price is the play-money rate of $0.05 per GiB per month per copy, an assumption):

| Subscribers | Box size (model) | Desk time, native (measured) | Desk time, pure-JS library (measured) | Storing the box for a month, 3 copies (model) |
|---|---|---|---|---|
| 1,000 | 0.06 MB | under 0.1 s | 1 s | $0.00001 |
| 10,000 | 0.56 MB | 0.4 s | 10 s | $0.00008 |
| **100,000** | **5.60 MB** | **4.3 s** | **102 s** | **$0.00078** |
| 1,000,000 | 56.00 MB | 43 s | about 17 minutes | $0.0078 |

Each person reads about 22 KiB per period. One hour of 1080p video is about 2.25 GB for one viewer, so key delivery is a
rounding error next to video. A fresh one-off key is made for every box file, and the desk does its work on a server,
never in a creator's browser (the pure-JS figure is why).

**Why the box desk is only a test desk.** It makes and holds every period key, so whoever runs it can open every private
video of every creator on it. It keeps a database nobody replicates. It needs its own backups and a recovery record to
be fit for anything real (they are not worth building for play money).
**On the test network, Creaton can read test content**, which is acceptable and is said on the page. On the test
network its box files sit on the community server only. If a Creaton-run box desk ever went beyond the test network, its
files would need storage deals: six transactions per plan per month (0.6% of a $50 plan at $0.05 a transaction).

### 3.10 Considered and not chosen

| Route | Why not |
|---|---|
| **One key keeper, Creaton's or the creator's** | A single party holds every key. With Creaton as keeper, Creaton can open every sealed video of every creator, which VISION.md's single encryption model never contemplated. A creator-run keeper needs the creator to run a server, which cuts against free-to-grow. **Kept** as the test desk and as the box desk behind the socket. |
| **Hand-picked 2 of 3 keepers** | The operator scheme is the same maths with a small group and with randomness the creator cannot choose. A creator who wants to pick their own group can later: the format is the same, only the draw changes. |
| **Dealer-less key generation among operators** | Not needed: the creator already knows each key and is trusted with their content. It would add rounds of messages and operators online together at every setup, for no gain in trust. |
| **Zero-knowledge** | The one thing it adds is hiding **which** paying person asked for a key, from the creator and the operators. Nothing you asked for needs that. It also needs a pool that unlinks payers from payments and proof code in the browser nobody has measured. Not now. |
| **A tree of keys or a box for big plans** | In a simulated 100,000-subscriber plan a tree publishes 0.32 MB, 0.99 MB or 1.99 MB when 1%, 5% or 20% leave, against 5.60 MB for the box. With operators answering one reader at a time, no per-subscriber file exists at all. |
| **The project you pointed at** (Sarma, `jordan-public/evm-private-execution`) | **Not read for this note.** What I know of it is only what you said: a 2023 hackathon proof of concept, encrypted records moved by contracts under Noir proofs, no payment-gated key release, development moved to a private repo, licence unread. Nothing here is taken from it. Inspiration at most; the place to start looking if "hide who subscribes to whom" is ever added. |

### 3.11 The chain fact every route needs

One readable fact: **"this reading key has paid for this plan for this month."** No contract in the repository holds it
today. It comes from the subscription contract (section 5.2). The operators read it; the page shows "Paid until 31
January" from it. A person's reading key is supplied in the same transaction as their payment, so no operator and no
desk has to work out which Nostr key belongs to which wallet. The reading key has two public halves made from the one account
secret: one for the test desk's box and one for the operators' pieces (decision 7.17; the curves are in section 5.4's
technical details). Both go on the chain at sign-up, so a later desk needs no new step from the subscriber.

---

## 4. Pay as you watch

### 4.1 In plain words

- A creator marks a post "pay as you watch" and sets a price a minute. The post shows it: "$0.01 a minute, at most
  $0.10 for this video". The first seconds are free.
- The viewer taps Watch. One tap (their passkey) puts a **cap** aside, for example the price of the whole video.
  Nothing leaves the viewer except what is used.
- While the video plays, the player pays **in steps of 32 seconds**, a little ahead of the playing. After the viewer
  stops, whatever is left of the cap comes back.
- The viewer sees a running total. They can stop at any moment. The most they can lose to a desk that takes a payment
  and gives a wrong key, or to a creator who sealed noise, is **about one step's price**, a fraction of a cent at $0.01 a
  minute (section 4.3). This holds because the player checks every key against the list, and checks that the unscrambled
  step is real video, before it pays for the next one, and stops at the first failure (section 4.4). It does not hold
  against a creator who seals a *different real video* than the one shown; the viewer sees that at once and stops.
- A subscriber to the plan the post belongs to never meets this: their key opens everything.
- What is paid for is **the time the player fetched keys for, in 32-second steps**. The app cannot know whether a
  person was looking at the screen. Pausing stops the next fetch; the step already paid for is spent.

### 4.2 The flow

A **channel** is a small contract holding the viewer's cap for one creator. A **voucher** is a signed note saying "I
have used up to $X of the cap so far". Only the latest voucher matters, so each one replaces the one before.

**What a voucher says, and what the contract keeps.**

- A voucher signs one digest: a fixed label ("creaton channel voucher, version 1"), the chain id, the channel
  contract's address, the channel id and the running total. The contract checks the signature against the voucher key
  named when the channel was opened. Because the digest names the chain, the contract and the channel, a voucher for one
  channel cannot be used on another, even if a viewer reuses a key. (The script checks this: change any of the four and
  the signer comes out different.)
- The contract keeps, for each channel: the cap, the voucher key, the **payee, fixed at open**, how much has been
  **claimed** so far, and the exit state. A collect pays only the new total minus
  `claimed`, never more than the cap, and then raises `claimed`.
- **Channel ids are unique and never reused.** The contract hands them out from a counter. A closed channel keeps its id
  for good.
- There is **one running total per channel**, not one per video. A viewer who watches many videos of one creator on one
  channel keeps one total, which only goes up.

**The key desk's rule** (this is what ties keys to money):

1. The desk checks the voucher's signature and the **channel** (cached chain reads): the voucher is signed by the channel's own
   key; the channel is funded; the **channel's fixed payee is the payee named in the signed list**; the channel is in
   **the channel contract the list names**, on the list's chain; and **no exit has been announced** (once the viewer starts
   an exit the desk hands out no more keys, and the viewer opens a new channel to carry on). Without the payee check a
   viewer could open a channel that pays their own second address, send perfectly good vouchers and get every key while
   the creator is paid nothing.
2. The total must not be above the cap and must not be lower than the highest total this desk has seen for the channel.
3. The desk keeps, for each channel, the set of steps it has released, for each video. The total must be **at least the
   price of every step the channel has bought, counting the one now asked for.** Prices come from each video's signed
   list.
4. If the step is new and the total passes, the desk **writes the step into the bought set first**, then returns the
   key. If the step was already bought, it returns the key again and asks for nothing more. A repeated, equal total
   gets a key only for a step already bought, or for one the total already covers (the player pays one step ahead, so
   that does happen).

So a viewer who sends one step's total and asks for all 19 keys gets one key. The script runs this rule as a small
model with checks, including that one, and the channel checks of rule 1 (a channel that pays someone else, sits in another
contract or chain, is signed by another key, is unfunded or is leaving gets no key).

**One desk per channel.** A video's list names exactly one desk, and a player sends a channel's vouchers to that desk
only. A creator who wants more than one machine runs several that share **one** record of the highest total and the
bought steps; they are one desk. Two independent desks on one channel would each see only their own vouchers, and a
viewer could send the same total to both and get keys from both for one payment, so the list may not name two. The
contract cannot enforce this (it cannot see the desk); it is a rule for the creator's side and for the player, and
the build tests it. If the desk is down, the viewer's way out is the exit below, not a second desk. **Section 4.9 shows
that independent key operators are exactly this mistake at a larger scale.**

1. **Open (one passkey tap).** The wallet sets the cap aside in the channel contract for this creator and names a
   throwaway signing key that the player just made in the browser's memory. This is the only chain payment
   the viewer makes. It uses the same "approve, then send" press the keep dialog already uses.
2. **Free start.** The first segments are in the clear and play at once. The player asks the creator's key desk for
   step 1's key and sends a voucher for one step's price.
3. **Each step.** While step *n* plays, the player signs a voucher for the running total including step *n+1* and sends
   it to the desk. The desk applies its rule (above). Then it returns step *n+1*'s key. **The player checks the key
   against the step's check value in the list, and checks that the unscrambled step is well formed video, before it
   signs anything further** (section 4.4), then plays.
4. **Why the viewer cannot be overcharged.** The player works out the amount itself from the price in the signed post
   and list. The desk cannot ask for more. It can only refuse to give a key.
5. **Why the creator is safe.** A voucher is signed money in a funded channel: the creator can collect it on the chain
   whenever they like, at the latest total. A viewer who stops after a voucher has paid for the step they have the key
   to, and the desk will not hand out more keys than the total pays for.
6. **Close.** When the viewer stops, the desk (or any program the creator runs) sends the latest voucher to the contract
   once. The creator is paid that total and the viewer gets the rest. If the creator never collects, the viewer starts an
   exit, and after a wait (a day is the suggestion) the whole remaining cap returns. The creator has the whole wait to
   collect, and **an uncollected voucher is lost once the wait ends**, so the desk collects on a schedule and the
   moment an exit is announced (section 5.5).
7. **If the desk is down mid-watch.** The viewer already has the keys for the steps fetched. The next step is stuck. The
   viewer's cap stays safe: they can exit.

**The price rule.** A step costs the price a minute times its own length in seconds, divided by 60, **rounded down** to
a whole millionth of a dollar. The last step of a video is as long as what is left, and is priced by that length. The
**cap is the sum of the step prices**, which is never above the whole-video price. So the cap always covers every step,
and "at most $0.10 for this video" at $0.01 a minute is true. A simpler rule (round each step up, cap at the whole
video) could not pay for the last step: 19 steps at 5,334 come to 101,346, which is 1,346 over the cap.

A worked watch (from the script): $0.01 a minute, a 10-minute video, 32-second steps. That is 19 steps: 18 of 32 seconds
at 5,333 millionths of a dollar and a last one of 24 seconds at 4,000. The cap is the sum, 99,994 millionths
($0.099994), a hair under $0.100. The viewer stops after 6 minutes. 13 steps are paid (the last one a step ahead),
$0.0693, and $0.0307 goes back.

### 4.3 What "the exchange" is, and why it is per step and not per segment

The player and the desk trade, once per step, a voucher for a key. A step is a run of segments (8 by default, 32
seconds). One voucher per 4-second segment would work too; the table shows why we do not recommend it as the default.

| Segments per step | Seconds | Key requests per viewer-hour | Most a viewer can lose (at $0.01 a minute) | Requests a second at 10,000 viewers | CPU of one core (measured, pure-JS library) |
|---|---|---|---|---|---|
| 1 | 4 | 900 | $0.00067 | 2,500 | about 3 cores |
| 4 | 16 | 225 | $0.00267 | 625 | 0.8 |
| **8** | **32** | **113** | **$0.00533** | **313** | **0.41** |
| 15 | 60 | 60 | $0.01000 | 167 | 0.22 |

The CPU column is checking a voucher with the library we already ship, about 1.3 milliseconds each (signing takes
about 0.5 milliseconds). A native implementation would be much cheaper; it was not measured. Whatever step size, the
loss to a viewer is tiny, so the step size is mostly about load. 32 seconds also leaves room for a retry before the
buffer runs dry.

### 4.4 The keys behind it

- **Each step's key is worked out from the video key** (a one-way function of the video key, the video's id and the
  step number; rule (c) in section 2.3). Every step's segments are scrambled under their own step key. The key desk
  holds the video key for metered videos and hands out step keys one at a time.
- **The player can check every key, and what the key opens.** Two checks, both before the next voucher is signed:
  1. *The key matches the list.* The list carries one **check value** for the video key and one for each step key: the
     first 8 bytes of a hash of that key. A desk that sends random bytes is caught on the first one. A check value reveals
     nothing about the key it came from, and 8 bytes cannot be matched by chance.
  2. *The key opens real video.* A check value only proves the key is the one the creator wrote in the list. It says
     nothing about the bytes: counter-mode scrambling gives no error, and a creator who runs their own desk could write
     correct check values for keys that open the stored bytes into noise. So after unscrambling a step, the player checks
     that each video sample parses (in the common video format the length prefixes inside a sample must add up to the
     sample's size, which noise fails almost surely; the script runs this with right keys, wrong keys and noise). On the first step that fails, **the
     player stops paying** and tells the viewer. Sound has no such check that we know of; the video check carries it.
     Which codecs can be checked this way, and the exact rule for each, is a build item (not checked against our muxer).

  What this buys, honestly: the most a viewer loses is about one step, to a desk that gives a wrong key or to a creator who
  seals noise. It does **not** protect against a creator who seals a different real video than the preview: nothing a program
  can check says which video the creator meant, so the viewer's own eyes are the check, and they stop at once.

  | Video length | Steps | Check values (8 bytes each) | Share of the 64 KiB list limit |
  |---|---|---|---|
  | 10 minutes (today's longest) | 19 | 152 bytes | 0.2% |
  | 1 hour (not allowed today) | 113 | 904 bytes | 1.4% |
  | 4 hours (not allowed today) | 450 | 3,600 bytes | 5.5% |

- **How the desk gets the video key.** For a metered video the creator's browser puts a second copy of the video key in
  the list, **locked to the desk's public key**. The list is public, but only the desk can open that copy. A third copy is
  locked to the creator's own reading key, so the creator, and the desk after losing its database, can always get the
  key back from the public files (section 5.5). If the post also belongs to a plan, the key is wrapped under the period
  key too (section 2.3). A post that is **metered only** has no plan and no period key: its list carries just the desk's
  copy and the creator's. Whoever holds the desk's secret key can open every metered video that names that desk,
  including past ones, so the desk's key is as sensitive as a period key (section 6).
- **The same scrambled file serves subscribers.** A subscriber gets the whole video key (inside the period key, section
  2.3) and so can open every step. A pay-as-you-watch viewer gets one step key at a time. One file, two ways in, no
  second copy to store.
- **A leaked step key opens 32 seconds.** A leaked period key opens a whole month of posts. Metering therefore also
  limits what a leak costs.
- **Buying the whole video at once** is a request for the video key itself at the whole-video price, checked against its
  check value. No tree of keys is needed.
- **The list gains a second small block for a metered video:** the price a minute, the segments per step, the one desk
  to ask, the channel contract, the desk-locked and creator-locked copies of the video key, and the check values.
  It is named by the signed post, so a desk cannot change the price.
- **Seeking.** A jump to minute 7 pays for the steps fetched there. The total counts steps bought, not play position.
  The desk remembers which steps a channel has bought, per video (19 bits for a 10-minute video), under the channel's
  one running total, so rewatching in the same channel does not pay twice and many videos of one creator share one
  total.

### 4.5 Session keys: the wallet does not need a new part

Signing a voucher every 32 seconds by passkey is impossible; nobody taps their phone every half minute. The usual fix is a
**session key**: a second key allowed to spend a limited amount for a limited time. The wallet in use today (a Kernel
account with a passkey root and no extra module) cannot do that without installing a module, which needs a signed
install and a vetted module (not vendored, not read).

The design needs none. The money is **already set aside inside the channel**, so the throwaway key can only ever sign
for money that is in that channel, for that creator, never above the cap. That *is* the bound a session key would give.

- The throwaway key lives in the browser's memory and is gone with the page. Stolen by hostile script on the page, it
  can sign away at most what is left in that one channel, to the creator the channel names, and no more.
- It is a different key from the account's key and is never used for anything else.
- A person with an ordinary wallet (not a passkey wallet) works the same way: "approve and open" is a normal transaction.
- **Agents.** The agent wallet can only transfer to listed addresses inside a grant; it cannot approve or open a
  channel. An agent that must watch metered content could pay a flat price for a whole video to the creator's listed
  address (about 1.9 million gas a payment, from PQ-AGENT-WALLET.md), which only makes sense for whole videos or
  months, not steps. Or a project holds a subscription, or a channel, in its own account. Not designed here.

### 4.6 x402, MPP sessions, and our own channel

What the standards are, as far as we understand them, and what is **not verified** (section 9). This is the table that
matters if we ever let outside software pay us, or let our players pay outside creators.

| | x402 (HTTP 402) | MPP session | Our own channel | Our subscription |
|---|---|---|---|---|
| Shape | The server answers "402, pay this", the client signs a stablecoin payment and retries; a facilitator verifies and settles | A cap authorised up front, running signed totals, one settlement, the rest refunded | The same shape as the MPP session, with a contract we write | An allowance pulled once a period |
| Chain payments in a 10-minute, 32-second-step watch | Probably one per payment if each settles alone: 19 (not verified; later forms may batch) | 2 | 2 | 0 for the watch (one a month) |
| Needs a third party | A facilitator | Probably, to settle | No | No |
| Refund of the unused part | Not applicable (pay per request) | Yes | Yes | No |
| Works with our passkey wallet as built | Not checked | Not checked | Yes, by the "open" tap | Yes, by an allowance |
| Fit for 4 to 32 second steps | Poor if each settles alone (see the cost table) | Good | Good | Not the right shape |
| Best use for us | **A one-off buy**: an outside program or agent pays a flat price for a video or a month | A shape to copy | **The default for watching** | **The default for belonging** |

Recommendation: **build our own channel**, shaped like the session model so that a standard front door can be put on it
later. The key desk can answer an outside request with "402: this price, or open a channel here". That door is later
and is a decision (7.20).

### 4.7 The numbers

All from `scripts/storage-pay-model.mjs`. The chain transaction costs below are **assumptions** (no chain is chosen) and
could be far off in either direction. The point is the shape: the channel's cost does not grow with the length of a watch.

Ways to settle one 10-minute watch at $0.01 a minute (revenue $0.10):

| Way to settle | Chain transactions | If a transaction costs $0.001 | $0.01 | $0.05 |
|---|---|---|---|---|
| **A channel: open once, collect once** | 2 | $0.002 (2%) | $0.020 (20%) | $0.100 (100%) |
| One chain payment per 32 s step | 19 | $0.019 (19%) | $0.190 (190%) | $0.950 (950%) |
| One chain payment per 4 s segment | 150 | $0.150 (150%) | $1.500 (1,500%) | $7.500 (7,500%) |

The channel's two transactions as a share of what a 10-minute watch pays:

| Price a minute | Revenue of a watch | At $0.001 a transaction | $0.01 | $0.05 |
|---|---|---|---|---|
| $0.002 | $0.020 | 10% | 100% | 500% |
| $0.010 | $0.100 | 2% | 20% | 100% |
| $0.050 | $0.500 | 0.4% | 4% | 20% |

What this says in words: a channel is only worth it when a transaction costs well under a cent, or when the price is high
enough that two transactions are a small share. On a real network with expensive transactions, **a single watch
under about ten cents does not pay for its own settlement**. Two remedies, neither modelled: a viewer keeps one
channel open across many videos and many creators' desks never need a second open, or the creator's desk collects many
channels in one transaction. Fees are a decision for later (7.5 for Creaton's fee, 7.24 for real money).

### 4.8 Per megabyte instead of per second

The same voucher could count bytes instead of seconds: the desk knows each step's bytes from the signed index. Effect:
higher sizes cost more.

| Size | Mbit/s (ladder, H.264, 30 fps) | MB a minute | MB in a 32 s step | A minute at $0.10 a GB | At $0.50 a GB |
|---|---|---|---|---|---|
| 360 lines | 0.9 | 7.1 | 3.8 | $0.0007 | $0.0036 |
| 720 lines | 2.7 | 20.3 | 10.8 | $0.0020 | $0.0101 |
| 1080 lines | 5.0 | 37.5 | 20.0 | $0.0037 | $0.0187 |
| 2160 lines | 14.2 | 106.1 | 56.6 | $0.0106 | $0.0531 |

Not recommended, for three reasons. (1) **Nobody is paid for bandwidth today**: operators are paid to keep files, and
CREATE-STAKING.md says viewers never pay per view of public video. Per-megabyte pricing only makes sense if the money goes to whoever
serves the bytes, and we have no way to prove who served a byte (the storage network says so itself). (2) A creator
cannot reason about a price per gigabyte. (3) It punishes viewers for choosing quality. If you want it later, the voucher
and the desk do not change; only the price rule does.

### 4.9 Metered keys and the operator network (a problem you need to know about)

You asked that operators hold the keys. For subscriptions that works cleanly: "has this reading key paid for this
month?" is one fact, and once true it stays true. **Pay as you watch is different. It needs a count.** The desk's rule
(section 4.2) compares the viewer's running total with the price of *every step the channel has bought*. With several
independent operators, each one knows only the steps it was asked for.

A viewer can exploit that. Each step needs 5 of the 9 pieces. The viewer asks a different set of 5 operators for each
step, in rotation, and sends every operator the **same** total. Each operator sees only a few steps and thinks the total
covers them. Nobody sees the whole count. The script simulates the best rotation (model: each operator only checks its
own view; the viewer has paid for 10 steps):

| Group | Steps the viewer gets for 10 steps' price | Times what was paid |
|---|---|---|
| 3 of 5 | 16 | 1.60x |
| **5 of 9** | **18** | **1.80x** |
| 7 of 13 | 18 | 1.80x |
| 9 of 17 | 18 | 1.80x |

It is always about n divided by t. The channel's contract settles at the highest total only, so the unpaid steps are never
collected. The viewer pays about 55% of the price, at no risk. This is the same two-independent-desks mistake of section
4.2, with nine desks. The options:

| Option | What it costs |
|---|---|
| **A. One key desk per channel** (Creaton's or the creator's) | Not threshold: one party sees the step count and can read the video key of every metered video that names it. Simple and correct. **Recommended for the first metered release.** |
| B. A small committee fixed at open, all of whom must answer (3 of 3) | Every member sees every step, so the count is right. But one down member blocks the viewer, and "all three agree" is a weaker collusion bar than 5 of 9. |
| C. The chain keeps the count | One transaction per step. See the settlement table: far too dear. |
| D. A day pass as a short subscription period | A key group per day per plan: five transactions and a key fee a day. Too dear for now. |

**Recommendation: option A, and say plainly that metered keys are not on the operator network.** Operators can hold the
keys for subscriptions, and the metered desk can be Creaton's or the creator's. Decision 7.21.

---

## 5. What this changes: operators, contracts, code

Honest list. **Only the parts listed at the end of section 8 are built; everything else here is not.**

### 5.1 Operators and the storage network

- **Nothing changes for storage.** Operators hold scrambled files, prove chunks of them and are paid as before. A deal,
  a proof and the contract's chunk check see only bytes. `StorageNetwork.sol`, `CreateStake.sol` and `SlashPayout.sol`
  are unchanged. Operators **cannot read** what they hold. Takedown by file hash still works (the hash is of the stored
  bytes). Slashing an operator for *serving* a denied file is already not built.
- **A new job for the same program, switched on by a flag:** the key job (section 3.6). It keeps a small store of pieces,
  answers release requests, posts one proof of holding per seat per month, watches complaints addressed to it and answers
  them on the chain. It is bounded and backs off, as the storage job is.
- Operators are **not** paid for bandwidth, and do **not** serve step keys (section 4.9).

### 5.2 Contracts (all new, none in the pot or the storage network)

- **The subscription contract.** Plans (price, period, who is paid, the plan's lookback, the keys' source for each
  month, optional dealer address). `subscribe` pulls one price and records the person's **reading key** (both halves)
  and a bit for each paid month. `renew` can be called by anyone, only in the last three days of a period, **only if the
  next month's keys are ready**, and pulls exactly one price, never more than the allowance. `cancel` stops renewals. A
  share of each month's money goes to the key network for that month's group (decision 7.13); the rest accrues and is
  paid out in batches (a pot only accepts payments of at least $1, and each costs gas). Events let operators and the page
  read everything from the chain. Tests would include the same "guards broken on purpose" and fuzzing the repository
  already does: never more than one price a period, never above the allowance, cancel stops pulls, "paid" never goes
  from yes to no.
- **The key network contract (`KeyNetwork.sol`).** A new contract built on the pattern of `StorageNetwork`. It makes its
  own stake. Its rules:
  - **Join.** An operator stakes and registers a **share key** (a point on the chain's own curve; the contract checks it
    is a valid point). It may hold at most a fixed number of seats at once, and its stake must cover the penalties of
    every seat it holds, as in storage.
  - **Open a key deal.** The plan's owner or its dealer picks a shape (5 of 9, 3 of 5 on the test network, 7 of 13),
    pays the flat fee, and the contract **draws the group**: nine distinct operators, each equally likely, whose stake
    covers one more seat. **The draw is new code, not the storage contract's seed.** `StorageNetwork._seed` is one hash
    per period that only picks which chunk a seat must prove; operators there take seats themselves. Here the contract
    needs a list of key operators it can count and pick from (a registry where leaving swaps the last entry into the
    gap), a way to pick without repeats, and a rule for an eligible pick that has no room (about 1.5 picks a seat, in
    the gas figure). It is counted in the size and gas estimates below. **The opener can grind the draw by timing**: the seed
    is a function of the block, so they can run it on their own computer first and send the transaction when it gives
    the group they want. Before real money the draw needs the opener to commit first and use a block hash that comes
    later (with the fee kept if they do not go on), or an outside source of randomness. Which one is not chosen; the
    test network uses the simple seed and says so. Then, within a window, the creator **posts** the split file's hash.
  - **Prove holding.** Anyone may open a **proof window** for a deal once a month (the first one, with the deal). Opening
    it fixes a fresh challenge from a later block hash, and each seat posts its proof, bound to that challenge, the deal,
    its seat and its own address (section 3.4), within the window (a day is the suggestion). A proof made before the window
    opened cannot match. The **first** proofs make the month **ready** when 7 of 9 are in (the shape's "needed plus two").
    Each proof pays the seat that month's price less the pot's part. **A first-window miss is not slashed**: the seat is
    unpaid and freed. **A miss by a seat that has proved before** is slashed its penalty, **paid through the pot's payout
    path with a part to whoever calls it, never to the creator**, and the seat is freed (section 3.2 says why).
  - **Wrong piece, refusal, bad deal.** As in section 3.4. Only seats that have proved holding can be slashed for a wrong
    piece. A refusal starts a clock on a seat for one reader and one month, once.
  - **End.** A deal lasts from the day it opens until three months after its month (decision 7.14). Its seats leave at the last proof; stake is free
    again.
  - **The same eviction rule as storage:** an operator whose live stake falls below what its seats set aside is evictable
    from every seat at once, while the stake it asked back is still in its wait and can be slashed.
  - **Size.** My estimate: **900 to 1,150 lines of contract**, against 599 for the storage one: the same skeleton, plus the
    point functions (add, multiply) wrapped for the three checks (a fingerprint check, a proof of the shared secret, a
    proof of holding), the operator registry and the draw (about 100 to 150 lines), the proof windows, and the three
    complaint paths, minus the chunk-tree proof code. Tests about twice that, with
    fuzzing and invariants (the storage pair has 67 tests, the stake 39).
  - **Not decided:** the penalty sizes, the window, the fee floor and the share, how often the proof is due. Stated as
    assumptions where they appear.
- **The point functions.** The checks need a chain with built-in functions for adding and multiplying points on one
  particular curve (the one Ethereum has built in; most chains that copy it do). **Not checked for the chain Creaton
  picks.** If it lacks them, the alternatives are a much more expensive in-contract implementation or checking complaints off
  the chain (which loses "provable"). Decision 7.17. That curve's security level is also a question (section 9).
- **The channel contract**, small, built the same way: open (pulls the cap, names the
  voucher key and the creator, which is fixed for good), collect (checks the voucher's signature against the digest in
  section 4.2; only a total above `claimed` pays, and only the difference, never above the cap), close, and a viewer's exit with a
  wait. Channel ids come from a counter and are never reused. It has the same batched payout. It could live in the
  same contract file as the subscription one; I recommend one contract with two ways to pay so the payout code is written
  and reviewed once.
- **The pot is unchanged.** `Treasury.addRevenue` is the way money from a project's plan reaches its pot (minimum $1).
- **Not chosen:** which real stablecoin, which chain, who sponsors transaction fees on a real network.
- **A review, then an outside review of the crypto and the contract, then an audit,** is needed before any real money,
  as for the other money contracts. The new crypto is the part to give to an outside reviewer.

### 5.3 The Rust server

- The server's pack check passes a pack whose `mdat` payloads are scrambled and whose boxes are intact. That was
  checked by reading the code, not by running a sealed upload.
- The server accepts a post that names a list by its type (`imeta.rs`); it does not appear to read the list. A sealed list
  (`version: 2`) and the new plan tag need one real run against the server before this is relied on. **Not tried.**
- No new HTTP endpoint is needed for the server. The operators' answers and the split files are served by the
  operators' own programs and the community server's ordinary file path.

### 5.4 Shared code (`packages/creaton-core`)

New (sealing and opening, the **key desk socket** with the hand desk, the box desk's reading side, the key box file and
the "earlier months" file are built, see the end of section 8; the rest of this list is not): the **key-splitting scheme** (split, commitments, sealing a piece, release, combining, the proofs), the plan record,
the voucher format, the reading key, and **the key operators' own announcement** (its own format and version, section
3.6). Changed: the list's rules (`video-list.ts`), where a segment is made (`video-build.ts`), and the player's step
(`video-session.ts`). **Not changed: the storage announcement** (`receive-announcement.ts`). Its format has exactly nine
parts and a single accepted version, so adding to it would make every old reader refuse it; the key job therefore gets a
separate document, on its own event kind or tag so that it does not replace the storage one, with its own parser and tests.
Browser key storage: keys in the browser's own key store where possible, held for as long as the person is signed in;
another device uses the locked backup.

**Where a creator's keys come from (a design, no longer an open question).** The repository already has an account root:
`passkey-identity.ts` derives the Nostr secret key from the passkey (`deriveNostrSecretKey`) and
holds it in memory while signed in. Derive **every key this note needs from that root, one separate label for each purpose** (HKDF, section 2.3):
the plan secret (one per plan, which gives the window secrets and period keys of section 2.3), the reading key's two
halves, and the locked backup's key. Different labels keep the uses apart by derivation. Two modes exist and the app must
handle both:

- **PRF mode** (the key is derived from the passkey at each sign-in and kept in memory until sign-out). The creator's app
  can work out any period key while signed in, without a further tap per post. After sign-out nothing is kept to leak.
- **Unlock mode** (platforms without PRF: the passkey only unlocks the browser's own stored identity key). The root is
  that stored key, so it is as safe, and as losable, as the account itself; a second device has it only if the person
  restores the account there. **Open:** what a creator on a second device in unlock mode can do without the account's
  recovery key (probably: nothing, until it is restored). Decision 7.17.

A keeper never receives the root, only window secrets (section 3.7). A leak of the account key also leaks the creator's keys
and reading access (section 6.3); that was already true of signing posts.

<details><summary>Technical details: the curves and libraries</summary>

The reading key's two halves are a curve-25519 key (for the test desk's box) and a point on the first group of the BN254
curve (for the operators' sealed pieces; the pieces' checks need the add and multiply functions Ethereum added for that
curve in its Istanbul upgrade). Support for the curve-25519 function in the browser's own crypto was not checked; the
library we already ship (`@noble/curves`, which has both curves) is the fallback.

</details>

### 5.5 The programs

- **The operator program, key job** (section 3.6). Holds the share key and the pieces. Answers requests with the rules of
  section 3.3. Posts proofs. Answers complaints on the chain. Backs up its piece file.
- **The creator's side** (inside the app): splits and seals, posts, collects the "I hold it" confirmations, shows
  "keys ready through March", warns when a group is short, tops up. Optionally run by a keeper that holds one three-month
  window secret at a time.
- **The test desk** (box desk, section 3.9) and the **metered desk** (section 4.2): one program, one key of its own.
  Neither is on the operator network. The desk never sees video.

**The metered desk is not stateless, and its database cannot be rebuilt from the public files and the chain alone.** It
holds irreplaceable secrets and uncollected money:

- *The desk's secret key and its record of steps bought.* The key can be recovered from a backup. The record of steps
  bought, and the highest total per channel, are state: lose them and a viewer could be given steps twice, or refused.
  They must live in a replicated store, not on one disk.
- *Vouchers not yet collected.* These are on neither the chain nor the public files. An uncollected voucher is lost when
  the exit wait ends (section 4.2, step 6). So: **collect on a schedule (at least every few hours) and the moment an
  exit is announced on the chain**, keep each voucher in the replicated store until its collection is confirmed, and
  alarm if a channel's exit wait is within a quarter of its length and a voucher is waiting.

Requirements before any real money: a backup of the desk key, a replicated store for its record, a collection schedule
with a test that kills the desk and restarts it from the store. (The test-network box desk needs none of this.)

### 5.6 The app

A plan form for the creator (price, lookback, group shape), subscribe and cancel screens, "Paid until", a lock on private
posts, "keys ready through March" and "top up" on the creator's side, a cap prompt and a running total for metered
watching. All copy in a copy module in plain words ("month", "key", "cap", "group of nine servers"). The app's own copy
rules apply: no citations, no protocol terms in the main text.

### 5.7 Moderation and the vision documents

No VISION document mentions paid or private content. Three things are in tension with them, and the owner should decide
each (decision 7.8):

1. **VISION.md, "Encryption".** It says there is one model: server-managed encryption that "covers every channel, every
   DM, every event", so "eDiscovery works on everything", with end-to-end only as a future idea for DMs. Sealed video is
   a **second model**, and with the operator network it is stronger than with a single keeper: **Creaton holds no key**,
   so Creaton's servers and Creaton itself cannot read the stored bytes. The promise that eDiscovery works on everything
   **does not hold** for sealed video. What stays discoverable: the post, the list, the hashes, the price, who is paid
   up (on the chain). What does not: the frames, unless someone with a key opens them. What replaces eDiscovery for those
   bytes: a report that carries the key if the reporter chooses to give it, takedown by file hash, and the creator
   holding the key. (On the test desk Creaton *can* read, and says so.) Recommended: allow sealed video as a **narrow
   exception** (the video bytes of a post the creator chose to seal; text, price, poster and audit records stay as they
   are) and make VISION.md say so. This note does not edit VISION.md.
2. **Moderation by reading** (`VISION_MODERATION.md`: the owners of a room see reports and decide). They cannot see the
   frames of a sealed video.
3. **The platform-safety duty** in the same document: the party hosting content carries the accountability for illegal
   content. Creaton hosts the bytes and now **cannot** open them. It can still remove them by hash. Whether "can remove,
   cannot see" meets the duty is a question for the person who knows the law, and you said not to worry about that; it
   stays a flagged unknown.

### 5.8 What this does for CREATE and for Creaton's income

**Answer: it leaves the tie between CREATE and storage use as it is. The key network adds a second use-linked income line to
the pot, but on these numbers it is a small one. Its larger effect on CREATE is the stake it locks.**

- CREATE-STAKING.md section 8.2 ties CREATE to use because fees go to Creaton's pot. The key network takes the same kind
  of cut of operator pay as storage does (`feeBps` to the pot through `Treasury.addRevenue`, minimum $1, so small amounts
  are batched; the deploy script's default is 10%). The pot's part is 10% of what operators are paid, so it is small when
  the operators' share is small (model; $5 plan, 2% share, $0.05 seat fee for 9 seats held 7 months):

| Plan size (subscribers) | Plan revenue a month at $5 | Operators' share (2%) | Pot's part of it (10%) | Pot's part of the flat seat fees | Pot income from this plan a month | As a share of plan revenue |
|---|---|---|---|---|---|---|
| 10 | $50 | $1.00 | $0.10 | $0.315 | $0.42 | 0.8% |
| 100 | $500 | $10.00 | $1.00 | $0.315 | $1.31 | 0.3% |
| 1,000 | $5,000 | $100.00 | $10.00 | $0.315 | $10.31 | 0.2% |

  Per $100,000 of private plan revenue a month, the pot gets about **$200 a month** from the share (0.2% of revenue), plus about
  $0.32 for each plan-month from the flat seat fees. **Honestly: the key network adds little to the pot.** The reason to
  want it is not the fee.
- **CREATE locked as key stake is the larger effect.** At the launch rule of at least 50 key operators (decision 7.16), the
  stake locked is 50 times the stake per operator, which is not set. Trial figures (model):

| Stake per operator | Locked by 50 operators | Private plan revenue a month whose 2% share would carry that stake |
|---|---|---|
| $500 | $25,000 | $12,500 |
| $2,000 | $100,000 | $50,000 |
| $10,000 | $500,000 | $250,000 |

  The last column matters: a stake only makes sense for operators if the plans they hold keys for pay enough to cover the
  cost of locking it. Stake much above that is unlikely to be posted. (This is not a deterrent against collusion: section
  3.5.)
- **Sealed and metered video do not add storage deals per video.** A sealed video is the same files at the same sizes
  (counter mode keeps lengths). The new storage deals are the "earlier months" file at most (two transactions a month)
  and the split file (one file of about 1 KiB).
- **What a month's key costs the creator** (model, assumptions; 9 seats held 7 months, dealt three months ahead): $0.63 at
  $0.01 a seat a month, $3.15 at $0.05, $15.75 at $0.25. As a share of a 100-subscriber plan at $5 ($500 a month) that is
  0.1%, 0.6% and 3.1%.
  The creator also sends five transactions a month: the "earlier months" file's deal (two) and the key deal (three);
  0.1% of a 10-subscriber $50 plan at $0.01 a transaction, and 0.5% at $0.05.

| Plan size (subscribers) | Plan revenue a month at $5 | 5 transactions at $0.001 | 5 at $0.01 | 5 at $0.05 |
|---|---|---|---|---|
| 10 | $50 | $0.005 (0.0%) | $0.050 (0.1%) | $0.250 (0.5%) |
| 100 | $500 | $0.005 (0.0%) | $0.050 (0.0%) | $0.250 (0.1%) |
| 1,000 | $5,000 | $0.005 (0.0%) | $0.050 (0.0%) | $0.250 (0.0%) |

- **The optional creator fee is a policy choice, not use-linked income.** It is a Creaton fee on payouts from plans and
  channels, paid into Creaton's pot by the same path as storage fees. It is a tax on subscriptions, not a charge for using
  the network, and it works against free-to-grow. It would be the first fee that scales with creators' earnings rather than
  with storage. What it could bring, as an illustration at the assumed $5 plan (script):

| Plan size (subscribers) | At 2% | At 5% | At 10% |
|---|---|---|---|
| 10 | $1.00 | $2.50 | $5.00 |
| 100 | $10.00 | $25.00 | $50.00 |
| 1,000 | $100.00 | $250.00 | $500.00 |

- **The cost to Creaton.** The operator network is paid by creators (the key service's share of plan revenue), so it
  costs Creaton **no running service**. The test desk and the metered desk are running services. The only figure we have
  for the metered desk is its CPU for checking vouchers: about 0.4 of a core at 10,000 viewers watching at once
  (measured, pure-JS library), about $12 a month at a made-up $30 a core. Backups and the replicated store are **not
  priced.**
- So the choice in decision 7.5 is between three honest options: no fee, a small fee that pays a little into the pot, or
  a larger fee that is a real line of income and starts to look like the pot being funded by creators' subscribers,
  which is the funding question the counsel flag already covers.

---

## 6. Risks, and what cannot be prevented

### 6.1 Cannot be prevented (the screens must say so plainly)

1. **Recording the screen** of what a paying viewer sees.
2. **Passing on a key.** One period key opens that month, and through the "earlier months" file, earlier months the plan
   allows. So the back-catalogue setting is also a leak setting: "all" means one leaked latest key opens the whole
   library.
3. **Re-serving decrypted segments** to others.
4. **Five of nine operators of a group trading pieces.** Not provable, not preventable (section 3.5). It opens one month
   of one creator, plus the earlier months its file holds.
5. **The test desk reads everything on the test network**, and the metered desk's secret key opens the video key of
   **every metered video that names the desk, past ones too**, because the locked copy sits in a public list. Rotating the
   desk key protects only videos sealed afterwards.
6. **What size and timing reveal.** Only the frame data is scrambled. The box that describes each frame stays readable, and it holds, for
   every picture frame and every sound packet, its length, its size in bytes and whether it starts a new picture. So
   the whole sequence of sizes is public, along with the segment sizes, duration, codec and the poster. Two known
   weaknesses follow (neither tested here). A video can be recognised by its pattern of frame sizes if someone holds a
   copy to compare with. And variable-bit-rate sound (the sound pack is Opus, or AAC) has been shown elsewhere to let
   packet sizes leak something of what is said. A constant-bit-rate or padded sound pack would reduce that at a cost in
   size; it is **not designed and not in v1.** The honest claim is "private from casual viewers, not from someone who
   studies sizes", and that line goes on the screens (section 2.1).
7. **Who subscribes to whom**, and who opened a channel for whom: public on the chain in v1 (decision 7.6). The operators
   of a group learn **when** a reader's key was asked for a month, and the group together sees every reader that month.
   The metered desk learns when someone watches.
8. **Time is counted in keys fetched, not seconds watched.**
9. **A future quantum computer.** The scheme's locks (the sealed pieces in a public split file, the reader's reading key,
   and the fingerprint of each month's key) all rest on the discrete-logarithm problem on one curve. Someone who records
   today's public split files and the stored sealed video could open them later if that problem is ever broken. Choosing
   Hiding the fingerprint (the second way of checking pieces in 3.2) would not help, because the sealed pieces would still
   be exposed, so it does not rescue this on its own. Creaton's agent wallet was built to resist this (PQ-AGENT-WALLET.md); this design is **not**.
   A post-quantum way of sealing the pieces is a later piece of work, **not designed here**, and the page must not claim
   long-term secrecy.

### 6.2 Can be limited, and how

- After cancel, no new key reaches the person. This is **enforced by the operators' threshold, not by the key alone**: the
  keys of different months are independent of each other (maths), but a month's key is only handed to someone the chain
  shows paid because five of nine operators read the chain and agree to. Five that agree to cheat can open it (section
  3.5). On the test desk it is one program's policy.
- A server cannot slip in other bytes (the hash is checked **before** anything is unscrambled), nor change the key settings
  (the signed post names the list).
- A viewer's loss to a bad desk, or to a creator who seals noise, is about one step's price, because the player checks
  each step key against the list's check value and checks that the step is well formed video before it signs the next
  voucher, and stops at the first failure (section 4.4). It does not cover a creator who seals a different real video. A stolen throwaway key can spend at most what is left in one
  channel.
- A creator cannot take more than one price a period from a subscriber, because the contract pulls it, and cannot sell a
  month whose keys are not ready.
- A wrong or refused release is slashed on the chain (section 3.4). A creator cannot frame an operator (section 3.2).

### 6.3 Risks, in order of how much they could hurt

| Risk | Why it matters | What reduces it |
|---|---|---|
| **A small operator pool at launch** | With 20 operators a third in one hand captures 10% of groups (section 3.5). | A launch rule: at least 50 operators from at least 15 owners before real money; 3 of 5 and play money until then. |
| **Operators trading pieces** | Not provable, and stake does not deter it (section 3.5). One captured group is one month of one creator, plus the earlier months its file holds. | Small random groups, new every month, short holding, pool width, the look-back setting, the page's honest wording. |
| **The first desk reads every key** | Test only. | Play money only, the page says so, switch plans to operators before real money. |
| **New crypto and a new contract** | The point arithmetic, three kinds of proof and a new slashing contract are new code that moves money. | The script's checks as the seed of tests, guards broken on purpose, fuzzing, a review, then an **outside** review, then an audit. Separate stake so a bug cannot reach storage (section 3.6). |
| **The chain lacks the point functions** | The "provable" claims need them (section 5.2). | Check the chain before building the contract. |
| **Economics of operators** | The fee needs a floor over the proof's transaction cost and a share that pays for the cost of capital on the stake the provable penalties need (section 3.5). | Decision 7.13; test on the test network. |
| **A group falls below five** | New readers cannot get the month (section 3.7). | Seven to confirm, a top-up path, a keeper, "earlier months" files, backups, no renewal without ready keys. |
| **Lost pieces from disk loss** | A missed proof is slashed. | Operators back up their piece file; the program warns. |
| **Not post-quantum** | Section 6.1.9. | Say so; a later design. |
| Sizes of frames and sound packets are public | Section 6.1.6. | Say it on the screens; a padded sound pack later. |
| New money contracts | Pull payments and channels are new code that moves money. | Fuzzing, guards broken on purpose, a review, then an audit, before real money. |
| Moderation of content nobody can read | See 5.7. | Report-with-key, hash takedown, decision 7.8. |
| A failed renewal cuts access at the boundary | A person who is short by a cent loses access. | A clear "top up and renew" line; no grace period in v1, because a key given cannot be taken back. |
| Small payments do not pay their own settlement | Section 4.7. | One channel per many watches, collect in batches, a higher minimum price. |
| Free to watch is the growth engine | A paywall by default would hurt it. | Off by default, per post, with a free preview. |
| Account key leak also leaks reading access and the creator's month keys | Both come from the account secret. | Key separation by derivation only; fine for now. |
| Plain MP4 posts cannot be sealed | The "original MP4" path has no segments. | v1 covers prepared videos only. |
| Revenue of Creaton's own premium going to its pot | The same funding-review question CREATE-STAKING.md section 5 marks as COUNSEL, at a larger scale. | You said not to worry about counsel; it stays a flagged unknown. |
| Gas and cost of pulling 100,000 renewals, and of the key network's calls | Not measured; the gas table is a model. | Batching; measure on a local chain first. |

---

## 7. The decisions you must take

Each has my recommended answer. **Answered already, and so not listed:** who holds the keys (staked operators holding
pieces, possibly the storage operators), and with it the hand-picked 2-of-3 and the creator-or-Creaton keeper as the end
state. 7.1 to 7.10 are about private content and subscriptions; 7.11 to 7.18 about the operator network; 7.19 to 7.24
about pay as you watch. **You asked to be told first, so nothing in 7.19 to 7.24 is started until you answer.**

1. **Start the sealed-video slice now (no money, no contract)?** Recommended: **yes.** It changes no money and no deployed
   contract, and the list gains a version. **One thing this answer also decides:** step 1 seals every video in 32-second
   steps with a key for each step and a check value for each (section 4.4). That makes the byte layout of a sealed video
   the layout pay-as-you-watch needs, so **step 1 commits decision 7.22 (32 seconds, 8 segments) and the idea in 7.19**,
   though it builds no desk, price, voucher or channel. The cost of including it is small (a key derivation per step and
   152 bytes of check values per ten minutes). The alternative is step 1 **without** step keys: simpler, but a video sealed
   that way can never be metered; metering it later means sealing again (new bytes, new hashes, new deals and a new
   post). Recommended: include the step keys. Say no here if you may never want pay as you watch.
2. **What a new subscriber sees from before they joined.** Options: everything, the last N months, only from now.
   Recommended default: **the last 12 months**; the creator may change it. Everything is the biggest leak risk, and it is
   also the blast radius of a captured group (section 3.5).
3. **Period and joining price.** Recommended: **a month**, one billing day for everyone on a plan. **A joiner pays a full
   period whenever the plan's look-back is above zero** (the default is 12 months), and the days left only on a plan set to
   "only from now" (rounded up to whole days; small contract arithmetic). **The cost, stated:** with days-left pricing, someone
   joining on the last day of a month would pay a few cents for up to 12 months of back catalogue, and the one-month key can
   be passed on. A full period on joining keeps the back catalogue worth about one month's price. A creator may choose a
   week. Alternative: sell the back catalogue as its own one-off price (not designed).
4. **Who runs the first desk, on the test network.** Recommended: **a box desk run by Creaton**, labelled on the page as
   "Creaton can read test keys", replaced by the operator network (7.11 onward) before any real money; a creator may run
   their own. Alternative: **only the hand desk** until the operator network is built (nothing for Creaton to read, but no
   subscriptions to try until the operator track is done: about 18 weeks with two engineers, about 26 with one).
5. **Where subscription money goes, and the fee.** Recommended: **to a project's pot for a project**, and straight to a
   person's address for a person. Creaton's fee: not set; choose before real money. On the play network: none. The
   options and a price table are in 5.8: no fee, a small fee (for example 2%, $10 a month on a 100-person plan at $5),
   or a larger one (5% is $25 on that plan). Any fee goes into Creaton's pot by the same path as storage fees. **A fee on
   creators' payouts is a policy choice, not income tied to using the network**, and it works against free-to-grow. It is
   **separate from the key service's share** (7.13), which pays the pot only a small part (5.8).
6. **Is it acceptable that who subscribes to whom is public on the chain?** Recommended: **yes on the test network**,
   with a line telling people; revisit before real money.
7. **What Creaton's own premium sells**, and whether its revenue goes to Creaton's pot. The mechanism is the same plan,
   with Creaton as the creator and dealer. Recommended: **decide the product later**; build only the mechanism.
8. **Moderation of sealed content, and VISION.md's one-model statement.** With the operator network Creaton holds no key,
   so it cannot read sealed video and cannot be asked to. Recommended: (a) allow sealed video as **a narrow exception to
   VISION.md's "Encryption" paragraph** (the video bytes of a post the creator chose to seal) and update VISION.md to say
   so; (b) moderation by **report-with-key, takedown by hash, and the creator holding the key**; (c) **no break-glass piece
   for Creaton**, because it would be the backdoor you asked to avoid. The test desk is the one place Creaton can read.
   Whether "can remove, cannot see" meets the platform-safety duty is left as a flagged unknown.
9. **Allowance pull, or a session-key module on the wallet first.** Recommended: **allowance pull** (works with the wallet
   as built; a person can also set the allowance to zero).
10. **Scope of v1.** Recommended: **prepared (stored) videos only.** Private pictures and text later; original MP4s never.
11. **The group shape.** Recommended: **5 of 9** as the standard, **3 of 5** on the test network, and **7 of 13** offered to
    a creator who marks a plan high-value. Reason: 5 of 9 leaves a 1-in-30,100 chance that fewer than 5 answer when each
    operator is down 5% of the time, and captures 1 group in 2,843 against a tenth of a 100-operator pool (section 3.5).
    A wider group costs more seats and more reader work (104 ms at 9 of 17, measured).
12. **One stake or two.** Recommended: **separate key stake for the first release** (zero change to the reviewed
    contracts; no cascade between a key slash and storage evictions; a different minimum), the same operators and program.
    Revisit sharing once the key contract has been reviewed and run, if operators say the double lock-up is too much; section
    3.4 lists what sharing would change (150 to 250 lines in reviewed code).
13. **Who pays key operators, and how much.** Recommended: **a flat floor that covers each operator's own proof
    transaction, paid when the key deal opens (about 9 seats times $0.05 times 7 months, $3.15, at an assumed fee), plus a
    share of the month's plan revenue paid when the month ends: start the share at about 2%**, chosen **on operator-pay
    grounds only**: it must cover the proof transactions and the cost of capital on the stake that the provable penalties
    need (a seat of a 100-subscriber $5 plan then earns about $1.11 a month). **It is not chosen to deter an attacker**:
    stake does not deter a group that cheats together, at this or any other rate (section 3.5). Both parts come from the
    plan's own money (the plan keeps a small prepaid balance), so a keeper that deals for the creator needs none of its own.
    A cut of this goes to Creaton's pot like storage's. No automatic refund if a group falls short in the first release;
    revisit with real numbers. Alternative: flat fees only (simpler, and the stake an operator can carry then stays tiny).
14. **How long a month's key is held, how far ahead it is dealt, and what is promised for older months.** Recommended: a
    key is held **from the day its deal opens until three months after its month**, and the app deals **three months ahead**,
    so the hold is **up to seven months** (not four: the lead time counts). The three-months-ahead default is what lets a
    creator be away; the cost is that a group that is never topped up fails more often (5 of 9 at 10% a year lost: 1 in
    12,923 at seven months, against 1 in 182,176 at four; with top-up after 30 days, 1 in 7 million against 1 in 17 million; table in
    3.7). **Your choice:** keep three months ahead (recommended, with the warning and top-up in the app), or deal one month ahead
    (five months held, 1 in 62,806, but a creator away for more than a month has months that are not ready). Older months
    come from the "earlier months" file within the plan's lookback and from each subscriber's own locked backup. The page
    promises "what you could watch stays watchable on your devices"; it does **not** promise that someone who never fetched a
    month's key and left can still fetch it years later. Alternative: pay to keep longer, a year held is far less reliable
    (section 3.7).
15. **Who splits the key when the creator is away.** Recommended: **the app splits three months ahead and warns at two
    left**; an **optional keeper** (Creaton's or the creator's own) may be authorised per plan, holding **one three-month
    window secret at a time**. **What that exposes:** the keeper can open every month of that window, including posts already
    made and months it does not deal, and nothing before or after; a leaked window secret exposes those three months; ending
    a keeper means not handing over the next window (section 3.7). A keeper holding a forward-only chain was rejected,
    because it would open every future month for good. Not in the first slice.
16. **How honest the page is about collusion, and when the operator network may carry real money.** Recommended: the page
    says "private from the public, from any one operator, from Creaton, and from people who stopped paying; not from a
    group that agrees to cheat together" (section 1). Launch rule for real money: **at least 50 key operators from at least
    15 owners, and no owner above 10% of seats** (both assumptions; the second cannot be enforced on a chain, only
    watched).
17. **The reading key, the creator's keys, and the chain's point functions.** Recommended: **derive every key from the
    account's existing identity root with one label each** (the creator's plan secret, and both halves of the reading key:
    one for the test desk and one for operators) and store the reading key's halves at sign-up (design in section 5.4,
    which handles the two sign-in modes the app already has). And **check that the chosen chain has the built-in
    functions for adding and multiplying points on the curve this design uses** **before** building the key network
    contract; if it lacks them, bring the decision back. Still to settle: a creator on a second device in the mode where the
    passkey only unlocks a stored key.
18. **Proof of holding paid per month.** Recommended: **yes**: a seat is paid when it answers a fresh challenge from the
    chain, bound to its deal, seat and address (section 3.4), so a lost piece is provable and a proof cannot be made in
    advance. A first miss is not slashed; only a seat that held a valid piece and lost it is. Alternative: pay a flat term fee and slash only on complaints (cheaper
    in transactions, but a lost piece is only found when a reader needs it, which is when it is too late).
19. **Do we build pay as you watch at all, and when?** Recommended: **yes, second, after subscriptions work on a local
    chain.** Start with the shared-code slice only (voucher format, the key desk checked against a stand-in), then ask you
    again before the contract and the screens.
20. **Our own channel, or lean on x402 or an MPP session for the main path.** Recommended: **our own channel**, shaped like a
    session. Put a one-off "402" door on the desk later for outside programs and agents. We have not read either
    protocol's current specification (section 9).
21. **Who holds metered keys.** Recommended: **a single key desk, Creaton's or the creator's, not the operator network**,
    because independent operators cannot count a viewer's steps and a viewer would get about 1.8 times what they paid for
    (section 4.9). Alternative: a 3-of-3 committee fixed per channel (counts correctly, but one down member blocks the
    viewer); not recommended.
22. **Price by the second or by the megabyte, and the step size.** Recommended: **by the second, steps of 32 seconds (8
    segments).** A viewer loses about a step's price to a bad desk or a creator who seals noise (not to one who seals a
    different real video). Per megabyte only if you decide viewers should pay for bandwidth,
    which also needs a way to pay operators that does not exist.
23. **Which posts can be metered, and who gets the money.** Recommended: **only if the creator turns it on, per post, with a
    free preview**, and the money goes to **the creator (or their project's pot)**. Operators are not paid extra.
24. **Real money.** No stablecoin or chain is chosen. Recommended: **play money only** until counsel, an outside review of
    the new crypto, an audit and a chain choice, in that order, as for the rest of the money path.

---

## 8. Build order and sizes

Sizes are **my estimates for one engineer, not measurements**, and exclude review rounds. Each step is testable without the
next, and the repository's habit applies: break each guard on purpose and see a test fail. The first list (steps 1 to 6)
is the subscription product on the test desk. The second (steps 7 to 11) is the operator network. **Step 7 can start as
soon as step 1 is done and runs in parallel with steps 3 to 6.**

| # | Step | Size | Blocks | Needs your answer |
|---|---|---|---|---|
| 1 | Core only, no chain: sealing and opening a segment, the wrapped video key, the **key desk socket** with the hand desk and the box desk's reading side, the "earlier months" file, the locked backup, list `version: 2`. Tests: round trip; wrong key fails; one changed stored byte fails the hash before any key is used; the pack's hash, tree root and `dealOpening` equal those of the stored bytes (the "operators unchanged" claim as a test); an old reader refuses `version: 2`; a cancelled person's next box has no entry and nothing they hold opens it; step keys derive from the video key and id and each is caught by its check value, a random wrong key included; the counter block is the fixed layout and a second encode of the same source takes a new key; no two locked things share a one-off key | 2 to 2.5 weeks | 2, 3, 7 | 7.1 (includes step keys, so 7.22) |
| 2 | Player: the `unseal` hook, the unsealed path unchanged; a browser proof like `scripts/storage-video-proof.mjs` with a sealed video, a lying server and a wrong key; one real upload to the server to confirm the pack check and the post | 1 week | 5 | |
| 3 | **Test desk** (box desk) on a local chain with a stand-in for the subscription contract: makes period keys, reads who paid, publishes boxes to the community server, the late box and the "earlier months" file. No deals, no replicated store, no recovery record (play money only) | 1.5 weeks | 5 | 7.4 |
| 4 | Subscription contract with tests and fuzzing: reading keys, a bit per paid month, the ready gate, pull payments, batch payout to a pot, the key service's share | 2 weeks, then a review | 5, 9 | 7.3, 7.5, 7.9, 7.13 |
| 5 | App: plan form, subscribe, cancel, "Paid until", lock | 2 weeks | 6 | 7.2, 7.6 |
| 6 | Creaton premium as a plan; then a small public test on the test desk | 1 week | | 7.7 |
| 7 | **Key-splitting scheme in shared code, no chain:** split, commitments, sealed pieces, release, combine, the three proofs, the split file's format, the plan record. The script's checks become real tests, plus the guards: a wrong piece fails; a forged proof fails; **an honest answer from one deal cannot slash in another deal of the same plan and month (a top-up), on another chain or under another key network contract; a sealed piece opens only in its own deal and seat; a holding proof made before its window, or for another deal, seat, operator or chain, is refused (the script also shows the replay and the in-advance proof working with the binding removed, so the tests can fail); a seat that never proved holding is not slashable for a miss and a miss is never paid to the creator**; a reused one-off key is refused; a split with a degree below t - 1 is refused | 2 weeks | 8, 9 | 7.11, 7.17 |
| 8 | **The operators' key job** in the node program, and the creator's splitting and top-up in the app, on a local chain against stand-ins for the subscription and key network contracts: honest and lying operators, a group falling below five, a creator who deals a bad piece (and does not profit by it). Includes the key operators' **own announcement** (its own format, version and event kind or tag, signed by the same chain key; tests that a storage reader still refuses it and a key reader still refuses a storage one, and that publishing it does not replace the storage announcement) | 3 weeks | 10 | |
| 9 | **The key network contract** (`KeyNetwork.sol`): join, draw, open, post, the operator registry and the draw (no repeats, ineligible picks, the opener's timing), proof windows with a fresh challenge, proofs of holding, ready, wrong piece, refusal, bad deal, the miss rule, eviction, fees; unit, fuzz and invariant tests; each guard broken on purpose; then internal review rounds | 6 to 7 weeks, then a review (the storage one had four rounds) and **an outside review of the crypto and the contract** | 10 | 7.12, 7.13, 7.17, 7.18 |
| 10 | The watcher job (files misses, answers refusals, clears seats), the creator's "keys ready" and "top up" screens, the optional keeper (one three-month window secret at a time) | 2 weeks | 11 | 7.15 |
| 11 | A public test with outside operators, then the launch rule (7.16) before real money | 2 weeks plus the pool's own time | | 7.16 |
| **Stop and ask** | **Pay as you watch starts here, only after your answers to 7.19 to 7.24** | | | 7.19 to 7.24 |
| 12 | Core only: the voucher format and digest, the desk's release rule and its record of steps bought, the desk-locked copy of the video key, a metered-only post, checked against a stand-in channel. Tests: one step's total buys one key; an equal total only re-opens a step already bought; a lower total and a total over the cap are refused; a total that covers two steps may fetch both; the whole video costs exactly the cap and the last step is payable; a wrong step key is caught before the next voucher is signed; a voucher for another channel, contract or chain does not verify; **a channel whose payee is not the list's payee, whose contract is not the list's, whose voucher key is not the signer, or that is unfunded or has announced an exit gets no key**; **a step that does not parse as video after unscrambling stops the player's payments**; two desks on one list are refused; a desk restarted from its store does not release a step twice | 2 weeks | 13 | 7.21, 7.22 |
| 13 | Channel contract (with the payout of step 4), tests, fuzzing, a review. Tests: `claimed` never goes down and never passes the cap; a channel id is never reused; the payee cannot change; a collect pays only the difference; an exit returns the rest after the wait | 2 weeks, then a review | 14 | 7.20, 7.23 |
| 14 | App: the cap prompt, a running total, stop and refund | 2 weeks | | 7.23 |
| later | The operators re-splitting keys among themselves; a "402" door on the desk; hiding subscribers; one shared stake; post-quantum sealing of pieces; padding sound; metered keys on the operator network (only if a way to count steps on the chain or among operators is found) | | | each its own answer |

About **10 weeks** to steps 1 to 6 (the test network product). Steps 7 to 11 are **15 to 16 weeks** of work. One engineer
doing both in turn needs about 26 weeks to a public operator test; two engineers, with the operator track starting once
step 1 is done, about 18. About 6 weeks more for steps 12 to 14. The outside review is calendar time on top. The "later"
items are not scheduled.

What blocks what, in one line each. **Everything** waits on step 1's format. The operator network waits on step 7's code,
on a chain that has the point functions (7.17), and on a pool of operators; **real stake and slashing wait on step 9**;
**real money waits on the reviews, a chain choice and 7.16**.

**Built (steps 1 and 2).** Step 1, the core without a chain, is in `packages/creaton-core/src/storage`: `seal-lock.ts` (the
one lock: AES-256-GCM through WebCrypto, a fresh random nonce each time, what a record is for in its associated data),
`video-seal.ts` (a segment's `mdat` payload scrambled with AES-256 in counter mode, the counter block as section 2.3
fixes it, and the segment's own number checked), `video-sealing.ts` (a new video key and id per encode, one slot per
track, a segment sealed once and in order, the access block at the end), `video-access.ts` and `video-list.ts` (list
`version: 2` with the `access` block; version 1 lists read exactly as before; version 2 is read strictly and refused
whole on anything unknown), `video-unseal.ts` (ask a desk, open the video's key with its own tag, unscramble a segment
the reading loop has already checked), `key-desk.ts` (the socket, plain-words refusals, the hand desk),
`key-box.ts` (the box file and its reading side, with the writing side the reading side needs to be tested) and
`key-archive.ts` (the "earlier months" file and the locked backup). The `PackWriter` takes a sealer and is then fed with
`addSealed`, so hashes, indexes and deals are over the stored bytes and operators change nothing (a test pins the pack
hash, chunk-tree root and deal opening against the stored bytes). What differs from the text above, on purpose:
(a) **no 32-second step keys and nothing metered**, by your instruction: the list carries one key per video, and the
access block's `scope` field, whose only value today is `"period"`, is **reserved** so that a later design can say what
a key opens; a list with any other value is refused; (b) the video key's lock is bound to the plan, the period and the
video id (the note said only that it carries its own tag), and the vault, the box records and the backup are each bound
to what they are for; (c) the box's one-off key and each record's lock key come from one Diffie-Hellman and HKDF, so
a record's nonce is derived, which is safe only because each lock key is used once; (d) the one lock keeps its memory of recent nonces for the whole module, not per lock, because every caller makes a new
lock for each record; a stuck random source therefore stops the second lock under any key (tests go through `sealBackup`,
`sealVault` and `Sealing.finish`). The tests break each guard on purpose and see a test fail (the review round added the shared nonce memory, the desk deadline, the keyless preview, the segment size cap and the box desk's damaged-record and stop answers). Not built in step 1: the desk program, the plan record, deriving
period keys from the account, a signature on the box, and reading one bucket of a box instead of the whole file.

Step 2, the player, is in `video-session.ts` (and `video-unseal.ts`, from step 1). `SessionInput` takes an optional
`desk` (a key desk) and `signal`. A version 1 list takes exactly the path it always took: no desk is asked and the
bytes are handed over as `readPart` returned them. A version 2 list makes `VideoSession.open` ask the desk once, before
any index or segment is fetched, and open the video's key with its own tag; no desk, a refusal, a throw or a key that
does not open this video ends in `VideoOpenError("locked")` with the refusal and a message in plain words (`key-desk.ts`).
The wait for the desk is bounded: the person's stop ends it (`stopped`) and so does a 20-second deadline
(`not-answering`), even for a desk that never looks at the signal.
In `step` and `stepSound` the `unseal` step sits **after** `readPart`, which has already checked the segment against the
list's hash, so a changed byte is refused by the hash and the server that sent it is not asked again, before any key
touches it. The segment's number counts from 0 in the loop and from 1 in the sealed segment, so the loop passes its
number plus one; a segment that matches its hash but is not the segment it should be (an uploader who stored them out
of order) ends in `VideoOpenError("bad-segment")` and is not asked for again from another server, since no server lied.
The free preview (`clearSegments`) is handed over as stored, and **it needs no key**: when a video has a free opening and
there is no desk or the desk gives no key (not paid up, not answering, a key that does not open it), `open` still succeeds,
`previewOnly` is true, and the first `clearSegments` segments of the picture and of the sound play. `step` and
`stepSound` then throw `VideoOpenError("locked")` (with the desk's reason) at the first scrambled segment **before
fetching it**, and the keyless unscrambler refuses it a second time (`past-preview`). A person who stopped the wait gets
no preview, and a video with no free opening is still refused at the door. The web player is wired to this in step 3 below: it
treats that error as "show the preview's end and a calm note", not as a failure. Tests: `video-session-sealed.test.mjs` (17; the guards
broken on purpose, each failed a test) and the browser proof `scripts/storage-sealed-video-proof.mjs` (Chromium: a
sealed video, a server that changes a segment, a wrong key, a refusing desk and no desk, then the right key playing
both sizes, the sound and a jump, every piece equal to the clear twin's; with the hash check turned off the browser's own
decoder fails, so the proof does not pass for the wrong reason). The relay's own pack check
(`validate_video_pack`) was run on the sealed packs and accepts them exactly as it accepts the clear ones. Not done in
step 2 (done in step 3 for the web app, on stand-ins): a real upload and post through the relay and the web composer, and any screen.

**Built (step 3: the web app on the test network, no chain, no contracts).** A person can try private video today in `web/`
(`web/src/features/video`; TRY-IT.md part 11). **Posting:** the composer has "Private video" and a free opening (None, 4, 8,
12, 16 or 20 seconds, default 8, rounded to whole pieces of about 4 seconds); a video no longer than its opening is refused up
front. Each segment is sealed in the browser as it closes, with the core's `Sealing`, and uploaded as today: the server sees
ciphertext and its checks are unchanged (nothing in `crates/` changed). The cover picture stays public. A browser that cannot
prepare videos never posts the original file of a private video. **Keys kept in the browser:** the creator keeps the PERIOD key
(per plan and period), not the video key (`Sealing.finish` wipes the video key after locking it under the period key; the hand
desk recovers it from the list's wrapped key). The plan is the creator's public key; the period starts at 1. They are kept in
`localStorage` (`creaton.private-video.keys.<pubkey>`) as the core's locked backup (`sealBackup`), under an HKDF-SHA256 key
(label `creaton/key-backup/v1`) derived from the account's secret. **Not copied to the server**, so a second device cannot yet
watch or change the list. Accounts whose secret the page cannot read (extension signer, passkey not signed in) cannot post or open
private videos with the hand desk, and the page says so. **Playing:** the player asks a desk made of the hand desk (this
device's keys) and then the box desk below. A viewer with no key sees the free opening, then a calm "Private video" note
("This video is private. The creator can let you watch.") that replaces the picture only after the opening has ended; a desk that
did not answer or a key that does not open the video say so in their own words (the first with "Try again"), never as a
failure screen, and never past the free opening. Stop, seek and size change work as before and no unchecked byte is played
(the hash check is first, as in step 2). **Letting people watch (the test-network stand-in for a subscription):** the reading key
is DERIVED, not generated: HKDF-SHA256 of the account secret with label `creaton/reading-key/v1`, separate from the backup label,
so a second device of the same account makes the same key and no extra backup is needed. Only the curve-25519 half the test
desk's box uses is made; the second half of the note's reading key (a BN254 point for the operator network) is not made, because
that network is out of scope. Two kinds of public signed record on the community server, both ordinary kind 30078 events: the
reading key (`d` = `creaton-reading-key`, content = the public key in hex; the newest good one wins) and a box record (`d` =
`creaton-key-box:<period>`, tags `x` the box's hash and `size`, signed by the creator). The box goes up as an ordinary hashed
file (`application/octet-stream`; a file starting with the box's magic is not sniffed as media by the server). A person becomes
findable when a private video is shown to them as locked (once per page load); a creator who picks someone who has not done that
is told to ask them to open a private video once, and nothing is sent. The creator's sheet ("Let people watch") picks people from
those they follow or by search or pasted profile link; the list (at most 1000 people) is kept locked in the same browser store.
**Order of every change:** the list is kept as "not live", the box is made and checked (it must open for the creator's own
reading key with the period key), uploaded (the server's answer must name the same hash and length), the record published, and
only then the list marked live; a change that stops part-way shows "not sent yet" with "Try again" and is never lost. A viewer
reads a box only if it matches the hash and length the creator's record names (a record naming more than 4 MiB is not followed);
a key a box gave is kept locked on the viewer's device only after the player has shown that it opens the video, so a wrong key is
never kept and a creator who fixes a box is believed next time. **Removal, the simplest honest behaviour with no chain:** letting
someone watch adds them to the current period's box, which also lets them watch the earlier private videos of that period.
Removing someone starts a NEW period with a fresh key: a new box leaves them out and private videos posted from then on are
sealed under the new key. The old period's box is not touched, so videos already posted stay open to the removed person, and what
they watched stays watched; the sheet says this in plain words. Closing already-posted videos to a removed person would need
re-sealing them, which is not built (and a key a person has been given cannot be taken back anyway, section 6.1). **Tests:** unit
tests beside each file (`watch-*.test.mjs`, `box-record`, `invite-list`, `reading-key`, `private-keys`, `lock-state`, ...) and
browser specs on stand-ins for the community server and file store (`web/tests/e2e/video-private.spec.ts`, `video-watch.spec.ts`):
a creator posts private, watches it, a second account sees the locked note, is let in and plays; removal; someone not yet findable
is not let in; a server that sends a different file than the one named (a changed byte, or a well-made box with another key) and
a key that does not open the video are refused and never play past the free opening; an old public video is unchanged and asks
for no key. Each guard was broken on purpose and a spec failed. **After the first review (11 December 2026):** the post box and the sheet say
in plain words that the keys and the list are kept only in this browser (clearing its data or using another device loses them),
that people let in can record or share, and that who is on a list can be found out (the list's selectors are computed from
public keys, so anyone who knows a person's reading key can test whether they are in a box; "Hidden subscribers" (the table at the top) is still
not done). Two tabs no longer overwrite each other's keys: each change re-reads what is kept, adopts keys another tab made, and
runs under a Web Lock where the browser has them. A browser that holds no key for the account and finds the server already names
a period-1 box for it refuses to make a second first key (said in plain words), because that would shut out the people the first
one let in; this cannot see private videos that never had a box, so a creator who has let no one watch yet can still end up with
two first keys on two browsers (closing that gap needs period keys derived from the account or a server copy: not built). A kept
key that does not open a video no longer strands the viewer: "Try again" asks only the creator's list, and the key that opens the
video replaces the kept one (never for the viewer's own videos). The creator in a browser without their key is told where it is.
**Still out of scope, by your instruction:** per-second or per-megabyte payment and the 32-second step keys, a subscription
contract, the operator key network, a copy of the locked backup or list on the server, and the phone app. Not tried: the real server and MinIO with this flow, and a person doing TRY-IT part 11.

---

## 9. Where this comes from

Names of organisations, papers and protocols are allowed here and in the blocks marked "technical details", and nowhere else. **Nothing below was fetched or read in this session.** Everything is from memory and from
what the designs and you told me, and each item is a thing to check before anyone relies on it. The one thing that was run
here is the key-splitting scheme's own arithmetic and the checks around it (below).

- **Secret sharing with a threshold** (a key split so that several holders together are needed and fewer learn nothing;
  the polynomial form). **Verifiable secret sharing**: *Feldman style* commitments (a point per coefficient) and *Pedersen
  style* (hiding commitments with a second base point). The comparison in 3.2 is from memory. **Publicly verifiable secret
  sharing** (anyone can check the sealed pieces) was considered and not used: Feldman commitments plus the proof of
  holding give the checks we need. **Dealer-less key generation** and **re-splitting among holders (proactive
  resharing)** are named in 3.2 and 3.7 as not used or not designed.
- **Threshold decryption and broadcast encryption** (a header only paying receivers can open; complete-subtree and
  key-hierarchy trees). The tree comparison in 3.10 is a simple simulation of the complete-subtree shape; it is not a full
  model of any published scheme.
- **The proofs we use,** each a standard small building block: a **proof that two points share one secret** (for the
  reader's proof of the unlock value), a **proof of knowing a number behind a point** (for the holding proof), and
  **hashed ElGamal** (sealing a number to a point). Each was written in the script and checked by running, with forged
  cases that must fail. **That a contract can check them within the gas shown is not verified: no contract exists.**
- **The curve.** The first group of the **BN254** curve is used because Ethereum has precompiles that add and multiply its
  points (EIP-196 and EIP-197, from memory). I believe the curve's security was later estimated lower than first thought
  (around 100 bits, because of attacks on the pairing's other group), while the plain discrete-logarithm problem in the
  first group costs about 2^127 operations generically; nothing here uses pairings. **I have not verified this; if the level
  is judged too low, the same scheme works on another curve a chain has point functions for. Which chains have the
  precompiles was not checked.** `@noble/curves` 2.4.0 provides the curve in JavaScript (it ran here).
- **x402** (an HTTP 402 answer asking for a signed stablecoin payment, settled by a facilitator) and **MPP sessions** (a
  cap authorised up front, running signed totals, one settlement, a refund of the rest). **Not verified:** how many chain
  transactions each form settles, which chains and coins they support, whether a batching form exists, what a facilitator
  charges, who may act as one, and whether either works with a passkey smart account.
- **Variable-bit-rate sound leaking speech through packet sizes, and video recognised by its frame-size pattern.** From
  memory of published work, **not fetched or tested here.** It is why section 6.1.6 does not claim size privacy.
- **Payment channels** (a deposit and signed running totals, collected once). The suggestion of a one-day exit wait is a
  guess, not taken from any design.
- **Sarma** (`jordan-public/evm-private-execution`). Not read; what is said of it above is only what the owner said. Its
  licence is unknown.
- **Standard parts we would use:** a counter-mode block cipher for the frame data, a Diffie-Hellman function on
  curve 25519 for the test desk's box, a key-derivation function for step keys and period keys, secp256k1 signatures for
  vouchers and operators' answers (checked on the chain with `ecrecover`), and the BN254 point functions above. The
  library we already ship (`@noble/curves`) was timed here; **a browser's own crypto was not**, and whether a browser
  supports the curve-25519 function natively was not checked.
- **Costs of a transaction** are assumptions, not measurements. The gas of a pull, a channel or any key network call was
  not measured because no contract exists; the gas table is precompile prices times counted operations.
- **Measured here:** the point arithmetic, the split, the opening and the proofs, in Node on one core, in a pure-JavaScript
  library. Browsers and Rust will differ, and the timings moved by tens of percent between runs.
- **Not tried:** a sealed upload against the Rust server; any sealed playback; any desk; any contract.

Code facts that this note rests on were read in this checkout: `video-list.ts` (version 1 only, unknown fields
ignored), `video-read.ts` and `video-session.ts` (hash check before use), `deal.ts` and `chunk-tree.ts` (a deal sees only
bytes), `video_pack.rs` (the pack check never reads `mdat`), `imeta.rs` (a post names a list by type), `PQAccount.sol`
(a grant can only transfer to listed addresses), `contracts/stake/src/CreateStake.sol` (one immutable `slasher`, makes its
own payout), `StorageNetwork.sol` (makes its own stake in its constructor; seats, covers and evictions as described),
`packages/creaton-core/src/storage/erasure/durability.ts` (the availability and loss maths reused for the group tables),
`receive-announcement.ts` (the operators' signed note of where they listen: exactly nine parts, one accepted version, carried as
a tag of one replaceable event per operator), `StorageNetwork.sol` `_seed` and `_draw` (one hash per period, used only to pick a
chunk), `contracts/stake/script/DeployStorage.s.sol` (`FEE_BPS` defaults to 1000, 10%), `Treasury.addRevenue` (a minimum payment),
`passkey-identity.ts` and `passkey.ts` (the account root and its two modes), and the absence of any subscription or
session-key code.
