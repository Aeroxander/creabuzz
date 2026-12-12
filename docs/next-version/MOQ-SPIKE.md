# Media over QUIC for live video: a measured spike (11 December 2026)

**Question:** "Are we using Media over QUIC now? That would certainly be best for livestreams."

**Next spike (12 December 2026):** this one used a single relay. Whether several independently run relays can carry the same live, and what it would take, is measured in `MOQ-NETWORK-SPIKE.md`.

**Short answer.** No: live video today is HTTP (pieces of about a second, named by their hash, with a signed note each second).
Media over QUIC (MoQ) is a different way to carry the same bytes. The spike shows what it would and would not do for us. Read
every number as "one computer, loopback, a headless browser, no camera, no screen": see "What was NOT measured".

- **With the same pieces, the same piece length and the same buffer, the MoQ viewer showed the picture about 0.6 seconds earlier
  than HTTP at 1 second pieces, and no earlier at half-second pieces.** At 1 s pieces and a two-piece buffer, the median join
  read 2.04 s over MoQ, 2.60 s over HTTP into the same bare player, and 2.78 s in the shipped viewer. At 0.5 s pieces and a
  one-piece buffer all three read about 0.8 s (0.86, 0.82, 0.80). **That is the gap between two viewers, not a measured saving of
  the transport:** the MoQ viewer in this spike checks no head, no signature and no hash before it plays, and the HTTP viewers
  had to wait for a head. How much of the 0.6 s is the transport, how much is where in a piece each viewer starts, and how much
  is the head the MoQ path skipped, was not separated (see "How to read it"). There is no measured transport gain at 0.5 s.
- **Sending frames as they are made is what MoQ adds, and it is the one large gain: about 0.4 seconds (paint to decode) instead of
  2 to 3 seconds.** Our pieces cannot do this today, because a piece is named by its hash before it exists to be fetched, and a
  frame plays before the signed head that would name it. It would need a new promise for what is signed.
- **It costs a second service, a certificate, UDP, a 256 KB (gzipped) download, and iPhones would use a slower fallback.** The
  standard is still a draft (the IETF text is at revision 23).

**Recommendation: adopt later, not now, and decide the trust question first.** Triggers are at the end. Until then the cheap lever
is on HTTP: 0.5 second pieces with a one-piece buffer read about 0.8 s on a clean network and 1.5 to 1.7 s on the spike's bad
path (a path that favours HTTP). It costs more keyframes and twice the requests and heads, and the creator page would have to
offer it first (it offers 1 s and 2 s today).

## The numbers

One computer (a container, no screen, no camera, no phone), a headless Chromium 158, the stock MoQ relay, the creator page's own
encoder (H.264, 1280x720, 30 frames a second, about 2.6 Mbit/s) on the test picture with a clock burned into it. The clock is
stamped when the creator's page paints the test picture; a viewer in the same browser reads it back from the decoded frame every
250 ms and says how late it is (the same reading as `storage-live-measure.mjs`). **This is a paint-to-decode delay, not glass to
glass:** it leaves out camera capture and the display. A real glass-to-glass figure is typically 100 to 300 ms higher
(a rule of thumb; not measured here).

**Four viewers join one after another** against one running live, each reading for 12 seconds (48 readings). **Each row was run
5 times, the paths taking turns** (the three paths of a pair run one right after the other, then the next pair, then the whole
list again), so 20 joins per row. A reading is not an independent sample (a viewer's delay barely moves while it plays), so there
is no percentile here: the unit is the median of one join, and the table gives the middle of the 20 and the lowest and highest.
Raw readings: `moq-spike-runs/clean-interleaved.json`.

**Clean network (this computer, no impairment), seconds late:**

| Path | Piece | Viewer loads first | Middle of 20 join medians (lowest to highest) | The 5 passes (middle of each) | First picture after the click |
|---|---|---|---|---|---|
| HTTP, shipped viewer | 1 s | 2 pieces | 2.78 (2.23 to 3.07) | 2.54 to 2.87 | 1.01 s (about 0.8 of it is the page loading) |
| HTTP, same pieces, bare spike player (control) | 1 s | 2 pieces | 2.60 (2.28 to 3.04) | 2.35 to 2.71 | 0.27 s |
| MoQ, whole pieces, bare spike player | 1 s | 2 pieces | 2.04 (2.02 to 2.08) | 2.03 to 2.04 | 0.33 s |
| HTTP, shipped viewer | 0.5 s | 1 piece | 0.80 (0.63 to 1.14) | 0.77 to 0.93 | 1.01 s |
| HTTP, same pieces, bare spike player (control) | 0.5 s | 1 piece | 0.82 (0.64 to 1.02) | 0.79 to 0.91 | 0.27 s |
| MoQ, whole pieces, bare spike player | 0.5 s | 1 piece | 0.86 (0.65 to 1.03) | 0.77 to 0.96 | 0.32 s |
| **MoQ, every frame as it is made, bare spike player** | 1 s group | 0.1 s | **0.37 (0.26 to 0.57)** | 0.31 to 0.55 | 0.32 s |

How to read it:

- **The three paths are not the same viewer.** "Shipped viewer" is the app's own: it learns the newest piece from the signed
  head, checks the head's signature and chain, checks every piece against the hash the head names, then plays. "Bare spike
  player" is a small player written for this spike (`moq-spike-browser.mjs`): it appends bytes to a media source, waits until it
  holds the set amount, and jumps forward when it runs ahead. The MoQ rows and the control row use that same player with the
  same hold and jump rules. **They skip head signing, the chain check, the hash check against a head, and unsealing.** The
  control row feeds that player with the same pieces over HTTP from the stand-in; it reads each head only to learn the number
  and hash of the newest piece, and checks nothing in it.
- **What the control shows.** Shipped viewer against control (2.78 against 2.60 at 1 s) is the difference between the two
  players: about 0.2 s here, inside the run-to-run range. Control against MoQ (2.60 against 2.04) is "the same player, the same
  pieces, delivered over HTTP or over MoQ", and that is the 0.6 s. It is **not** a round trip saved: on loopback a round trip
  costs about nothing. Two things differ that this spike did not separate: (1) the HTTP path has the head in the middle (a
  piece is fetched only after a head names it; our model in `LIVE-VIDEO.md` 3.8 puts the head at 0.1 to 0.3 s, and it was not
  measured over MoQ); (2) where in a piece the viewer lands when it joins. The MoQ viewer plays from the piece it is handed as it
  completes, so its joins agree (2.02 to 2.08, which is exactly 2 pieces of 1 s); an HTTP viewer starts from pieces that are
  already complete, so it lands anywhere inside one piece (2.2 to 3.0 over joins and also over runs, in both HTTP rows). That
  join spread is a property of the viewer's start rule, which an HTTP viewer could change without MoQ; that was not tried.
- **At 0.5 s with a one-piece buffer there is no measured gain** (0.86, 0.82, 0.80). The MoQ number there is above the HTTP one.
- **The baseline moves.** The same HTTP row read 2.78 here, 3.0 in a short single-join run the same day, and the figure in
  `LIVE-VIDEO.md` from the morning is 2.2 s; a single run of one row says little. The effect (0.6 s at 1 s pieces) is about
  as large as the spread between HTTP joins (0.8 s), which is why the rows were repeated. Treat the 0.6 s as "on this computer,
  5 passes, 20 joins, the two bare paths against each other".
- "Viewer loads first" is how much picture the viewer holds before it plays (the shipped viewer holds 2 pieces). Fewer is faster
  and stalls sooner on a bad network; every path has the setting, so compare rows with the same setting. The stall counts in the
  raw files are one per join (the media source "waiting" at the start) and not stalls in play.
- Frame by frame: a keyframe starts a group (so a joiner starts at the newest keyframe) and each frame goes out the moment the
  encoder hands it over. The row reads 0.37 s here against 0.26 to 0.32 s in the earlier single run (`first-run-clean-table.txt`),
  again a baseline that moves with the machine's load. The figure includes the encoder, the relay, the decoder and the browser's
  picture pipeline; **no breakdown was measured**, so no part of it is explained here.
- Rows not repeated: 1 s pieces with a one-piece buffer, and 0.5 s pieces with a two-piece buffer, and frame by frame with 0.5 s
  groups, were measured once in the first run (4 joins, `first-run-clean-table.txt`). They read in the same way as above (HTTP
  1.99 and 1.46, MoQ 1.29 and 1.03, frames 0.26) but are single runs of a busier machine.
- The existing measure script, run once for the spike, read 2.78 s for 1 s pieces at 720 lines (`first-run-shipped-measure.txt`),
  the figure in `LIVE-VIDEO.md` from the morning is 2.2 s. Read all shipped-viewer figures as "2.2 to 3.0".

**A bad network (360 lines, about 1 Mbit/s, on a path of 200 ms round trip, 3 % of packets lost and a 2 Mbit/s limit, for the
viewer only):**

Two viewers join one after the other, each reading 30 seconds (120 readings); each row was run 3 times, the paths taking turns, so
6 joins per row. 360 lines (about 1 Mbit/s, not the 720 lines of the clean table). Seconds late; raw readings in
`moq-spike-runs/bad-interleaved.json`.

| Path | Piece | Viewer loads first | Middle of 6 join medians (lowest to highest) | Worst single reading | First picture |
|---|---|---|---|---|---|
| HTTP, shipped viewer* | 1 s | 2 pieces | 3.79 (3.78 to 3.81) | 4.28 | 2.1 s |
| HTTP, bare spike player (control)* | 1 s | 2 pieces | 3.89 (3.51 to 4.23) | 4.25 | 1.9 s |
| MoQ, whole pieces | 1 s | 2 pieces | 5.97 (2.61 to 8.95) | 23.82 | 4.4 s |
| HTTP, shipped viewer* | 0.5 s | 1 piece | 1.69 (1.56 to 1.98) | 1.99 | 2.0 s |
| HTTP, bare spike player (control)* | 0.5 s | 1 piece | 1.50 (1.40 to 1.55) | 1.94 | 0.9 s |
| MoQ, whole pieces | 0.5 s | 1 piece | 1.13 (1.10 to 1.16) | 7.11 | 3.0 s |
| **MoQ, every frame as it is made** | 1 s group | 0.1 s | **0.62 (0.55 to 1.34)** | 2.12 | 2.4 s |

\*The HTTP rows are the best case for HTTP and must not be read as a fair fight. The delay and the rate limit were put in a small
proxy in front of the server, and the loss was dropped by the kernel on the viewer's side of that proxy, so TCP recovered every
lost packet over a loopback hop (about 0 ms) instead of over 200 ms. A real HTTP viewer on that path would do worse than these
rows. The proof is in the next table: HTTP reads the same with no loss at all. The MoQ rows go through a shaper that drops
datagrams, delays them and limits the rate, so QUIC felt the real 200 ms. The TCP shaper is a single 2 Mbit/s lane shared by all
connections with a 400 ms bound (it paused its senders at the bound; an earlier version gave each connection its own lane and an
unbounded queue, which was the more generous to HTTP, and its rows were replaced by these). MoQ whole pieces at 1 s ran with
stalls in play (the bare player's "waiting" count, of which 1 per join is the start-up): 4, 10 and 4 over the 3 passes; MoQ at 0.5 s
44, 57 and 50; frame by frame 36, 120 and 60; the HTTP control 2 to 9. The shipped viewer does not count them (it reports lost
pieces, which were 0).

**The same shapes with the loss set to 0 (a 200 ms round trip and the 2 Mbit/s limit only; 2 passes of 2 joins, 4 joins per row,
`moq-spike-runs/bad-no-loss.json`):**

| Path | Piece | Viewer loads first | Middle of 4 join medians (lowest to highest) | Worst single reading | First picture |
|---|---|---|---|---|---|
| HTTP, shipped viewer | 1 s | 2 pieces | 3.78 (3.59 to 3.79) | 4.20 | 2.0 s |
| HTTP, bare spike player (control) | 1 s | 2 pieces | 3.95 (2.83 to 4.12) | 4.13 | 1.9 s |
| MoQ, whole pieces | 1 s | 2 pieces | 2.61 (2.60 to 2.62) | 2.64 | 3.3 s |
| MoQ, every frame as it is made | 1 s group | 0.1 s | 0.25 (0.21 to 0.56) | 0.57 | 1.8 s |

What it says:

- **The shaper's queue is not what hurts MoQ.** With no loss the shaper dropped 0 datagrams of about 7,700 in the whole-piece
  runs and the delay is steady (2.60 to 2.62); with 3 % loss it dropped 3.0 % (for example 199 of 6,732 in one run), which is the random loss
  alone. So the 400 ms drop-tail queue did not overflow and did not cause the drops. What the loss costs MoQ whole pieces is the
  slow, uneven tail: a piece with a lost packet arrives a round trip or more late and the picture freezes and then jumps, in the
  worst case for more than 20 seconds. Whether that is how QUIC behaves, how this relay or this client recovers, or timer jitter
  of a shaper in user space, was not separated.
- **With whole pieces MoQ is not better on this bad path:** with no loss it is 1.2 s ahead of HTTP, but HTTP's rows do not feel the
  loss at all (3.79 with 3 % loss, 3.78 without), which is the favour in the footnote. The MoQ middle at 1 s pieces moves from
  2.6 s to 2.6 to 9.0 s between joins when the loss comes. At 0.5 s the MoQ middle is better (1.13 against 1.50 to 1.69) but its
  worst reading was 7 s, with 44 to 57 stalls in play against 2 to 9 for the HTTP control.
- **Frame by frame** stays under 2.2 s at its worst reading and its middle (0.6 s) is a fifth of HTTP's, at the cost of a picture
  that freezes briefly more often (36 to 120 short stalls in the minute with a 0.1 s buffer). The first picture takes longer
  (2.4 s against 0.3 s clean) because of a 200 ms round trip and 3 % loss while the connection opens.
- **This is one computer with a shaper written for the spike, with 360 lines, 3 passes and 6 joins per row.** It says that
  something is different about whole pieces under loss. It does not say by how much on a real network.

## What it would cost us

| Question | Answer from the spike |
|---|---|
| Another service? | Yes. The stock relay is a separate program (`moq-relay`, 51 MB, Rust). Our relay serves HTTP; it would not carry this. One relay with one viewer: 34 to 54 MB of memory. |
| What does the relay cost per viewer? | On one computer, with 100 viewers each taking the 2.7 Mbit/s live: 0.15 of one CPU core and 67 MB of memory (1 viewer: 0.01 core, 40 MB). About 1.5 thousandths of a core per viewer. One run, loopback, no real network card: a floor, not a forecast (`first-run-fanout.txt`). |
| What does sending frames cost the relay? | About 4 to 5 times the CPU of whole pieces for one viewer (relay CPU over a run of 4 joins: 1.4 to 2.2 s against 0.4 to 0.6 s, five passes each, in the raw file), because it handles 30 small objects a second instead of one big one. Still about 2 % of a core. |
| Quality and bits | Not measured for MoQ. The HTTP lever (short pieces) has a known cost: a keyframe starts every piece. In the VP9 numbers the shipped measure script gave (`first-run-shipped-measure.txt`), keyframes were 17 % of the bytes at one per second and 8 % at one per two seconds; at one per half second it will be more, and it was not measured. `LIVE-VIDEO.md` 3.8 has the rule of thumb (10 to 20 % more bits for the same picture). Half-second pieces also mean twice the piece requests and twice the heads (a head every half second). |
| Network and hosting | UDP port (usually 443) open to the internet, a real certificate (a self-signed one works only with a pinned hash that lives 14 days at most), and a load balancer that passes UDP (many do not). The relay also serves a TCP/WebSocket door on the same name, for browsers without WebTransport. |
| Who can run it | HTTP pieces are plain files named by their hash: any storage operator can opt in as a mirror and pull them, and any web cache can hold them (`LIVE-VIDEO.md` 3.10 plans exactly that). A MoQ relay is harder for a small operator: a public certificate, UDP, a load balancer that passes UDP, one more program to watch. For reach, the Cloudflare managed relay is the stock answer; it is a company's service, and `LIVE-VIDEO.md` 3.13 says "no reliance on any outside relay network" (a public one only as a test ladder or an emergency spare). The spike did not weigh this; it matters for the project's aim of not depending on one operator. |
| Scaling viewers | A relay forwards one copy per viewer; a tree of relays ("clustering", built in) is the stock answer and a CDN with MoQ is the other (Cloudflare has one in beta, free during the beta, speaking drafts 14, 16 and 18, while the relay we ran speaks moq-lite 01 to 07 and the JS client moq-transport drafts 18, 20, 22 and 23; both lists include draft 18, so they probably can talk: not tried). Our HTTP pieces are named by hash and never change, so a plain HTTP cache or CDN can hold them wherever reads are not signed per viewer (the live route on our server signs every read; the stand-in helper does not). |
| Signed heads | The head could stay: it is a small piece of JSON and goes over a MoQ track like any bytes. For whole pieces the rule "a piece is checked against the hash its head names, then played" is not what the spike ran (its MoQ viewer plays first and compares the hash afterwards, for the report); a viewer that follows the rule has to wait for the head, and the spike does not measure what that costs over MoQ. Frame by frame cannot follow the rule: a frame is played before the head that would name its piece exists. It needs a different promise (play now, check the hash when the head arrives and stop if it fails, or sign a hash of each frame). That is a change to the trust model, not to plumbing, and it is the real gate for the fast mode. |
| Pieces named by their hash | In whole-piece mode the bytes are carried untouched: every piece the viewers received in every whole-piece run (72 to 140 a run) compared equal by SHA-256 to the one sent, after the fact. So the bytes survive; the check the shipped viewer does before playing was not run over MoQ. |
| Sealing for backers only | Sealing is orthogonal in whole-piece mode: a sealed piece is just bytes, the relay never looks inside, and the check above shows bytes arrive unchanged. Not run with the real sealer: it was not tried with keys. Frame by frame would need the sealer to work on one frame at a time (the counter is per piece today). |
| Chat, which holds messages until the picture reaches their stream time | **Not verified.** The shipped chat maps the play head to stream time through the `at` of the pieces in the signed head. The MoQ tracks carry no head, and no code in the live files reads the fragments' own time stamps (`tfdt`), which are the stream time inside the video. So chat over MoQ needs a mapping that is not built; it was not tried against the real chat. |
| Browsers | Chromium (Chrome, Edge, Android): yes, tested on 158. Firefox: the JS client itself refuses WebTransport below Firefox 153. Safari: Apple lists WebTransport from 26.4, but the JS client switches it off on every WebKit browser, including every browser on an iPhone, because of a bug that stalls long sessions (WebKit bug 319818, from the client's own source). Not tested on Safari. |
| iPhones | They would **not** be left out: the client falls back to a WebSocket door on the same relay (TCP). That path was **not measured**. A TCP fallback is expected to behave more like HTTP than like QUIC: it keeps the one-hop push but loses the loss advantage (and with it the bad-network behaviour above). So the cost is "no QUIC on iPhone, the WebSocket path untested", not "no iPhone". |
| Fallback | HTTP stays. The creator can send both, the viewer picks MoQ where it can and HTTP otherwise, the same pieces. |
| What the browser downloads | The JS client (`@moq/net` 0.22.1) is 815 KB minified, **256 KB gzipped**, and tree shaking does not help (the viewer alone is the same size as the publisher alone); not re-measured. Our whole entry chunk is 901 KB, 279 KB gzipped. It would be a lazy chunk loaded only when a live offers MoQ, outside the entry budget, but it is about the size of the app. |
| Licence | The relay, the JS client and its helper packages: MIT or Apache-2.0 (our licence is Apache-2.0). One dependency, `pako`, is MIT and Zlib. The OBS plugin in the same repository is GPL-2.0-or-later and we do not use it. |
| Maturity | `draft-ietf-moq-transport` is at revision 23 (2 November 2026), a working group draft, expires 6 May 2027; the group's own milestone to ask for publication is December 2026. The simpler `moq-lite` is a separate personal draft, **revision 07 (8 December 2026, expires 11 June 2027)**, that the JS client speaks in preference; it moved from revision 05 (30 June 2026) to 07 in about five months, the newest three days before this lookup, so it is moving faster than the transport draft. The JS package is at 0.22 and has been renamed twice (`@kixelated/moq`, then `@moq/lite`, now `@moq/net`); both old names are stubs now. Expect breaking changes. |

## Recommendation: adopt later

**What the numbers say.** For whole pieces there is no transport gain the spike could isolate: the 0.6 s at 1 s pieces is a gap
between two viewers (one without a head and with a different start rule), and at 0.5 s pieces there is none. The only large
gain is frame by frame: about 0.4 s against 2 to 3 s on a clean network (paint to decode), and the bad-network rows below.

**What the owner's goals say.** Two goals pull in different directions. "Best live experience" argues for the frame-by-frame mode
sooner: it is the only measured path under half a second, and it is the thing "best for livestreams" would mean. "Decentralized,
not dependent on one operator" argues for HTTP pieces: any operator can mirror files, while a MoQ relay needs UDP, a
certificate and a UDP-capable balancer, and the easy way to scale one is a company's managed relay, which `LIVE-VIDEO.md` 3.13
rules out except as an emergency spare. So the best-experience goal is itself a reason to build the fast mode later, as a labelled
second option and not the default, with relays that operators can run.

**What gates it.** Not the carrier. The signed head and the hash-named piece cannot cover a frame played before its head exists.
Until the project decides what a frame-by-frame viewer is promised (play now and check later, or sign each frame), the fast
mode cannot be built honestly. That decision comes first.

Why not now: (1) the gain we can already get on HTTP (half-second pieces, a one-piece buffer: about 0.8 s on a clean network)
covers most of what a viewer would notice, but **on the spike's bad path (which favours HTTP) it read 1.5 to 1.7 s, it costs more
keyframes and twice the requests and heads, and the creator page offers 1 s and 2 s only (`pieceMs: 1000 | 2000`), so the type
and the choice must change first**; (2) frame by frame needs a new trust promise for signed heads and a sealer that works on
frames; (3) iPhones would use a TCP fallback that nobody measured; (4) it is a second service with UDP and a 256 KB download;
(5) the standard and the client are still moving (moq-lite changed twice since June).

Why not "never": under 0.5 seconds is only reachable by sending frames, and the frame-by-frame path held up better than anything
else on the bad path.

**Build the first slice when the owner decides best experience is worth a second service, the head question (item 2) is
settled, and at least two of the readiness items hold:**

1. A product reason for under one second appears (guests on stage, live questions, auctions, a live that reacts to chat), or the
   owner decides that the best-experience goal is itself enough.
2. We decide frame-level signing for heads (and a frame-level sealer for backers-only lives). This one is required.
3. The IETF draft is approved for publication, or the JS client reaches 1.0 and keeps its wire version for six months.
4. WebKit works with the client (the client stops switching it off), or our viewers are mostly not on iPhones.
5. We have a relay we can run (UDP, a certificate, one more thing to watch) and storage operators who can run one too. A managed
   relay of an outside company is an emergency spare only, as `LIVE-VIDEO.md` 3.13 allows, not the plan.

**What the first build would be:** the creator page keeps making the same pieces and heads for HTTP, and also sends them to a
relay (this spike's publisher, about 100 lines); a viewer on a supporting browser plays from MoQ, any other from HTTP. Only
after that, the frame-by-frame mode as a second, labelled option.

## What was NOT measured

- **A phone.** Nothing here ran on one, and a phone's decoder and radio matter most.
- **Glass to glass.** There is no camera and no display in the measure; real figures are typically 100 to 300 ms higher.
- **Safari and iPhone, and the WebSocket (TCP) fallback every WebKit browser would use.** Never run. What is said about them is
  from the client's source and Apple's notes.
- **Firefox.** Never run.
- **A real network.** One computer, loopback. The bad-network rows use a shaper written for this spike (see its notes below).
  No packet reordering, no variable delay, no real uplink for the creator.
- **Many viewers who decode.** The 100-viewer figure counts bytes only; one viewer decoded, and it is a single run.
- **Runs longer than a minute.** Each join reads for 12 s (30 s on the bad network). A live that runs for an hour, a relay that
  restarts, a creator whose link drops: nothing.
- **The creator's uplink over MoQ under loss.** The publisher's path was never shaped.
- **Quality.** Frame by frame spends a little more on its framing; the video quality at a given rate was not compared, and the
  keyframe cost of half-second pieces was not measured.
- **Low-latency HTTP.** HTTP sending pieces in parts while they are made (CMAF chunks, as low-latency HLS does) might reach the
  frame-by-frame figures without a second service. It was not tried.
- **A shipped-style viewer over MoQ.** One that waits for a head naming each piece and checks the signature and the hash before it
  plays. The spike's MoQ viewer does none of that, so its numbers are "before head and signature".
- **An HTTP viewer that starts the way the MoQ viewer does** (waits for the next piece before starting). It may close part of
  the 0.6 s at some cost in first-picture time. Not tried.
- **The stock player and catalog (`@moq/hang`, `@moq/watch`, `@moq/publish`).** Not used: they bring their own container format
  and heavy dependencies (libav, mediabunny). Only the network layer was used, with our own bytes.
- **Cloudflare's relay.** Read about, not run.
- **The real sealer, the real chat and the real signed heads over MoQ.** Reasoned about, not run.
- **Why the measuring program grew large.** In one process, one dev server per case, the program passed 9 GB after about eight cases
  (earlier: 2 to 5 GB at its peak). Every case now runs in a process of its own and ends with the memory released, which
  does not say what leaked (the dev server of the web app started once per case is the suspect).

<details>
<summary>Technical details: versions, sources, how it was built and run, what failed</summary>

### Versions and sources (looked up 11 December 2026)

| What | Version | Licence | Source |
|---|---|---|---|
| IETF `draft-ietf-moq-transport` | 23, 2 November 2026, expires 6 May 2027 | n/a | datatracker.ietf.org/doc/draft-ietf-moq-transport/ |
| `draft-lcurley-moq-lite` | 07, 8 December 2026, expires 11 June 2027 (was 05 on 30 June 2026) | n/a | datatracker.ietf.org/doc/draft-lcurley-moq-lite/ |
| Relay `moq-relay` (crate) | 0.22.2, built here with `cargo install moq-relay --locked` | MIT OR Apache-2.0 | crates.io/crates/moq-relay, repository moq-dev/moq (was kixelated/moq), checked out at commit ce19365 |
| `@moq/net` (the JS client; used) | 0.22.1; speaks moq-transport drafts 18, 20, 22 and 23 and moq-lite 01 to 07 | (MIT OR Apache-2.0) | npmjs.com/package/@moq/net |
| `@moq/hang`, `@moq/watch`, `@moq/publish` (media layer, players; not used) | 0.22.0 | (MIT OR Apache-2.0) | npm |
| `@moq/lite` 0.3.0, `@kixelated/moq` 0.10.0 | stubs that point at `@moq/net` | (MIT OR Apache-2.0) | npm |
| helpers of `@moq/net` | `@moq/qmux` 0.4.0, `@moq/signals` 0.22.0, `@moq/clock` 0.22.0 (all MIT OR Apache-2.0); `pako` 3.0.3 (MIT AND Zlib) | | npm |
| Cloudflare MoQ relay | beta, free during the beta, relays made by API; drafts 14, 16, 18 (18 advised) | service | developers.cloudflare.com/moq, blog.cloudflare.com/moq-relays/ |
| Browser support | Chromium: tested on 158 here. Safari: 26.4 (24 March 2026) lists WebTransport (caniuse, 9to5mac). The `@moq/net` source switches WebTransport off for WebKit and iOS, and for Firefox below 153 (`connection/browser.js`). | | caniuse.com/webtransport; the package |

The relay negotiated `moq-lite-07` over WebTransport in every MoQ run (the viewer records it: `webtransport moq-lite-07`).

### The pick

Smallest effort that works headless in Chromium: the stock relay as built, and `@moq/net` alone. The media layer and the players
(`@moq/hang`, `@moq/watch`) expect their own catalog and container, and `@moq/publish` pulls in a video library; our pieces are
already MP4 fragments with a clock in them, so a track of groups carrying our bytes is the shortest path. Wire layout used (see
`scripts/moq-spike-browser.mjs`): a broadcast with two tracks. `init`: a new group before every media group, frame 0 = JSON
`{codec, pieceMs, mode}`, frame 1 = the opening part. `media`: in whole-piece mode one group per piece with one frame (the piece's
bytes, untouched); in frame mode one group per keyframe run with one frame per video frame (a one-sample MP4 fragment: same boxes
and flags as `video-mux.ts` `segmentOf`, built by `chunkOf`). The viewer subscribes to groups in order, appends each frame to a
media source buffer and plays. The control viewer (`httpViewer` in the same file) uses the same player code (`makePlayer`) and
gets its pieces over HTTP from the stand-in.

### The pieces are the creator page's own

The publisher (`scripts/moq-spike-publish.mjs`) opens the web app's `/live-test` page in headless Chromium and uses the same
modules the creator page uses: `live-source.ts` (the test picture with the clock), `live-parts.ts` `chooseFamily` (so H.264 is
picked as it is for a real live), and in whole-piece mode `live-encode.ts` `LiveEncoder` itself. Its `onPiece` goes to MoQ where the
creator would send an HTTP PUT. In frame mode the same encoder settings are used but the output of the encoder is cut into
one-sample fragments by a small loop in the script (the creator's own writer closes a piece only when the next keyframe arrives); it
loads the muxer from the checkout the script sits in. The publisher runs inside Chromium, not in Node, because Node has no
WebTransport; its connection to the relay is QUIC. It was not teed from the creator's HTTP uploads (the creator would need a second
helper address that a script forwards; skipped because it adds a hop to the measured path). The HTTP rows are measured with the
existing stand-in and the real creator and viewer pages, unchanged, except that a dev server that serves the same web app has the
viewer's buffer (`edgeHold` in `live-session.ts`) set to 1 for the "1 piece" rows (a transform in the script; nothing in the
repository changed), and that 0.5 second pieces are added to the page's select by a script run on page load (the page takes any
whole number of milliseconds).

### Measuring

`scripts/moq-spike-measure.mjs`: a viewer page reads the clock squares from the picture on screen (`clock-code.ts` `readClock`,
`lateByMs`) every 250 ms on the same computer's one clock. Each case runs in its own process (its own relay, browser and dev
server); the cases of a pass run in the order of the list, and `--repeat 5` runs the list five times, so a pair sits next to each
other in time. Four viewers join one after another against one running live; each gets 4 s to settle and then 12 s of readings
(48). Delay = now minus the time in the picture. First picture = from the press of "watch" (shipped viewer: opening the link,
which includes loading the page; bare viewers: calling the viewer in a page that already holds the script) to the first picture
whose clock could be read. Bad network (`--shape bad --lines 360`): a UDP shaper in front of the relay port (200 ms round trip as
100 ms each way, 3 % random loss each way, a 2 Mbit/s queue that drops past 400 ms), and a TCP shaper in front of the stand-in
(delay and rate only) with a kernel iptables rule dropping 3 % of packets each way on that port. The TCP shaper has one 2 Mbit/s
lane for each direction shared by all connections, and holds its sender when 400 ms are queued (TCP cannot drop bytes in user
space, so that stands in for the full buffer that slows a TCP sender); the earlier version gave every connection its own lane and
an unbounded queue, which favoured HTTP. `--loss 0` runs the same shapes with no loss at all, to tell queue overflow from loss.
Neither shaper is tc netem: this kernel is built without it, and Chromium's network emulation does not cover WebTransport. Only
the viewer's path is shaped.

### What failed on the way

- A first connect failed with "Opening handshake failed" and no packet on the wire. The cause was in Chromium's network log:
  `ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS` (a page it does not know to be local may not open a local address). A page made up
  with a request interceptor counts as such a page; a page served by a real server on 127.0.0.1 does not. Also the name
  `localhost` did not open while `127.0.0.1` did (likely IPv6 first), so the relay's address is `https://127.0.0.1:<port>`. A later
  cause of the same message is an expired test certificate (see Reproducing).
- The web page's content security policy refuses an inline script, so the bundle is run with the browser's evaluate call.
- The relay refuses to start when the environment has a variable starting `MOQ_`, so the scripts' own variables are
  `SPIKE_MOQ_*`.
- A first batch of runs was stopped by hand after the node process had grown to 8.5 GB while holding a half-second piece case
  (a relay log string that grew had been kept, which is capped now at 20 kB; that was not the cause: a later single-process run
  of eight cases reached 9.6 GB). I stopped the browsers with `pkill -f` on the browser's path instead of by pid; no other
  session's browser was seen to die, but that command can reach any browser of that build on the machine.
- A killed script used to leave the relay, the stand-in and the iptables loss rules behind (a `finally` block does not run on a
  signal). The scripts now stop them on SIGINT, SIGTERM and SIGHUP (`moq-spike-cleanup.mjs`), checked by killing a run while the
  rules were in place. A SIGKILL cannot be caught: see TRY-IT part 19 for what to look for.
- `moq-cli` (the relay project's publish tool) was started in the same build and stopped: it was not needed.
- The first run of HTTP at 0.5 s failed to add the option to the select (the page reloaded and dropped it); fixed by adding it as the select appears.
- The first version had the frame-by-frame publisher load the muxer by an absolute path of the author's checkout, so frame rows
  failed on any other checkout; it is built from the script's own location now.

### Reproducing

See `TRY-IT.md` part 19. The scripts: `moq-spike-lib.mjs` (certificate, relay as a child process, the esbuild bundle),
`moq-spike-cleanup.mjs` (stops what the scripts started, on a signal), `moq-spike-browser.mjs` (what runs in the page),
`moq-spike-publish.mjs` (publisher), `moq-spike-measure.mjs` (the table), `moq-spike-fanout.mjs` (viewers against one relay),
`moq-spike-shaper.mjs` (delay, loss, rate). Everything third-party (the relay binary, the npm packages, the bundle, the
certificate) lives in one work directory outside the repository (`SPIKE_MOQ_WORK`). The raw results are kept in
`docs/next-version/moq-spike-runs/` (`clean-interleaved.json`, `bad-interleaved.json`, `bad-no-loss.json`, and the first single
runs as text). The test certificate is ECDSA, valid 10 days, for 127.0.0.1 and localhost, and is **reused for up to 5 days**
and then made again (so an old work directory does not serve an expired one); to force a new one delete `cert.pem` and
`key.pem` in the work directory. The browser is given the certificate to pin (WebTransport `serverCertificateHashes`); nothing
turns off certificate checking. The key stays on disk in the work directory between runs.

</details>
