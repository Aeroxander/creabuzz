# CREATE staking: securing Creaton's networks with Creaton's own Shares

Status: a design note. The staking contract, its payout and the storage network's checking contract (section 9, steps
1 and 2) are built in [`contracts/stake`](../../contracts/stake/README.md), tested, not deployed and not audited; the
software operators run and the video player are not built. Written
8 December 2026 on branch `lite-plus` from a product conversation with the owner, and revised the same day when storage
became Creaton's own network. Test network first. Not legal or tax advice; **COUNSEL** marks a question for a lawyer.

Marks: **decided** = the owner chose it. **proposed** = my recommendation; the owner may change it. **open** = not
settled. No number below was measured or simulated.

## 1. What is decided

1. **CREATE is two things at once (decided).** It is Creaton's own pot Shares (Creaton is project zero on its own
   launcher, as in [NEXT-VERSION-PLAN.md](../NEXT-VERSION-PLAN.md) section 4), and it is the token staked to run
   Creaton's networks. Storage is the first network; others may follow.
2. **No proof of authority (decided).** No owner-picked operator list, not even at the start. Anyone with enough staked
   CREATE may operate, and stake is what is at risk if they cheat.
3. **No chain of our own (decided).** Networks run on an existing EVM network. Off-chain work and its checks run on an
   operator framework (WAVS, by Layer Labs, is the candidate), and stake, rewards and slashing live in contracts.
4. **Staking contract: our own, or Symbiotic (decided as the two options).** See section 4 for the choice.
5. **Storage is Creaton's own network (decided).** Not a separate project on the launchpad: Creaton itself is its
   biggest user (video in the social feed), so it runs under Creaton, and its fees go to Creaton's pot.

## 2. Why our own Shares can secure a network without an operator list

New CREATE is only made by paying dollars into Creaton's pot (`Treasury.join`), and every CREATE can be taken out for its
slice of that pot. So stake is never free to print: an attacker has to pay real dollars for it, and slashing destroys
real value. That is what lets us skip proof of authority.

The limit is stated plainly: **a network is only as secure as the dollars behind the CREATE staked on it**, and early on
Creaton's pot is small.

**Rule (proposed):** a network never holds more value at risk than the CREATE staked behind it, valued at its take-out
value. Each network contract checks this before it accepts more work (for storage: more paid files).

## 3. How it works

| Step | What happens |
|---|---|
| Get CREATE | Join Creaton's pot (the 2% platform fee applies), or receive CREATE from someone who has it. Only backer Shares count; Creaton's Team Shares are a separate token and are never stake |
| Stake | Lock CREATE in the staking contract for one network, above a minimum (open: the minimum) |
| Operate | Run the network's operator software. Each job's result is signed by enough operators, weighted by stake, and checked on chain |
| Earn | Operators who did the work are rewarded (section 5) |
| Get slashed | A check that fails (for storage: a file an operator promised to hold cannot be fetched, or its hash is wrong) takes part of that operator's stake (section 6) |
| Unstake | Ask to leave; the CREATE stays locked for a waiting period, then is free to take out of Creaton's pot like any other |

**The waiting period on unstaking (proposed: longer than the time to catch and slash a cheat).** Otherwise an operator
cheats, unstakes, takes out and is gone. This is the one place where "take out any day" does not hold, and the page must
say so: "Staked CREATE can be taken out N days after you unstake." (open: N per network.)

## 4. Our own staking contract or Symbiotic

| | Our own contract | Symbiotic |
|---|---|---|
| Collateral | CREATE | Any ERC-20 in a vault; our Share token is a plain ERC-20 with no hooks, so it fits (read in the docs, 8 December 2026) |
| Networks | Any EVM network, including the test network | Ethereum mainnet only in its address list; no test network or layer 2 listed |
| Who may run it | Us | A network's adapter must be whitelisted by Symbiotic |
| Rewards | Only to operators who worked (section 5) | Paid into the vault, so every depositor earns, working or not |
| Audit | New money code; needs its own audit | Many audits listed and a $500,000 bug bounty |

**Proposed:** our own contract for the pilot. Revisit Symbiotic if CREATE moves to Ethereum mainnet and we want its
audited slashing, and only with depositor rewards limited to operators (a depositor whitelist, if that holds up).

## 5. Rewards

**Proposed:** only operators who did the work earn, and there is no delegation at first.

- The legal line reads: "No dividends or revenue share, ever, unless they contribute and earn one." Running a network is
  contributing, so an operator may earn. A holder who only lends stake to an operator and earns from it is the clearest
  case of passive yield. **COUNSEL:** does a fee-paid operator reward fit the line?
- What operators earn (proposed): dollars, from the fees for the work they did, paid by the network's own contract.
  New CREATE cannot be printed (it is made only by joining the pot), so rewards in CREATE would have to be bought first.
  What is left of each fee after the operators goes to Creaton's pot, since storage is Creaton's own network.
- Fees into Creaton's pot raise every CREATE holder's take-out value. That is the funding review's revenue question,
  now at the centre of CREATE. **COUNSEL** before real money.
- A later network that is not Creaton's own could launch as its own project and pay operators in its own Shares, and a
  market between its Shares and CREATE is possible then. Neither is needed for storage.

## 6. Where slashed CREATE goes

Our Share token can only be burned by the Treasury during a take-out, so slashing has to move tokens somewhere.

- **Built (`contracts/stake/src/SlashPayout.sol`):** slashed CREATE goes to a payout contract with a record of whom it
  harmed, what they are owed and who proved it. Anyone pays a record out: the CREATE is taken out of Creaton's pot like
  any take-out, the harmed are paid up to what they are owed and the prover a set part of the take-out (10% in the
  tests), and the rest stays as a reserve. A network chooses at deployment what the reserve is for. It can top up later
  harmed whose own slash falls short; then the harmed are paid first and the prover from what is left. The storage
  network's does not: the prover's part comes out of the take-out first, and the payer is owed the whole penalty and
  paid the rest of the slash of its own seat, up to the penalty, at what CREATE pays when it is paid out. Anyone can
  send what is left over to Creaton's pot. A pay-out the pot cannot make right now undoes itself and can be
  retried. The tests check that no other holder's slice moves beyond the pot's rounding
  dust.
- **Rejected:** sending slashed CREATE to a dead address. The dollars behind it would stay in Creaton's pot and raise
  every other holder's take-out value, which is close to a revenue share, and it rewards holders for operators failing.
- **A tension to settle with counsel:** the storage network's left-over dollars do reach holders that way. They are
  small by design (a slash is sized to the penalty and the prover's part, and the payer and the prover are paid
  from it first), but not zero: CREATE can rise between a slash and its pay-out, and an exit note from a slash pays
  later. The other choice is to leave them in the payout for good.

## 7. Things to know before building

- **Stake loses backing slowly.** Creaton's daily allowance draws from its own pot, so each CREATE is backed by a little
  less over time unless fee income comes in. Operators must be told.
- **Staking funds Creaton.** Joining to get stake puts dollars into Creaton's pot, which Creaton's team can draw within
  the pot's limits. That is honest only if it is said on the staking page.
- **The security budget is Creaton's pot.** A rich attacker can join, stake and outweigh everyone else. Open: a cap on
  any one operator's share of a network's stake.
- **COUNSEL:** a token that is both a project's Shares and stake earning work fees is the classic grey zone. No real
  money until a lawyer has read sections 2, 5 and 6.

## 8. The first network: storage (paid Blossom mirrors), Creaton's own

- Operators run Blossom servers (the file storage our server already speaks) and are paid to keep files.
- **Who pays for free uploads (open, a product decision).** If posting a video costs the person nothing, Creaton pays
  the operators. Creaton's own pot lets money out only through its daily allowance and announced tasks, so either the
  storage bill fits inside the allowance, uploads have a price, or each person gets a free quota and pays above it.
- **Taking things down (proposed: in the network's rules from day one).** Paid operators hold whatever is uploaded,
  illegal video included. The network keeps a deny list operators must honour, a file removed by moderation is deleted
  everywhere, and an operator that keeps serving a listed file is slashed like any other fault. This connects to the
  existing moderation dashboard and [VISION_MODERATION.md](../../VISION_MODERATION.md).
- A spot check fetches a file and hashes it. The hash is the same for every operator, so operators can agree on the
  result exactly, which is the kind of job WAVS is built for. Which file to check comes from a block hash, so it is
  random but the same for everyone.
- Proving that an operator still holds a file it is not serving right now (proof of storage, not only of retrieval)
  needs chunk challenges. **Built** as section 8.1: the contract checks them itself, so this part needs no operator
  framework. Proving that an operator serves a file quickly to whoever asks is still not solved by anyone, here included.
- Creaton is the first customer: project pictures and files outlive our own server.
- Starting code: Pinception (github.com/wesfloyd/pinception, an archived proof of concept for IPFS pinning on
  EigenLayer), rebuilt on Blossom, WAVS and CREATE as Creaton's storage network rather than as a separate project.
  **Open:** ask its author to take part, or fork it with credit after checking its licence.
- Before the network, as cheap insurance: copy every file on our server to a second Blossom server, and measure real
  video volume and cost, so the network's prices start from numbers.

### 8.1 The checking contract (built: `contracts/stake/src/StorageNetwork.sol`)

- **A deal.** Someone pays dollars up front to have one file kept by a number of operators for a number of periods, at
  a price per operator per period. The file is named by its hash (its Blossom name) and by one root made from its
  length (at most 2^40 bytes, 1 TiB) and a hash tree over its 1,024-byte chunks, so an operator that builds the same
  root from the file knows the deal can be proven. Anyone can pay for any file: the person who uploaded it, a project, or Creaton.
- **A seat.** An operator takes a seat on a deal. Each seat has a penalty fixed when the deal opened (a multiple of the
  seat's price for the whole deal). An operator can only take a seat while its live stake, at what CREATE pays if taken
  out now, covers every penalty it has promised, and is at least the CREATE its seats set aside. The network never
  promises more than the stake behind it. Each seat sets aside the CREATE its penalty came to when it was taken; a
  slash never takes more than that, so one seat cannot be paid out of the CREATE behind another while that CREATE is
  there. The set-aside is real CREATE: an operator that asks back stake its seats set aside can be evicted at once,
  while that stake is still in its wait and can be slashed, however much CREATE has risen.
- **A proof.** Every period each seat shows one chunk of the file with its path in the hash tree. Which chunk is drawn
  from a seed fixed at the first call of the period, so it cannot be known earlier. A good proof pays the operator that
  period's price in dollars, less the part that goes to Creaton's pot as fee income. The proof of a deal's last period
  also leaves the seat, so the stake behind it is free at once.
- **A miss.** A seat that lets a period pass is slashed its penalty; the payer gets it, whoever reported it gets the
  prover's part, the seat is free for another operator, and the periods nobody held it are refunded. An operator whose
  live stake drops below the CREATE its seats set aside (it asked stake back, or a slash left it under the stake's
  minimum) is evicted the same way. A change in what CREATE is worth, up or down, never evicts anyone, because what the
  seats set aside is counted in CREATE.
- **A takedown.** Creaton's moderation puts a file's hash on the deny list. Its deals stop for good, nobody is paid or
  slashed for them again, what is left goes back to the payer, and anyone can clear their seats. Not built: slashing an operator that keeps
  *serving* a denied file, which needs someone to fetch it and prove they got it.
- **What it does not do.** It does not prove the file is served, or served fast. It does not prove that each seat
  keeps its own copy: a proof shows the operator could produce one chunk during the period, and what stands behind a
  seat is its penalty (open: a different encoding of the file per operator). It does not stop one rich operator from
  taking most seats (open: a cap). A penalty is paid from the slash of its own seat alone, at what CREATE pays when it
  is paid out: if CREATE pays less then than at the slash or than when the seat was taken, the payer gets what the
  slash brings less the prover's part, and what slashes leave over goes to Creaton's pot. Nothing evicts by itself: if nobody evicts an
  operator that asked back CREATE its seats set aside before its wait is over, it can withdraw that CREATE, and the
  first of its seats to be slashed then takes what is left.
  How strong the one-chunk check is (a seat that lost 1% is caught after about 100 periods on average), what more chunks cost, and the holes more chunks do not close: [STORAGE-PROOF-STRENGTH.md](STORAGE-PROOF-STRENGTH.md).

### 8.2 Video on the network (proposed)

- **Watching a stored video** is ordinary HTTP. The video is cut into short segments at a few sizes (for example 360,
  720, 1080 and 2160 lines); a small signed list names every segment by its hash. The player picks the size that fits
  the viewer's connection and changes as it goes, as every large video site does. Segments are files, so they are
  stored, proven and paid for by deals like any other file, and any operator or cache can serve them.
- **The files of a stored video.** Each size is one file (its pack): a short opening part, then segments of about
  four seconds end to end. Beside it is a small index giving each segment's length in bytes, how long it plays and
  its hash. One small list names every size with its pack and its index, plus the sound and a poster picture. So a
  video is one deal per size however long it is, a player asks any operator or web cache for a range of bytes and
  checks it against the index before showing it, and it reads only the list and the index of the size it is playing.
  Every size is cut at the same moments so the player can change size between any two segments. The rules are in
  `packages/creaton-core/src/storage/video-list.ts`.
- **Which sizes, and which one plays.** An upload is never made larger than it was filmed, an upright phone video
  counts its shorter side, and a newer codec gets fewer bits (`video-ladder.ts`). The player measures the connection
  from its last few downloads, never fetches more than the screen can show, goes up only with room to spare and
  eight seconds loaded, and rides out a short dip when twenty seconds are loaded (`video-pick.ts`).
- **Reading from servers nobody has to trust.** The player asks one server for a piece, checks it against its hash,
  and asks the next if the bytes are wrong or nothing comes. A server that sent wrong bytes is not asked again for
  the visit; one that did not answer goes to the back of the line; tries are bounded. A jump in the video drops
  whatever was being fetched for the old place (`video-read.ts`, `video-session.ts`).
- **Making the sizes** happens in the uploader's browser where it can (the browser's own video encoder), so Creaton
  pays for no encoding for most uploads. Operators re-encode only what turns out popular or what a phone could not do.
  A video is then a handful of files, each with its own deal: one list, and an index and a pack for every size and
  for the sound (`video-build.ts`). The list and the indexes are a few hundred bytes each.
- **Private video (built in core and in the web app, on the test network: no chain and no money).** Sealing a video's segments, the key desk socket, list version 2 and the player's unseal step are in `packages/creaton-core/src/storage`. The web app (`web/src/features/video`) posts a private video with a free opening, plays it for its creator, shows anyone else the free opening and then a calm "Private video" note, and lets the creator pick the people who can watch (a locked file of keys on the community's server, found through a small signed public record). How to try it: TRY-IT.md part 11. The creator's keys and list live only in the browser they post from: nothing keeps a copy on the server, so another browser or a cleared one cannot open their private videos or change the list (a browser that finds the server already names a first key refuses to make a second). Who is on a list can be checked by anyone who knows a person's public key. **Not built:** payment per second or per megabyte, the 32-second step keys, the subscription contract, the operator key network, a server copy of the keys, and the phone app. Design: [STORAGE-PRIVATE-AND-PAY.md](STORAGE-PRIVATE-AND-PAY.md) section 8.
- **Posting a video from the web app (built).** A person picks or drops a video in the post composer. The browser
  prepares it: it plays the source once (so preparing takes at least as long as the video itself), draws every
  frame into each size of the ladder, up to 2160 lines when the source is 4K, and encodes them and the sound with the
  browser's own encoders. It packs them segment by segment as it goes, so a long 4K source never sits in the page's
  memory whole (`PackWriter` and `buildList` in `video-build.ts`, the encoder plan in `video-encode-plan.ts`, and
  `web/src/features/video/lib/encode.ts` and `sound-capture.ts`). One video uses one picture codec family: H.264,
  which every phone plays, and VP9 where the browser has no H.264 encoder; the sound is AAC, or Opus where AAC
  cannot be encoded. Then every file goes up to the community's own server, one at a time: the poster, each size's
  index and pack, the sound's, and the list last. The server's answer for each must name the hash and length the
  list gives (`web/src/features/video/lib/upload-video.ts`). Only then is the post published. It names the list, its
  hash and the poster in one tag (`packages/creaton-core/src/social/post-video.ts`). The server takes the packs as
  one-track video files (`crates/buzz-media/src/video_pack.rs`) and accepts a post that names a list
  (`crates/buzz-relay/src/handlers/imeta.rs`). In a post, the poster shows at once and the video plays through the
  shared reading loop, with every piece checked against the list before the browser gets it
  (`web/src/features/video/lib/mse-player.ts`, `ui/PostVideo.tsx`). It starts at a size that suits the player on
  screen and follows the measured speed. It plays by itself, muted, only when on screen and only when the person has
  not asked for less motion, and it pauses when scrolled away. A paused video fetches nothing past its play head, a
  muted one playing by itself keeps eight seconds loaded and one playing with sound half a minute, and one that
  played by itself and has been off screen for ten seconds lets go of its player. It plays through the browser's
  classic media source or, on an iPhone, the managed one (`web/src/features/video/lib/playback-source.ts`). A post
  cannot make its viewers read a large file: before anything is fetched, the list is capped at 64 KiB, its length must
  match the post's, each index at what a video that long needs, each opening part at 65 KiB and each segment at eight
  times what its size's rate gives (`video-list.ts`, `video-session.ts`). A browser that cannot prepare videos may
  post an original MP4 as it is; that file is read chunk by chunk, hashed as it arrives and never held twice, and
  played only when it matches its hash; on a device with 4 GB of memory or less, an original over 200 MB is not read
  (`web/src/features/video/lib/read-original.ts`). Cancel stops the work at any point, and nothing is posted. While
  preparing, the composer asks the person to keep the page open (preparing waits while it is hidden), keeps the screen
  on, and asks before the page is left. A failed upload keeps the prepared video: "Try again" sends only the files the
  server has not taken, and the list still goes last. Every size ends on the same moment whatever the source's frame
  rate (`gridEndFor` in `video-encode-plan.ts`), and a pause for the encoders cuts the sound to the sample, however
  slowly the page starts playing again (`web/src/features/video/lib/sound-gap.ts`). Limits: ten minutes per video,
  the server's 500 MB per file (a size whose pack would be larger is left out), and only an MP4 as an original.
  `web/tests/e2e/video-post.spec.ts` covers posting, Cancel while preparing, the original-file path (and a changed
  original), dropping a file, focus after each button, reduced motion, a changed byte, a missing list, scrolling away
  (and letting go of the player), a list on another server and a quoted video; `video-recovery.spec.ts` covers a
  second drop while busy, leaving the page, Cancel while uploading, a failed upload and Try again, a 60 fps clip with
  an odd frame count, and sound across many pauses; both against a stand-in server.
- **Keeping a posted video stored (built, on play networks only).** Right after posting a video, or later from the
  author's button on the post, the author can have the network keep the video's files for 1, 3 or 12 months, with 2 or
  3 copies. The price is shown in plain dollars before anything is sent, worked out from the network's own terms and
  a play-money rate per GiB-month for each copy (`packages/creaton-core/src/storage/keep-plan.ts`); a length the
  network cannot hold is not offered. There is one deal per file, paid in the pot's dollar through the same wallet
  path as the pot: for each file, approve its cost, then open its deal. Before anything is sent, and again before each
  file, the chain is read for deals that already keep the file (`deal-finder.ts`, from the network's own log of
  opened deals, every deal it names read back from the contract): a file that already has a live deal of the right
  length and root, from anyone, is never paid for again, so a step that failed part-way lists the deals already
  opened and finishing pays only for the rest. A read that could not be finished sends nothing. What each deal is
  opened with is worked out by reading the server's copy of each file back once, as a stream that keeps a running
  hash and a few tree nodes, never the whole file (`opening-stream.ts`); it must match the hash and length the video's
  list names, or nothing is paid. Everyone then sees a small line under the post, read from the chain only and never
  from the post: kept until the earliest end among the files, how many copies are held now, and plainly when a copy
  was lost. The line is read a screen and a half before its post scrolls into view, measured from the edges of the box the feed
  scrolls in. The posts of one feed page ask together and are answered in batches of at most twelve videos: the lists are
  read from their servers four at a time, then the network's terms are read once, its logs once for every file of every
  video in the batch and once for the lost copies, so a page costs a few reads, not a few per post (`kept-batch.ts`,
  `readKeptLines` in `keep-reads.ts`). A video is judged only on its own files: one with more deals than are read, or a
  file another post names with a different length, never changes what its neighbours say. A read that failed says so with
  Try again and never says Kept, and a read that could not be finished says nothing. Nothing is kept between batches
  beyond the page's own cache of answers (five minutes). The web build names the network the way it names the pot (`VITE_CREATON_STORAGE_NETWORK`,
  `VITE_CREATON_STORAGE_FROM_BLOCK`, an optional `VITE_CREATON_STORAGE_RATE`, or the deployments file
  `contracts/stake/deployments/storage-<chain>.json` that `DeployStorage.s.sol` writes, through
  `CREATON_STORAGE_DEPLOYMENTS_FILE`); it must be on the pot's chain and a play network, and with none named nothing
  about keeping is shown. `deploy/compose/run.sh` fills the same two settings from that file (`CREATON_STORAGE_DEPLOYMENTS_FILE` in `.env`) before the image is built, refuses a half-named or mismatched one and a page node that holds nothing at the network (`deploy/compose/test-app-settings.sh`). The screens and their logic are in `web/src/features/storage`;
  `web/tests/e2e/keep-stored.spec.ts` posts a video, keeps it, sees the price, sends and sees the line, and
  `keep-stored-feed.spec.ts` checks the line under a page of made-up posts (read together, read ahead, a failed read with Try again), and
  `keep-stored-recovery.spec.ts` fails a step part-way and checks that finishing does not pay twice, both against a
  stand-in chain, and `keep-stored-guards.spec.ts` checks the cases a review found (copies of another file under the
  same name, an earlier request still open in the wallet, a read that fails at the press, a narrow screen); the shared
  rules (`keep-plan.ts`, `deal-finder.ts`, `opening-stream.ts`, `storage-settings.ts`) have 43 tests.
  `scripts/web-keep-e2e.sh` runs the same journey with nothing stood in for: a real local chain, the real server and its media
  store, the pot's and the storage network's own contracts, and two operators' programs that fetch the files, check them and
  take seats (`web/tests/e2e/keep-stored-chain.spec.ts`); with `--serve` it leaves that world running for a person
  (TRY-IT.md, part 9). A copy counts
  as kept only when it names the file's root, pays at least the going rate and has at least the fewest copies offered. Sending the files to operators is built ([STORAGE-DELIVERY.md](STORAGE-DELIVERY.md)): an operator started with a receive address accepts a
  hash-checked push of a file only for a deal that exists, fits and has a seat for it, announces where in a signed note that expires, and the keep
  dialog sends each file to the announced operators with stake; fetching from the community's server stays the fallback. Not built: lengthening a deal.
  Each file costs two wallet prompts, so a video of four sizes asks about eighteen times.
- **Keeping a file as pieces instead of whole copies (proposed; wired into the storage loop on a local chain, not into the web app).** For large files, an optional mode
  cuts a file into k plain pieces plus m spare pieces (a Reed-Solomon code), one deal with one copy each, so any k of
  the k + m rebuild it. In the model, 10 + 5 pieces cost 1.5 times the file and, if lost pieces are rebuilt within days
  and operators fail independently, lose a file far less often than 3 copies at 3 times; without prompt, paid repair
  (not built) or when failures are shared, they are worse than copies. Playback and the chunk proofs do not change. Design, numbers and open questions:
  [STORAGE-ERASURE.md](STORAGE-ERASURE.md); code in `packages/creaton-core/src/storage/erasure/`, run end to end on a real storage network by the storage loop
  ([TRY-IT.md](TRY-IT.md), part 13). Not built: the web app, paid repair and the group id in the deals.
- **Live video** is a different job: a relay network that passes fresh video along with under a second of delay (Media
  over QUIC, with a fallback for browsers without it). It is built after stored video, and a finished stream is saved as
  a stored video. A later design note recommends a simpler first version, a few seconds behind, built from the stored-video
  pieces: [LIVE-VIDEO.md](LIVE-VIDEO.md) (design only).
- **Who pays.** Viewers never pay per view of public video (private and pay-as-you-watch posts are an opt-in exception,
  below). Whoever opened the deal holds a prepaid balance in dollars; operators are
  paid in dollars, fees go to Creaton's pot, and what operators risk is CREATE. That is what ties the value of CREATE
  to how much the network is used.
- **Private and paid video (design only).** Public video stays free to watch. Private posts, subscriptions and pay-as-you-watch are opt-in per post, sealed, and a payment buys keys, not files, so the deals for a video's files do not change. Each month's key is split among a random group of staked operators (possibly these same storage operators, in a second job with its own stake) who release it only to people the chain shows paid: [STORAGE-PRIVATE-AND-PAY.md](STORAGE-PRIVATE-AND-PAY.md).

## 9. Build order (proposed)

1. **Built:** the staking contract and its payout (`contracts/stake`): stake, unstake with a wait, weight per operator,
   slashing with the payout order of section 6. 39 unit, fuzz and invariant tests against the real pot; each guard was
   broken on purpose and a test caught it.
2. **Built:** the storage network's checking contract (section 8.1), and the hash tree a client builds for it
   (`packages/creaton-core/src/storage/chunk-tree.ts`, pinned to the same values as the contract's test). 67 more unit,
   fuzz and invariant tests against the real pot (106 in `contracts/stake` with those of item 1); 28 guards were broken
   on purpose, and the two no test caught got tests.
   A review of the contract then found three ways to lose money (a finished seat could still be slashed, a fall in
   value could evict an operator with stake in its wait, a deal could name a length that did not belong to its root);
   each is fixed and tested. A second review found that an operator could empty another seat's CREATE through a seat
   on a deal of its own; a slash now takes no more than its seat set aside. A third found that after a rise in CREATE
   an operator could still take out what its seats set aside without being evictable, and that a payer short at the
   moment of the slash stayed short if CREATE recovered before the pay-out; an operator is now evictable whenever its
   live stake is below what its seats set aside, and the payer is owed the whole penalty and paid at the pay-out. Each
   fix has tests that fail without it. A fourth found that a deal could name a length of 2^60 bytes for one dollar
   unit, which a client reading lengths as plain numbers could not read, so one such deal stopped every operator and
   watcher reading all deals; a deal now names at most 2^40 bytes (`MAX_SIZE`), and the client lists and skips a deal
   it cannot read.
3. The software an operator runs: fetch a file, check its hash and its root (length included) against the deal, take
   a seat, prove every period, clear seats on stopped deals; and the watcher that reports misses. **Built:** the calls
   it and the app send and the reads they make (`network-calls.ts`, `network-reads.ts` in
   `packages/creaton-core/src/storage`), built from the contracts' own interface, with the network's refusals read back
   by name. A test builds the contracts fresh and fails when the package's copy of that interface differs. Also built:
   what the operator and the watcher decide from one reading of the network (`operator-plan.ts`). An operator proves a
   seat that is due (fixing the period's seed first when nobody has), waits, learns it missed, or clears a seat on a
   stopped deal; it takes a free seat only when the file it fetched fits the deal, a proof pays more than its own
   floor, and both of the contract's stake checks pass with that seat added, and otherwise says which condition
   failed. When its live stake is below what the seats it keeps set aside (so anyone could evict them), its first
   action is to stake the difference, at least up to the stake's minimum; and it marks a seat as thin when taking it
   would leave live stake, less the largest seat's set-aside, under the minimum. For a seat of its own that missed a
   period, its plan tells it to send miss itself (or close, once the deal's last period is over) rather than wait for a
   watcher, since the caller gets back the prover's part and the seat's stake is freed sooner. A watcher reports misses, evicts operators whose live stake is below what their seats set aside (one seat
   each per reading), clears seats on stopped deals, closes deals that are over or stopped and pays out slashes. Each
   rule mirrors one of the contract's conditions and never proposes a call the contract would refuse in the state it
   read; a reading looks at no more than 200 deals and 200 claims and says where to go on, and a deal it cannot read
   is listed and skipped (`walkDeals`), never a reason to stop. 50 tests; 61 rules were broken on purpose and each
   was caught. **Built:** the program an operator or a watcher runs on its own (`scripts/storage-node.mjs`, described
   in `contracts/stake/README.md`). Every decision and call comes from the shared code, read once a round in one place
   (`plan-snapshot.ts`). It signs its own transactions (`node-tx.ts`), so it needs no Foundry and no unlocked node; its
   key comes from an environment variable or from a file only its owner can read, and is never printed. It reads the
   files from the community's server (a signed read when given a Nostr key, `node-media.ts`), keeps only a file that
   fits its deal, checks every proof before sending it, sends miss itself for a seat of its own that missed, unstakes
   no more than the stake its seats do not set aside, and logs one line per action with the plan's reason. It is
   bounded: files fetched per round, the largest file it takes, a deadline for each file and each receipt, and after
   failed rounds a wait that doubles up to five minutes, then a stop with exit code 3. Proofs come first in every round
   and the seats it sits on are read every round, in pages of at most 199 because a plan looks at no more than 200
   deals: an operator with 250 seats (or 2,500) proves every one in its period, each page's proofs sent before any miss,
   release or take, and a plan refuses more seats than it may carry rather than leave one out (the local run
   `scripts/storage-loop.sh` ends with one operator that takes and proves 250 seats); a transaction that waits too long is signed again with higher fees;
   one copy runs per key and per data directory. It has 50 tests that need no chain, and its shared parts
   (`plan-snapshot.ts`, `node-tx.ts`, `node-media.ts`) 15 more. Also built: a run on a local
   chain (`scripts/storage-loop.sh`, with `contracts/stake/script/DeployStorage.s.sol`) that deploys the real pot and
   the network and tells one whole story, with operators A and B and the watcher as that program, each with its own
   key file, reading the files from a real HTTP server: a payer opens a deal for each file of a small video, the
   operators stake, check the files, take seats and refuse a deal whose length is wrong; A asks back stake its seats set
   aside and its program stakes it back before it can be evicted; B goes offline and the watcher reports it, slashes
   it and pays the payer; B comes back, takes the freed seats, misses again and this time sends miss for its own
   seats, so it is paid the prover's part; A finishes, unstakes and withdraws; the deals close and the payer is
   refunded; and the watcher, pointed at a node that does not answer, stops with exit code 3. It checks every figure
   against the chain and every line the programs print, and that no program's output carries its key.
4. Stored video (section 8.2). **Built:** the rules for a video's files, the ladder of sizes and the choice of size
   while playing, the reading loop a player runs (choose, fetch from any server, check, hand over) and the wrapper that turns
   the browser encoder's frames into a pack's parts (`video-mux.ts`), as shared code with 76 tests; 103 rules were
   broken on purpose and each was caught. `scripts/storage-video-proof.mjs` proves it in a real browser: Chromium
   encodes twelve seconds at two sizes, the code packs it, a lying and an honest server serve it, and it plays,
   changes size and jumps, with sound, and with the lying server caught on its first segment. The upload side is
   shared code too (`video-build.ts`, `file-pieces.ts`, `deal.ts`): it tells the encoders which frames to cut at so
   every size is cut at the same moments, turns the frames into the files to store, refuses a video a player would
   not accept, and works out what each file's deal is opened with without holding a long video in memory twice.
   The browser proof runs through it. **Built:** posting a video from the web app (section 8.2). The browser prepares
   the sizes and the sound, packs them segment by segment, uploads every file to the community's own server, checks
   that the server kept each one under the hash the list names, uploads the list last and only then publishes the
   post. A post's video plays through the shared reading loop with every piece checked, and a browser that cannot
   prepare videos may post an original MP4 as it is. Limits: ten minutes, the server's per-file limit, preparing takes
   at least the video's own length, one codec family per video. **Built:** opening storage deals for a posted video's
   files, from the web app, on play networks (section 8.2). **Built:** sending a kept video's files straight to operators, so the community's
   server is not the only place copies come from ([STORAGE-DELIVERY.md](STORAGE-DELIVERY.md)): the signed announcement, the choice of
   operators and the push plan with retries (shared code), the operator's receiver and its announcement (`scripts/storage-node*.mjs`), the
   keep dialog's push in the web app, and a local run in which an operator that cannot reach any server holding the file is sent it, takes the
   seat and proves (`scripts/storage-loop.sh`, TRY-IT.md part 10). **Next:** the same from a browser to an operator on a real https address,
   and in a community that is not open; and the phone app. Then live video. **Built:** private video on the test network, in the web app only, with no chain
   and no money ([STORAGE-PRIVATE-AND-PAY.md](STORAGE-PRIVATE-AND-PAY.md) section 8, TRY-IT.md part 11): a post can be private with a free opening, sealed in the
   browser; its creator watches it, a viewer without a key gets the opening and a calm note, and the creator can let chosen people watch (a locked file of keys on the
   community's server, found by a signed public record). Taking someone off starts a new key from the next private video. **Not built:** payment per second or per
   megabyte, the 32-second step keys, a subscription contract, the operator key network, and the phone app.
5. Creaton's own pot launched as project zero, so CREATE exists on the test network.
6. A small public test with outside operators; then an audit; then counsel; only then real money.
