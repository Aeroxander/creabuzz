# Can independently run relays carry our live video? A measured spike on a network of Media over QUIC relays (12 December 2026)

**Question:** "You are testing if we can create a MoQ decentralized relay network?"

**Short answer: yes, with caveats.** `MOQ-SPIKE.md` used one relay. This spike put three stock relays in a row (A, then B, then C),
each configured as if a different person ran it: its own address, certificate, key, config file and list of relays it dials. The
creator page's own encoder published into A; a headless Chromium viewer on C played it. Read every number as "one computer, loopback,
no camera, no screen, no phone": see "What was NOT measured".

- **It carries the live, and the trust model survives the trip.** A viewer on C played the picture published into A with every
  piece byte for byte the one sent (every piece every viewer received matched one the creator sent: 72 of 72 in each 1 s run, 137 to 140 of the same in each half-second run). A relay in the middle that flipped a byte, dropped a piece, replayed
  an old piece or an old head was caught by our own viewer code (`LiveSession`: the head's signature and chain, each piece's hash).
  A backers-only (sealed) live went through three relays unchanged and opened at the far end.
- **Extra relays add no delay we could measure on one computer; with a stand-in for distance (40 ms each way) they added 0.08 and 0.05 s.**
  1 s pieces, two-piece buffer: 2.06 s on A, 2.06 s one hop away, 2.06 s two hops away (loopback has no distance). With 40 ms each way
  on every relay-to-relay link: 2.05, 2.13 and 2.18 s (two passes of four joins a row; no control row for the delay program, so no per-hop cost is quoted).
  The first picture after a click comes at about 0.33 s or about 1.1 s with whole pieces, depending on where in a piece the join lands, so it is given as counts
  and not as a middle. **Whether distance makes a join slower was not shown**: the viewer on A alone had 4 of 20, 5 of 8 and at least 11 of 20 fast joins in three different runs.
- **A relay sends one copy to each relay below it, not one per viewer.** 20 viewers on C: A to B 343 KB/s, B to C 343 KB/s, C to the
  viewers 6,815 KB/s. One viewer on C: the same 342 KB/s on the links between relays.
- **Stock gives the plumbing; the network around it is ours to build.** Stock relays pull a broadcast from a neighbour on demand, learn
  of it within one 20 ms poll on loopback (63 ms through one relay and 103 ms through two with 40 ms each way), and drop it about 0.8 s after the publisher goes
  (853 and 899 ms through one and two delayed relays). They check path-scoped tokens, so a stranger cannot publish
  under our name on a relay whose operator turns that on. They do **not** keep a list of operators, tell a viewer which relay to use, measure who is up, or stop an operator
  from dropping a stream. Nothing can stop that; multiple routes make it survivable.
- **A middle relay that dies is survivable with a second route, not without one.** Killed B (two runs per row): with a second link configured on C, stock
  routing re-routed by itself and the picture was back after 5.3 s in both runs (6.0 and 5.3 s with the process frozen instead of killed); with only B as C's route, a plain viewer froze for the rest
  of the run, and a viewer that knows a second route dialled the second route 2.3 to 3.2 s after the kill with no freeze over 1.5 s in any of four runs. The viewer in that proof is a spike stand-in, not the shipped viewer's code.

**Recommendation: yes, we can build a decentralized relay network, with caveats, and it is not yet worth building.** The caveats:
real internet distance between operators was not measured; every operator needs UDP on port 443 and a public certificate;
Safari and phones were not tried; the operator list, relay choice and health checks do not exist and would be ours; and
how operators are paid waits for the owner's answer. The smallest next build and its triggers are in "Recommendation".

## The numbers

Same video, same method as `MOQ-SPIKE.md`: the creator page's own encoder (H.264, 1280x720, 30 frames a second, about 2.6 Mbit/s) on the
test picture with a clock burned in, a headless Chromium 158 viewer reading the clock back from the decoded frame every 250 ms
(**paint to decode, not glass to glass**). **4 viewers join one after another, 12 s each (48 readings). Each row was run 5 times**
(frames: 3; 40 ms stand-in, whole pieces only: 2), the cases of a table taking turns, so 20 joins per row (frames 12, stand-in 8). The unit is the median of
one join; the table gives the middle of those medians and the lowest and highest. Every middle in this document is made by one function
(`median` in `moq-spike-lib.mjs`: the mean of the two middle values when the count is even) in `scripts/moq-network-tables.mjs`, which prints the
tables below from the raw files; the first-picture columns are counts, not middles. Raw files: `moq-network-runs/`.

**Delay by distance in relays, seconds late (clean loopback, no delay between operators):**

| Viewer on | Extra relays between it and the creator | 1 s pieces, 2 loaded first | 0.5 s pieces, 1 loaded first | Every frame as made, 0.1 s loaded | First picture within 0.5 s of the click (1 s pieces / 0.5 s pieces / frames) |
|---|---|---|---|---|---|
| A | 0 | 2.06 (2.05 to 2.11) | 0.82 (0.60 to 1.04) | 0.61 (0.27 to 1.03) | 4 of 20 / 20 of 20 / 12 of 12 |
| B (A to B to C) | 1 | 2.06 (2.04 to 2.09) | 0.72 (0.59 to 1.01) | 0.78 (0.49 to 0.89) | 5 of 20 / 20 of 20 / 12 of 12 |
| C (A to B to C) | 2 | 2.06 (2.04 to 2.09) | 0.91 (0.60 to 1.04) | 0.60 (0.48 to 0.77) | 7 of 20 / 20 of 20 / 12 of 12 |
| C (B and C both dial A: "star") | 1 | 2.06 (2.04 to 2.08) | not run | not run | 4 of 20 / not run / not run |

How to read it:

- **Whole pieces: the three hops read alike (2.06 each), within the spread of one row (0.04 to 0.06).** The one-relay row of `MOQ-SPIKE.md` read
  2.04 on the same method, and an earlier run of these same rows (5 passes; log kept as `earlier-run-pieces-1000-2.log`, its raw file was replaced by the rerun
  that the table uses) read 2.04 to 2.05. On loopback a hop costs well under 0.02 s.
- **The half-second and frame rows are noisy and show no pattern by hop.** Every half-second row spans 0.6 to 1.05 (a one-piece buffer
  stalls easily: 4 to 11 stalls in a pass). Frame by frame drifts upward inside a join window (a pass read 0.48, 0.55,
  0.61, 0.70 for its four joins). The spread between runs on this machine is bigger than any hop effect we could see:
  the one-relay frame row of `MOQ-SPIKE.md` read 0.37 (0.26 to 0.57, 20 joins); the same script run again later read 0.54 (0.35 to 0.81), **one pass of 4 joins**
  (`one-relay-frames-rerun.log`); and an earlier run of the three frame rows here (2 passes, `earlier-run-500-and-frames.log`) read 0.84 to 1.01 on A, against 0.61 above.
  What the rows do show is that the stock chain carries frame-by-frame mode through two relays with no errors.
- **First picture, whole pieces, takes one of two values, so it is counted and no middle is quoted.** A join shows its first picture at about 0.33 s (fast: within 0.5 s)
  or at about 1.1 s, depending on where in a piece it lands; the first join of each pass (cold: no viewer was on that relay before it in that pass) read 0.63 to 0.90 s on every row.
  The count of fast joins moves on the same row between runs: the viewer on A had 4 of 20 here and, in the earlier run, a middle of 20 first-picture times of 0.32 s, which needs at least 11 of 20;
  the viewer on C had 7 of 20 here and 12 of 20 in the five-pass run used for the relay-cost table below. Joins in a pass come at a near-constant cadence, so their places inside a piece are shared:
  a row is about 2 independent samples a pass, not 4. Frame by frame and 0.5 s pieces were fast in every join (0.33 to 0.41 s and 0.32 to 0.45 s). `MOQ-SPIKE.md` says 0.33.
- **Do not compare these with glass-to-glass figures.** The clock is stamped at the creator's paint and read at the viewer's decode.

**1 s pieces, loopback: first picture of warm joins (second to fourth of a pass) and of cold ones (first of a pass), seconds:**

| Viewer on | Cold first joins (5) | Warm joins within 0.5 s | Other warm joins |
|---|---|---|---|
| A | 0.65 to 0.86 | 4 of 15 | 0.90 to 1.34 |
| B | 0.63 to 0.86 | 5 of 15 | 1.08 to 1.36 |
| C | 0.63 to 0.90 | 7 of 15 | 1.08 to 1.33 |
| C (star) | 0.85 to 0.86 | 4 of 15 | 1.08 to 1.35 |

**What a hop adds when the hop has distance.** The relays were run again with every relay-to-relay link going through a small delay
program (40 ms each way, nothing else: no loss, no rate limit; viewers and creator not delayed). This stands in for operators far apart;
it is not a measurement of a real network. Only the whole-piece rows were completed (2 passes of 4 joins; the frame rows at 40 ms stopped after one pass on B and C and are not reported; they stay in the raw file).

| Viewer on | Extra relays | 1 s pieces, 2 loaded first: delay (lowest to highest of 8 joins) | Added by this hop (difference of middles) | Cold first joins: first picture (s) | Warm joins within 0.5 s | Other warm joins: first picture (s) |
|---|---|---|---|---|---|---|
| A | 0 | 2.05 (2.03 to 2.05) | | 0.84, 0.82 | 5 of 6 | 1.09 |
| B | 1 | 2.13 (2.09 to 2.13) | +0.08 | 2.00, 2.00 | 1 of 6 | 1.14 to 1.40 |
| C | 2 | 2.18 (2.16 to 2.20) | +0.05 | 1.91, 1.65 | 0 of 6 | 1.23 to 1.49 |

- **Delay.** The two steps are +0.08 and +0.05 s, from two passes a row; the rows themselves span 0.04 s, as large as the second step. For a push path the expected cost is about one way (40 ms) a hop,
  and the first step is twice that; neither is explained. There is no control row with the delay program in the path at 0 ms, and the delayed rows ran 1.5 to 2.5 hours before the loopback rows,
  so no per-hop cost is quoted. "A round trip a hop" is a model, not something measured; what was measured is 0.05 to 0.08 s more delay for each 80 ms of round trip, 2 passes.
  The announce run below gives a check on the delay program itself: broadcasts became known 40 ms later per hop, as one way of 40 ms predicts.
- **Joining: not shown.** Warm joins on B and C were mostly slow (1 of 6 and 0 of 6 within 0.5 s) against 5 of 6 on A, but the same viewer on A ranged from 4 of 15 warm joins on loopback to 5 of 6 here
  (and at least 11 of 20 joins in an earlier loopback run), joins in a pass share their place inside a piece, and each row is about 2 independent samples a pass. The cold first joins are the only
  difference that stands out (B 2.00 and 2.00, C 1.91 and 1.65, against 0.84 and 0.82 on A, and 0.63 to 0.90 on every loopback row), with two samples a row; it mixes distance with a relay that has to
  ask its upstream for a viewer with no earlier one, and it was not separated. Showing a distance effect on joining needs at least 5 passes at 40 ms interleaved with 0 ms passes, and a random start for each join.

**What it costs a relay, and what flows between operators** (one viewer on C in the chain, 1 s pieces, 5 passes of 4 joins; the middle of the passes; the byte rates cover the whole run of about 69 s,
UDP with IP headers, 1 KB = 1,000 bytes; CPU is a share of one core, stored to 3 decimals):

| Relay | CPU (lowest to highest of the passes) | Memory | Receives | Sends |
|---|---|---|---|---|
| A (publisher side) | 0.005 (0.005 to 0.005) | 48 MB | 355 KB/s from the creator page | 358 KB/s to B |
| B (middle) | 0.004 (0.004 to 0.004) | 53 MB | 358 KB/s from A | 356 KB/s to C |
| C (viewer side) | 0.005 (0.005 to 0.005) | 53 MB | 356 KB/s from B | 357 KB/s to the viewer |

All 360 pieces the viewers received in these 5 passes were byte for byte one the creator sent (`identical`, in `relay-cost-3-decimals.txt`). The three relays read the same CPU within the noise of the 3-decimal reading
(the fan-out run, 20 s, no decoding viewer: 0.005, 0.004, 0.004); the earlier tables rounded CPU to 0.01 and showed 0.01, 0 and 0.01, which was rounding. The frame-by-frame rows (older runs, rounded to 0.01) read 0.02 to 0.03 on A,
which is several times more than whole pieces on the relay that receives the creator's stream.

**One copy per downstream relay, not one per viewer** (a creator page publishes into A for 20 s; viewers only count bytes):

| Shape | Viewers (where) | A to B | A to C | B to C | C or B to the viewers | CPU of the viewer-side relay |
|---|---|---|---|---|---|---|
| Chain | 1 on C | 342 | 0 | 342 | 339 | 0.004 |
| Chain | 20 on C | 343 | 0 | 343 | 6,815 | 0.030 |
| Chain | 2 and 20, half on B, half on C | 344 | 0 | 344 | 342 on each of B, C (2); 3,414 on each (20) | 0.015 on each (20) |
| Star | 1 on C | 0 | 344 | 0 | 342 | 0.003 |
| Star | 20 on C | 0 | 345 | 0 | 6,859 | 0.027 |
| Star | 2 and 20, half on B, half on C | 345 and 363 | 345 and 363 | 0 | 342 each (2); 3,599 on C, 3,588 on B (20) | 0.015 on each (20) |

Rates are KB/s (1 KB = 1,000 bytes), averaged over 20 s (the table above averages about 69 s, so its rates differ by a few per cent); creator to A was 349 to 372 in these runs. **The links between relays carry the stream once
(about 350 KB/s, 2.8 Mbit/s) whether 1 or 20 viewers are below; the relay that faces viewers carries 20 copies.** In the star, a relay with no
viewer (B in the single-viewer star row) pulled nothing: relays fetch on demand. No viewer had an error. CPU per viewer is 0.0015 of a core,
the same figure `MOQ-SPIKE.md` found for one relay and 100 viewers.

**How fast a broadcast becomes known across relays, and how fast its end does** (10 trials per row, a poll every 20 ms, milliseconds; the polls and the publisher use the relays' WebSocket door,
the links between relays are QUIC; "between" is the number of relays between the publisher's and the poller's):

| Published on | Looked up on | Relays between | Known after, loopback | Gone after, loopback | Known after, 40 ms each way | Gone after, 40 ms each way |
|---|---|---|---|---|---|---|
| A | A | 0 | 23 (22 to 30) | 810 (803 to 817) | 23 (22 to 30) | 810 (808 to 816) |
| A | B | 1 | 22 (22 to 27) | 809 (804 to 812) | 63 (61 to 67) | 853 (847 to 860) |
| A | C | 2 | 23 (22 to 29) | 815 (807 to 823) | 103 (102 to 105) | 899 (884 to 908) |
| C | A | 2 | 24 (22 to 26) | 812 (804 to 830) | 103 (102 to 108) | 892 (888 to 894) |

On loopback "known after" is the poll floor (one 20 ms sleep after a first failed lookup, plus the call): 22 to 23 ms for 0, 1 and 2 relays cannot show whether a hop costs 1 ms or 15 ms; it shows at most one poll.
With 40 ms each way the figure rises by about 40 ms a relay (63 and 103), which the poll floor no longer hides. "Gone after" is the stock 800 ms grace before a route with no publisher is withdrawn, plus about 40 ms a relay at 40 ms.
The star gave the same on loopback (24, 24, 23 and 24 ms; 807 to 814 ms).

## Failure and trust: four proofs

Each is a script that prints one line per case, then runs the same case with **one guard taken out and must see it fail**. A proof whose
guard-removed run does not fail does not pass. A guard-removed leg counts only if it ran to its own verdict (the child process printed its facts and a verdict that agrees with its exit code),
the guard was found and took effect, and the leg failed with that guard's own symptom (a tampered piece taken; the old head accepted and nothing refused; a clear piece on the wire; the stranger's content seen on the relay left open).
A crash, a relay that would not start, a timeout, or a failure for another reason ends the proof without a pass (exit code 2 for the first three). All four passed. Raw output: `moq-network-runs/proof-*.txt`.

| Proof | What it shows | Result | Guard removed, and what then happened |
|---|---|---|---|
| **4a. Middle relay B killed while a viewer on C watches** (real encoder, headless Chromium, 45 s) | A viewer that knows a second route (C, then A) moves; a plain viewer does not; stock routing's own behaviour is measured. The viewer is a spike stand-in (see below), so this shows the network can be re-routed, not that the shipped viewer does it | PASS | Not a creaton-core guard: the spike viewer's own route list removed. The plain viewer's picture froze for 43.9 s and 43.7 s (two runs), never came back |
| **4b. A relay that tampers** (real `LiveSession`, five attacks) | Flipped byte, dropped piece, an old piece under a new name, an old head again: no piece that differs from the creator's reached the player | PASS | Hash check removed: the viewer took the flipped piece. Chain check removed: the old head was accepted and nothing was refused |
| **4c. Backers-only (sealed) live through A, B and C** (real sealer and opener) | Sealed bytes identical at the far end; a backer opened 6 of 6; a stranger saw a calm lock; no clear piece on the wire | PASS | Sealer made to hand pieces back unsealed: a clear piece was seen on the wire and the proof failed |
| **4d. A stranger publishing under our name** (14 cases, 3 legs with a relay left open) | With a path-scoped token the creator publishes; no token, a token for another path, a token signed by another key and an expired token were refused on A, B and C (the stranger's content was seen nowhere, and the relay closed the session) | PASS | Auth removed from one relay at a time: exactly the cases aimed at that relay failed with the stranger's content seen (4 on A, 4 on B, 5 on C), and the other cases still passed |

**4a, in numbers.** B was killed with SIGKILL after the viewer had played 12 s, then also frozen with SIGSTOP (a link that goes silent:
a killed process on one computer gets an immediate answer from the kernel, a frozen one does not). **Two runs per row**, the second a rerun later in the same session; the moment of the kill inside the piece cycle was not controlled in either (raw: `proof-failover-run2.txt`, `failover-silent-link-run2.txt`). Each cell gives the first run, then the second.

| Setup | What happened | Picture frozen | Picture back | How live it was afterwards |
|---|---|---|---|---|
| C dials B (price 1) and A (price 5); plain viewer on C; B killed | stock routing moved C to A by itself; the viewer did nothing | 4.25 s, 4.25 s | 5.31 s, 5.32 s after the kill | 1.1 s, 1.2 s late (was 2.05) |
| The same, B frozen (silent) | the same | 4.0 s, 4.25 s | 5.96 s, 5.32 s | 1.1 s, 1.1 s |
| C dials B only; viewer holds two routes (C, then A); B killed | after 3 s without a new piece the viewer dialled A (0.15 s) | no freeze over 1.5 s, in both | dialled A at 2.4 s, 3.2 s | 1.4 s, 1.3 s late (was 2.07) |
| The same, B frozen | the same | no freeze over 1.5 s, in both | dialled A at 2.4 s, 2.3 s | 1.3 s, 1.4 s |
| C dials B only; plain viewer; B killed | C's session to the viewer ended with an error at 13 s; nothing else happened | 43.9 s, 43.7 s, until the end of the run | never | |

What the viewer code has to do: remember a list of relays for the live, treat "no new piece for 3 s" as a dead route, and dial the next
one for the same broadcast name (`resilientViewer` in `moq-network-browser.mjs`: about 150 lines, the part that differs from a plain viewer is the list and
the 3 s rule). With a two-piece buffer the move was hidden in all four runs: no gap over 1.5 s showed although the move took 2.3 to 3.2 s (the kill landed at different places in the piece cycle; shorter freezes would not show, since the detector counts only gaps over 1.5 s). The margin was not measured and not tried at other buffer sizes. The viewer re-joins near the live edge, so
it ended up closer to live than before. **Stock re-routing needs a second link configured on the viewer-side relay; it does not appear
by itself from a list of relays.** Stock re-routing brought the picture back after 5.3 s in both runs (process killed) and after 6.0 and 5.3 s (process frozen): a range, from two runs.
The clustering page documents two timers: a silent peer is dropped after the QUIC idle time (10 s), and a link not heard for twice the ping interval (derived from that time) is marked stale, its routes ranked as draining, so a subscribe prefers another path before the idle timeout.
The measured 4 to 6 s fits the demotion; we did not isolate it (no run with the ping interval or the idle time changed), and a real network may be slower.

**The failover viewer is a spike stand-in.** `resilientViewer` is a route list and a 3 s stall rule around the earlier spike's bare player (`moq-network-browser.mjs`). Its picture does not go through `LiveSession`: no signed-head chain or hash check runs in 4a,
and the "guard" removed in the plain leg is that route list, not creaton-core code (4b and 4c remove real creaton-core code). 4a shows that a viewer that holds two routes can be moved to another relay while the picture keeps its clock; it does not show that a route switch keeps the
head chain and the hash checks working (a fresh head stream after a switch, a `skipped` head, a resync). A leg that kills B under `watchOverMoq` with two route URLs and checks `LiveSession` afterwards was not built.

**4b, what was and was not exercised.** The viewer is the real `LiveSession` from `packages/creaton-core/src/storage/live-session.ts` with the real head
checks (`live-head.ts`) and the hash check (`video-list.ts`), run in Node over the relays' WebSocket door (Node has no WebTransport); the creator side
signs real heads over made-up bytes (`MadeUpLive`), not camera pictures. A stock relay does not alter bytes, so the tamperer is a small agent that reads the live
from A, changes it and publishes it into a stock relay M that C trusts as its only upstream: to C and the viewer it is exactly an upstream relay serving other bytes.
Results: honest control 8 of 8 pieces; flipped byte, 1 refused, and the piece came from the HTTP stand-in (8 of 8); dropped piece, taken from HTTP after a 1.5 s wait,
nothing wrong shown; an old piece under a new name, refused by hash; an old head again, refused by the chain check with the reason `old` for that very head (the proof checks the answer the viewer gave to the replayed head's own id, and that the viewer did not hold it afterwards; the viewer saw 8 of the 9 heads sent, so one real head was lost on the way, which caused a second refusal, `skipped`, and a resync, which is not counted as the guard working; the viewer carried on);
all three attacks at once with no HTTP path: the viewer showed pieces 1 and 2 only, counted its refusal, and ended in "trouble", never in a wrong picture; with the HTTP
path as second source all 8. **A relay can still withhold or delay; it cannot make us play a wrong piece.**

**How a shipped MoQ viewer would verify.** The previous spike's MoQ viewer checked nothing before playing. A shipped one does not need new checks: it feeds `LiveSession` from
the tracks. Heads arrive on a `head` track and go to `session.applyHead(text)` (signature and chain: `checkNext`); pieces arrive on a `file` track named by their hash and are
handed to `LiveSession`'s `fetchBytes` seam, which answers "the bytes for this hash"; `session.take()` returns a piece only after its length and hash match what the head names
(`partMatches`). The glue is `watchOverMoq` in `scripts/moq-network-live.mjs` (about 60 lines). The same `hosts: ["moq", "http"]` list gives the HTTP fallback.

**4d, the token scheme.** A token is a signed JWT whose `root` is the part of the broadcast tree it covers and whose `publish` and `subscribe` lists say what its holder may do below
that root (a prefix covers itself and everything beneath it, not a sibling: `foo` covers `foo/x`, not `foobar`). The creator's token is `root: live/creator, publish: [""]`; anyone may
subscribe under `live`. Relays ask a stock auth server once per session; the server checks the token against the path the session dialled. The proof has 14 cases, each with a broadcast name of its own:
the creator's token on A (a viewer on C saw the creator's content), four strangers (no token, a valid token for `live/stranger`, a token signed by another key, an expired token) each on A, on B and on C,
and a stranger who takes our name over on C while the creator is live on A. A viewer reads from the relay the stranger dialled (and from C when that is A or B) **while the stranger is publishing**; a case is refused only when no viewer saw the stranger's
content and the relay closed the stranger's session. All 14 passed on the network with auth on every relay. Then three legs with auth removed from one relay (A, then B, then C): in each, exactly the cases aimed at that relay failed with the
stranger's content seen (4 on A, 4 on B, 5 on C, the take-over case being aimed at C), and every other case still passed, so each of the 13 stranger cases has a positive control that shows it can fail.
**Auth protects the relays of operators who turn it on; it does not protect a viewer from a relay that does not**, which is why the viewer's own signature and hash checks matter more (4b).

**What 4d does not cover: admitting a relay as a peer.** The relay-to-relay links in this proof were anonymous subscribers: relays dialled each other with no token and no link grant, and the auth server's anonymous rule let them pull under `live`. A pinned certificate
hash only lets the dialling relay check the listener; it does not control who may link in. The moq.dev sign-in page says a peer with a `link` grant has its announcements counted as cluster routes, and one without it counts as ingest; neither was run. So 4d
says nothing about a hostile operator who is admitted as a peer and announces `live/creator`: such a peer is trusted for its announcements, and the viewer's own checks (4b) are the only defence against it until this is tested.
Not tried either: a key set of many creators' keys (JWKS), the cluster token or certificate a relay can present to a peer, and an auth server that reads our chain.

## What stock gives us, and what we would build

| Need | Stock relay 0.22.2 | We would build |
|---|---|---|
| Relays pull a live from each other | Yes. A relay lists the relays it dials; a broadcast is pulled on demand and cached; loops are cut by a hop list, equal paths broken the same way everywhere | Nothing |
| Know which relay has which broadcast | Yes, by announcement through the links (within one 20 ms poll on loopback; 63 and 103 ms through one and two relays at 40 ms each way; 810 ms and more to go) | Nothing |
| Which relay does a viewer use | **Nothing.** A viewer dials a URL it is given; a relay never directs a viewer elsewhere | A list of relays per live and a rule to choose from it |
| Who is an operator, and how do others find them | **Nothing built in.** A relay dials only the peers in its config (or a peers URL the operator names, or neighbours on a local network); no list of public relays exists that we found | An operator list: signed by us at first, on-chain with a stake later |
| Is a relay up and fast | Only its own `/nodes` page for peers it dials | Probes and viewer reports, and a rule that drops a bad relay from the list |
| Who may publish under a name | Yes: path-scoped tokens, a key or key set, or an auth server (4d: 14 cases, each with a positive control) | Which keys the operators trust (all creators' keys), and issuing tokens |
| Who may link two relays | **Read, not run:** a peer token with a link grant, or certificates. Our relays dialled each other as anonymous subscribers, each checking the other's pinned certificate hash (that checks the listener; it does not control who links in) | A way operators exchange certificate hashes and link grants, and a rule for who may announce a name |
| Failover | Yes, if the viewer-side relay has a second link (priced); two runs per row | Who gets to be a second link; the viewer's route list for the rest |
| Stop an operator dropping or delaying | **Nothing, and nothing can.** | Several routes, HTTP fallback, and measured uptime |
| Checking the bytes | Not a relay's job | Already built: the viewer's head and hash checks (4b) |

## Network-level view

**Operator registry.** Three options, smallest first.
1. *The creator names its relays* in the live's record (one to three URLs and a certificate hash). No registry; the creator carries the trust. Fine for a rehearsal.
2. *A list we sign and publish,* kept in step with the operators who ask to join. The viewer fetches it like the app's other lists.
3. *An on-chain list of operators with a stake.* An entry is an address, relay URLs, a region and a bond. This fits the owner's earlier decision that operators who hold shares and stake may run
   storage and key servers: relays can be the same operators and the same list can name all three jobs. **Open limit:** a stake can only be taken for what can be proven. A relay
   that serves a wrong piece cannot be proven wrong from the viewer's side, because, as far as we found, stock relays do not sign what they serve. So the accountability is measured uptime from our own probes,
   not slashing, unless relays are made to sign what they serve (which is not stock and not built).

**Discovery and selection.** The viewer reads the list, dials two relays near it at once (the first picture came at least 0.3 s after the click here: see the first-picture counts), keeps the first to answer and the other as a second route, and falls back to HTTP.
The rule "nearest healthy" needs a health signal we do not have yet: start with what the viewer itself sees (connect time, stalls) and a probe that plays a known stream through each listed relay.
The public discovery draft (`draft-jennings-moq-discovery-02`, expired, replaced by `draft-jennings-moq-uri`; DNS records for finding a relay by name) covers finding an endpoint, not trust, health or choice; it does not replace the list.

**What stops an operator from dropping streams.** Nothing, in a design with relays. What makes it survivable is more than one route per live, the HTTP path that stays, and a viewer that notices in 3 s and moves (4a).
A relay that drops or delays loses viewers and, once there is a registry, its place in the list. What a hostile operator cannot do is make a viewer play a wrong or old piece (4b) or
open a backers-only piece (4c).

**What it costs an operator.** UDP on port 443 reachable from the internet, a public certificate for a name (or a certificate hash that lives 14 days, which suits a test and not a service), one more
program to watch. Bandwidth is the stream's: about 2.8 Mbit/s (350 KB/s, about 1.26 GB an hour) for each downstream relay or viewer, and only that for a leaf's upstream link however many viewers it has. A leaf with 100 viewers
sends about 280 Mbit/s and takes 2.8 Mbit/s. CPU is small (0.03 of a core for 20 viewers) and memory about 55 MB. The expensive part is the viewers' bandwidth, as for any host.

**How it fits steps 5 and 6 of `LIVE-VIDEO.md`.** Step 5, replay, comes from the storage deals, not from relays: a relay holds a few seconds, and the hash-named pieces are the same files the replay uses.
Step 6, scale, has two carriers for the live edge: cacheable HTTP reads and mirrors (planned, works with any web cache) and a relay tree (this spike). The relay tree gives the same one-copy-per-downstream
behaviour for viewers who join through a relay and the same fan-out for a join storm, at the price of UDP and certificates for operators; the mirrors remain the fallback and the replay path.
The same operators could run both, and the same list could name both.

**Open decision, for the owner: how operators are paid.** How relay operators are paid (nothing, a fixed fee, or something else) is for the owner to decide; bandwidth is the main cost, about 1.26 GB an hour per downstream link.
Nothing was designed or built for it. Until the owner answers, this document assumes unpaid or fixed-fee operators.

## Recommendation

**Yes, with caveats: a network of independently run stock relays can carry our live video, and our trust model holds across it.** Not worth building before the triggers below, because the HTTP path
already works and a relay network adds an operator job (UDP, certificate, watching) and a list nobody keeps yet.

**The smallest next build** (the spike's own parts are the pattern; none of it ships today):
1. The creator page also publishes its signed heads and hash-named pieces to one relay as three tracks (`head`, `file`, `init`, the layout of `moq-network-live.mjs`), behind a flag. HTTP is unchanged.
2. The viewer feeds `LiveSession` from those tracks (`watchOverMoq`) with HTTP as second source, plus the route list and the 3 s rule (`resilientViewer`).
3. A short relay list in the live's record or in a list we sign; two relays run by two different people; one rehearsal across the real internet with the delay and the join time measured there.
4. After that, and only then: the on-chain list with stakes, probes for health, a key set of creators' keys on the relays.

**Triggers.** Build step 1 to 3 when (a) a second person is willing to run a relay with UDP on 443 and a certificate; (b) a rehearsal between two real places shows what a hop adds to the delay and to a join (the stand-in gave +0.08 and +0.05 s of delay and cold first joins of 1.7 to 2.0 s, two samples a row, with no control); (c) the owner has decided how relay operators are paid, or that they are not; (d) a product reason for lower delay appears (see `MOQ-SPIKE.md`);
and, for frame by frame, (e) the trust promise for frames is decided (a `MOQ-SPIKE.md` gate that this spike did not move). Do not build the on-chain list before there are three operators.

## What was NOT measured

- **Real internet distance between operators.** One computer, loopback. The "distance" rows are a 40 ms delay program (a user-space program with a timer), with no loss, no jitter and no rate limit.
- **What a hop costs, with controls.** No row with the delay program in the path at 0 ms, none at 20 or 80 ms, two passes at 40 ms, and the delayed rows ran 1.5 to 2.5 hours before the loopback rows. The per-hop steps (+0.08, +0.05) are unexplained.
- **Whether distance makes a join slower.** The first-picture counts are confounded by where in a piece a join lands, and the cold first joins mix distance with a relay asking its upstream. It needs 5 or more passes at 40 ms interleaved with 0 ms passes and a random start for each join.
- **Frame by frame at 40 ms.** The cases stopped after one pass on B and C; nothing is reported.
- **Phones, Safari and iPhone, Firefox, and the WebSocket (TCP) door as a viewer path in a browser.** Only headless Chromium 158 over WebTransport. The announce lookups and the Node proofs use the WebSocket door.
- **Many real viewers.** 20 viewers that only count bytes; one decoding viewer per join.
- **Hostile operators beyond the five tampering cases.** No relay that lies about announcements, floods, delays selectively, or strips a head only; no relay that serves the right
  bytes to some viewers and wrong ones to others; no denial of service; no relay admitted as a peer with a link grant that announces `live/creator`. The tamperer is a stand-in agent, not a modified relay.
- **Long runs.** Joins of 12 s, a failover of 45 to 60 s, no hour-long live, no relay restart in the middle of a live, no creator whose link drops.
- **Failover, repeated.** Two runs per row; the moment of the kill inside the piece cycle was not varied; the buffer size was not varied. Which stock timer produced the 4 to 6 s (the 10 s idle time, or the stale-link demotion at twice the ping interval) was not isolated.
- **The shipped viewer across a route switch.** Failover (4a) uses the spike's own viewer; no leg kills a relay under `LiveSession` and checks that heads and hashes keep working after the switch.
- **Stock options that were read about but not run:** a peers URL that relays poll, a peer token with a link grant, certificate links between relays, the `upstream` mark, listening for neighbours on a local network, a key set
  of many creators' keys, a token that two relays present to each other. Only a pinned certificate hash and a path-scoped token were exercised.
- **Real encoder pieces through the tamper and sealed proofs.** They use made-up bytes in real piece and head structure (real heads, real sealer); only the delay and failover runs use the real encoder in a browser.
- **Glass to glass, quality, bits, keyframe cost.** As before.
- **Operator pay, and anything about money.** Not looked at on purpose.

<details>
<summary>Technical details: sources and versions, topology, commands, files</summary>

**Software run.** `moq-relay` 0.22.2 (the stock binary, speaking moq-lite-07, ALPN negotiated as `moq-lite-07` on every link in the logs); `@moq/net` 0.22.1 in the viewers and the Node
clients; the reference token and auth-server library `moq-auth` 0.22.2 behind a 60-line front end (`scripts/moq-network-auth-tool`, not part of the repository's workspace); Chromium 158;
Node 24.15. Unchanged `moq-spike-*` scripts, with two exports added (`makePlayer`, `newState`) and a bundle entry argument.

**Sources read on 12 December 2026** (these describe the current docs; the config keys in this spike were run on 0.22.2, the options noted as not run were only read):
moq.dev relay documentation, clustering page (`doc.moq.dev/bin/relay/cluster`) and sign-in page (`doc.moq.dev/bin/relay/auth`); Cloudflare's MoQ pages (`developers.cloudflare.com/moq`,
blog post "An API for MoQ: provision your own isolated relays", 31 July 2026); the discovery draft `draft-jennings-moq-discovery-02` (5 September 2026; marked expired and replaced by `draft-jennings-moq-uri`). A search found no public community list of relays.
What they say, in short:
- **Clustering.** A relay dials only the peers in its `connect` list (or a `cluster.api.url` list, or LAN neighbours), never a URL learned from an announcement. Each broadcast has a hop list for loop
  cutting and shortest-route choice, with route choice by longest prefix, then lowest summed link `cost`, then fewest hops, then a fixed hash tie-break. A link's `token` or `?jwt=` or mutual TLS identifies
  the peer; `cluster.node` names a relay for its peers; `max_hops` is legacy (moq-lite-06 and older) and does not apply on moq-lite-07, which this spike ran; `upstream = true` stops traffic passing between two upstream links. A silent peer is dropped after the QUIC idle time
  (10 s); the ping interval is derived from that time (`quic.ping_interval` is left unset), and a link not heard for twice the ping interval is marked stale and its routes are ranked as draining, so subscribes prefer another path before the idle timeout;
  failover is seamless when routes share an identity and moq-lite-07 is on every link. A GOAWAY from a peer ranks its routes lowest.
- **Sign-in.** A token's claims are `root`, `publish`, `subscribe` (prefix lists; `""` means everything; an omitted list means nothing), `exp`, `nbf`, `iat`, `jti`; any other claim refuses the token. Keys: HMAC, RSA, ECDSA or EdDSA, as one key, a
  directory or a key set matched by `kid`. A relay either has `auth.public` (anonymous under a prefix) or `auth.url` (an auth server decides per session and may revalidate); a presented token is refused under public rules (not seen in our runs: tokens were accepted on a relay with `public = ""`). A peer with a `link` grant has its announcements counted as cluster routes; one without it counts as ingest (read, not run).
- **Cloudflare.** An anycast network with isolated relays you create by API or dashboard, each with a publish-and-subscribe token and a subscribe-only token; MoQ Transport drafts 14 and 16 (and 18 recommended on the product page); free during the beta. That is one company's relay network, not
  operators we do not control, so it is a model for the product, not for the decentralization question.
- **Discovery.** The IETF draft (`-02`, expired, replaced by `draft-jennings-moq-uri`) covers DNS records (SVCB, HTTPS, SRV) and local-network discovery for finding a relay endpoint; its security section is unfinished (as in `-01`) and it has nothing on health or choice.

**Topology and configs.** `scripts/moq-network-lib.mjs` writes one config per relay under `$SPIKE_MOQ_WORK/net/`: `[listen] bind = 127.0.0.1x:4443` with the relay's own `cert` and `key` (ECDSA P-256, 10 days),
`[web.http]` on the same address (the TCP door), `[auth] public = ""` (loopback tests; the auth proof uses `url = <auth server>`), `[connect] bind` and `[connect.tls] fingerprint = [...]` with the SHA-256 of each
peer's certificate (stock pinning: nothing turns off checking), `[cluster] node` and `connect = [{ url, cost }]`. Chain: B dials A, C dials B. Star: B and C each dial A. Backup: chain plus C dials A at `cost = 5`
(B at `cost = 1`). Addresses: A 127.0.0.11, B .12, C .13, D .14, E .15 (spare). Viewers in Chromium dial a relay's pinned certificate hash; relay-to-relay links are QUIC.

**Scripts** (`scripts/`): `moq-network-lib.mjs` (operators, topology, byte counters by iptables, CPU and memory from /proc, auth tool helpers), `moq-network-measure.mjs` (delay table, one case per process; it prints `identical`, the KB/s of each link, CPU and memory with every pass and in a second summary table, and n/a for the byte columns when the delay program is on),
`moq-network-tables.mjs` (prints the tables of this document from the raw files with one `median`),
`moq-network-fanout.mjs`, `moq-network-announce.mjs`, `moq-network-browser.mjs` (the route-list viewer), `moq-network-live.mjs` (signed, hash-named live over MoQ tracks, and the viewer around `LiveSession`),
`moq-network-break.mjs` (takes out one guard of the real creaton-core code for a broken-guard leg), and the four proofs `moq-network-proof-{failover,tamper,sealed,auth}.mjs`. The proofs run each leg as a child process (`runChild` in `moq-network-lib.mjs`), which a signal to the parent also ends; a relay port or auth port that is already in use stops a run before it starts.
Commands to reproduce: `TRY-IT.md` part 20.

**Raw files** (`docs/next-version/moq-network-runs/`): `hops-pieces-1000-2.json`, `hops-pieces-500-1.json`, `hops-frames.json`, `hops-with-40ms-per-hop.json` (readings of every join, bytes between operators and CPU/memory per relay,
`identical` = pieces received that equal one the creator sent; the frame rows in the 40 ms file are unfinished and not reported; bytes in it are not by operator and mean nothing; its CPU is rounded to 0.01 and the other three files' too),
`relay-cost-3-decimals.json` and `.txt` (the five-pass run with CPU at 3 decimals, from which the relay-cost table is made), `fanout-*.txt`, `announce-*.txt` (`announce-chain-40ms.txt`: the 40 ms run),
`proof-*.txt`, `proof-failover-run2.txt`, `failover-silent-link.txt`; and logs of earlier runs whose raw files were replaced by reruns: `earlier-run-pieces-1000-2.log`, `earlier-run-500-and-frames.log`, `one-relay-frames-rerun.log` (one pass of 4 joins).

**Counting.** Bytes are UDP with IP headers from iptables counters per ordered pair of addresses, which count and never drop. A joined viewer's own page traffic is in "client".

**What failed on the way.** A first failover proof marked the resilient viewer as failed because it had not frozen (no freeze means no "picture back" time); the pass rule now accepts "no freeze over 1.5 s"
and the proof counts a leg that crashed before measuring as a crash, not as a pass or as a working broken-guard leg. The stock-routing finding is reported, never a pass or fail.

</details>
