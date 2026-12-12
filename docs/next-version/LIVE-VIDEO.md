# Live video: a design note for the owner

Status: **design only.** No code, contract, crate or dependency was changed for this note, and nothing in it is metered
(no per-second or per-megabyte payment for lives; that waits for you). Written to be read by a product owner: section 1
is the whole story, section 2 compares the three ways we looked at, section 7 is what you must decide. Sections 3 to 5
are for the people who will build it and use engineers' words on purpose. Section 6 says where every number comes from
and which ones nobody has checked.

Read with [CREATE-STAKING.md](CREATE-STAKING.md) section 8.2 (stored video) and
[STORAGE-PRIVATE-AND-PAY.md](STORAGE-PRIVATE-AND-PAY.md) (private video).

**An honest warning about every number here.** All delay figures and all cost figures below come from arithmetic on
stated assumptions. None of them has been measured. The first build step exists to measure them. Treat the plan as "a
good bet to test in two weeks", not as a promise.

---

## 1. The short version

### What live would feel like

**For the creator.** They tap "Go live", allow the camera and the microphone, and they are live. Chat sits beside their
own picture and they see messages at once. They must keep Creaton open and in front while they are live (a phone that
locks or switches app stops the live; see the biggest risk below). When they tap End, the live turns into an ordinary
posted video, a replay, which they can Keep, trim or Discard.

**For the viewer.** They open a live from the feed and see the creator about **4 to 6 seconds behind real life** on a
good connection (7 to 10 seconds if we choose longer pieces). The page says "a few seconds behind". Chat is lined up to
the viewer's own picture, so a joke written when the creator did something lands right after the viewer sees it, not
before. A button "Back to live" is always visible if they pause or fall behind.

**What it is good for:** a creator talking to followers and reading chat, a Q and A where a few seconds of lag is fine,
a backers-only hangout. **What it is not good for:** auctions or quizzes where everyone must see the same instant, and
two-way video calls. Those need a different tool and are not planned here.

### The recommended approach and why

Going live is **the video we already have, played while it is still being made.** The creator's browser films,
compresses and cuts the video into 1-second pieces, exactly as it cuts 4-second pieces for an uploaded video today. Each
piece goes to the community server as soon as it is finished. Once a second, the creator's page signs a tiny note: "the
newest pieces are these, with these fingerprints". Viewers get the note, fetch the pieces, check each against its
fingerprint, and play. When the creator ends the live, the pieces already sent become the replay: the same list as any
posted video, just closed.

Why this one:

- **Nothing new to invent for the hard parts.** Replay, backers-only lives (the same scrambling and key desk as private
  video), checking pieces by fingerprint, the player, the Keep button and chat rooms are all reused.
- **No lock-in.** Any server that can hand out bytes by fingerprint can carry a live. A server that lies or dies loses
  its place in the list; it cannot change the video.
- **Fastest to try.** A person can try a first version in about two weeks, in two browser windows on one laptop, with
  a number on screen that says how many seconds late the picture is. No real server work, no wallet, no chain.
- **It is the slower of the options on delay**, and we say so plainly. The faster option (section 2) is a later
  "fast lane", not the base.

What it costs us: the community server carries the video bytes. One server on a 1 Gbit/s line feeds roughly 380
viewers of a 720p live, and it also does chat and everything else. Past that we need a public cache, storage operators
as copies, or both. The design leaves room for that (section 3.10) but it is not in the first build.

### The thin first slice, and what a person could try

One laptop, two browser windows, one small helper program (about 300 lines, not part of the real server).

1. Start the helper. Open Creaton in window A, press "Go live (test)". Pick the camera, or "test picture with a clock"
   (a moving picture with the current time burned in; no camera needed, and the delay can be read straight off the
   screen).
2. Open the link in window B. Within a few seconds a picture appears, with a small panel: seconds behind, pieces
   received, pieces refused.
3. Try the awkward things: slow the network in window B's developer tools; pause and press "Back to live"; open window C
   half way through and see it start at the edge; press "make the helper lie" and see one flipped byte refused.

**Working looks like:** ten minutes without a freeze, delay in the 4 to 6 second range (or we learn the real number and
adjust), and a changed byte never shown. About **1.5 to 2 weeks** of one engineer. At the end of week 2 we know the real
delay, what a keyframe each second costs in quality, and whether the encoder keeps up. That is the first decision point.

### The biggest risk

**A creator on a phone has to keep the page open and in front.** If the phone locks or the person switches app, the
page's encoder may slow or stop. Nobody has tested this on a real phone, here or in the research behind this note. If it
fails, "go live from your phone" is disappointing and we would either ship live for laptops first or build a native
capture path later. That is much better to learn in week 3 on two real phones than in week 12.

Second risk: the phone-first app (`app/`) has **no video code at all today**; all video code is in `web/` and
`packages/creaton-core`. The first slice is built where the encoder is. Moving screens into the phone-first app is a
separate porting job, not counted in the estimates below.

---

## 2. The three ways we looked at

| | **A. Live edge (recommended)** | **B. Media over QUIC** | **C. Helpers (viewers pass pieces on)** |
|---|---|---|---|
| In one line | Our existing video, still growing: 1-second pieces plus a signed running note | A new fast relay passes tiny pieces along the moment they exist | Same signed pieces as A from a small server, plus viewers share pieces with each other |
| Delay behind the creator (estimate) | 4 to 6 s (7 to 10 s with 2 s pieces) | about 1 to 2 s, maybe under 1 s | 6 to 12 s |
| New servers to run | None: a small new route in the community server | A new kind of server that speaks UDP, with its own certificates | A small server like A, plus a public address-finder |
| New things on the viewer's side | Almost none (a live variant of the player) | A transport library; iPhone needs the newest software for the fast path | Peer-to-peer code in every viewer's browser |
| Checked by fingerprint, cacheable, keepable by storage operators | Yes | No: pieces are signed one by one but not named by fingerprint | Yes |
| Replay | Almost free (the pieces are the video) | Only what the creator's browser kept | Almost free |
| Backers-only live | Same scrambling and key desk as private video | Same, plus its own per-piece signature | Same, but swapping pieces would show backers each other's network addresses, so off |
| Phones | Creator risk (page must stay open); viewer fine | Newest iPhones only for the fast path; slower fallbacks must be built | Phones cannot help carry; savings only from desktops |
| Standard maturity | Plain web video, settled | Still being finished; pin a version | Settled, but real peer-to-peer is hard engineering |
| Time to something a person can try | 1.5 to 2 weeks | 1 to 1.5 weeks (it reuses a stock relay we do not control) | 1.5 to 2 weeks (spent on the part we need least) |
| Time to a usable product (estimate) | 11 to 14 weeks | 7 to 10 weeks plus the app port | about 6 to 7 weeks without helpers or backers-only, plus 2 to 3 for each of those |
| Biggest weakness | Slowest of the three; server carries all bytes | New server kind; blocked-UDP networks need slower paths built anyway | Privacy (addresses visible to strangers); small saving at launch size |

Why A over B: B is the more fun feel, but it adds a whole new kind of server and a protocol still moving, needs three
fallback paths from day one (and the fallback is essentially A), and its pieces cannot be carried by ordinary caches or
storage operators. B's smaller total is real, but it is quicker partly because it reuses a stock relay, which is the
part we would not control. B stays as an optional fast lane later; the plan keeps the signed running note and the
fingerprint-named pieces independent of the carrier so it can be added without changing the format.

Why A over C: C's core is A with 2-second pieces, so it is slower, and it spends its first slice on viewer-to-viewer
sharing, which saves almost nothing at tens of viewers and, by its own estimate, only 30 to 60 percent at hundreds.
It also shows viewers' network addresses to strangers and turns ordinary browsers into carriers of video nobody
reviewed. We take a few good ideas from C (section 3.3, 3.8) and leave the sharing out.

Plan conflict to be aware of: [CREATE-STAKING.md](CREATE-STAKING.md) section 8.2 says live video is a later job done with
Media over QUIC and "under a second of delay". This note recommends something different (a few seconds, much simpler).
That is an intentional change of direction and you should confirm it (decision 1 in section 7). The VISION documents do
not mention live video at all (checked by search), so there is no stated product intent to contradict; they were not
re-read in full for this note.

---

## 3. The recommended design (A, "live edge"), in enough detail to build

Technical section. Paths are in this repo. "Reuse" means no change, "change" a small edit, "new" a new file or piece.

### 3.1 Moving parts

1. **Creator's browser:** camera and microphone in, signed pieces out.
2. **Community server (Rust, `crates/buzz-relay`):** a new bounded live route holding the newest pieces; carries the
   signed running note to viewers; ends a live when told to.
3. **Viewer's browser:** follows the note, fetches pieces from the server list, checks each, plays.
4. **Later, optional:** a public cache in front, and storage operators opting in as copies (section 3.10).

### 3.2 The files of a live

In stored video one file is a whole pack, and a pack's hash cannot be known before it ends. A live therefore has **one
file per piece, named by its hash**, plus one opening part ("init") per track. The pack, index and list the replay needs
are built at the end from the same bytes (section 3.7).

- Piece = one `moof` plus `mdat`, exactly as `PackWriter` makes a segment (`packages/creaton-core/src/storage/video-build.ts`,
  muxer `video-mux.ts`), 1 second long (a setting; slice 1 measures 1 s against 2 s). One picture track, one sound track
  (two requests a second per viewer).
- Each piece starts on a keyframe, so a lost piece is a clean gap.
- Live has **one picture size** in the first builds (about 720p, 2.5 Mbit/s). A second size (for example 480p) can come
  later from the creator's browser. Three sizes are not realistic from a phone (CPU and upload). Unlike stored video, the
  creator's machine decides how many sizes exist.
- Sound: reuse `sound-capture.ts`.

### 3.3 Records and event kinds

New kinds go in `crates/buzz-core/src/kind.rs` first, then `just regen-kinds` (repo rule). In this checkout the numbers
30316, 24400 and 24401 are not used by any constant in `kind.rs` (30315 is `KIND_USER_STATUS`). Re-check when building.

1. **Live session, addressable** (range 30000 to 39999, `d` tag = session id, stored, replaced about every 10 seconds
   and on any state change). It is the durable record. Tags: title, status (`live` or `ended`), starts, ends, piece length,
   one entry per track (codec string, width, height, bits per second, and the init part's hash and length), the servers
   to read from (names, https only, several allowed), the `h` tag of the chat channel, the session-key delegation
   (below), an optional access block for backers-only lives, and at the end the replay's list. It also carries the
   newest-pieces window, so a viewer who joins or reconnects reads it with an ordinary REQ or the existing `POST /query`,
   and the running note only has to be fast. Use the tag names of the public live-activity convention (`d`, `title`,
   `status`, `starts`, `ends`, `streaming`, `recording`) where they fit, so outside Nostr apps can at least list our lives;
   we use our own kind because that convention has no place for the piece window or the access block.
2. **Live head, ephemeral** (range 20000 to 29999: the relay passes it through Redis pub/sub and never stores it; the
   range check is `is_ephemeral` in `kind.rs`). One per piece, a second apart at 1 s pieces. Contents: session address,
   a sequence number, the id of the previous head, and the newest 8 pieces, each with length in ms and per track a
   hash and byte count (about 90 bytes a track, about 1.5 KB per head). Viewers check the signature and that the chain
   does not skip. Ordering is by sequence number and the id chain, never by `created_at` (which has one-second
   resolution).
3. **Chat:** no new kind. The existing channel message with the live's `h` tag, plus one extra tag giving the stream
   time (or piece number, whichever is simpler to test) the sender was watching. A viewer's chat view holds a message
   until the viewer's own playhead reaches that time; the creator's view shows messages at once. A viewer's reply therefore
   reaches the creator about one delay later than it was typed. That is a property of any delayed live.

**Rejected:** pieces inside events (the socket's frame limit is 512 KiB per `DEFAULT_MAX_FRAME_BYTES`, and base64 grows a
310 KB piece to about 417 KB before keyframe spikes); one stored event per piece (a database write a second per live and
hours of dead rows); heads by polling alone (a request storm and slower).

### 3.4 Who signs the heads: a delegated session key

Signing a head every second with a wallet or passkey tap is impossible. So: **the creator signs once, at go-live, with
their account key, a short note that authorises a throwaway session key** for a limited time. That note rides in the
live session record. The throwaway key, held in the page's memory, signs every head. If it leaks, the attacker can fake
that one live until the delegation ends, but cannot touch the account.

Recommended window: **2 hours, renewable** with a new account-key tap (decision 3 in section 7). A leak is then bounded
tightly. One design offered up to 12 hours; shorter is safer and a long live just needs one more tap.

**Found while checking the code, and it matters:** the relay refuses an event whose author is not the connection's
authenticated identity (`handlers/event.rs`, the check around line 706: "event pubkey does not match authenticated
identity", with gift wraps as the only exception). So a head signed by the session key cannot simply be sent over the
creator's normal connection. Three ways out, in order of preference:

1. **Heads travel with the pieces.** The creator's page posts each head to the live route with the same session-key
   HTTP auth it uses for pieces (the relay already has `KIND_HTTP_AUTH` 27235). The route checks the signature against
   the delegation in the session record, then the relay fans the head out to viewers through the same pub/sub it uses for
   ephemeral events. Needs a small Rust path that publishes without going through the socket's ingest. Recommended.
2. The creator's page opens a second connection that authenticates as the session key. Needs that key to be allowed to
   write on this community and the delegation to be known to the relay; more moving parts.
3. Teach the relay to accept a head from a delegated key. A change to a core rule; avoid.

Slice 1 avoids the question (its stand-in server carries heads itself). Slice 2 must settle it first (settled in 3.15).

### 3.5 The live route (Rust, new, small, `crates/buzz-relay/src/api/live.rs`)

Why not the existing media upload (verified in code): `PUT /upload` defaults to 30 uploads a minute and 2 at once per
person (`config.rs`), and it checks an upload as a whole pack. A live is 2 files a second, 120 a minute. Reads of
`/media/*` need a fresh signed token bound to each file and answer `private, max-age=31536000, immutable`, so no cache
can share pieces between viewers.

- `PUT /live/{session}/{track}/{n}` and `PUT .../head`: creator only (session-key auth, one token for the session),
  body must hash to the name it claims, body must be one `moof` plus `mdat` of the right track (reuse the box walker in
  `crates/buzz-media/src/video_pack.rs`, add a fragment-only entry point), size cap per piece of a few MB (not the
  32 MB of stored segments), per-session bytes-per-second budget a little above the declared rate, session length cap,
  one live per account at a time.
- `GET /live/{session}/{track}/{n}` and `.../init`: member read for community-only lives; open read for public and for
  backers-only lives, because their bytes are unreadable without the key.
- Storage: memory for the last minute plus an append log per session on local disk (one log, not 7,200 files an hour),
  kept until the replay exists or **24 hours** after the live ended, whichever is first. The size of this is a design
  choice to confirm in slice 1.
- Must keep the host-derived community boundary every other HTTP path keeps; add per-community scoping tests.

This is an HTTP route where `CLAUDE.md` prefers Nostr events. The tension is intended: media bytes at this rate do not
fit events, and media is already on the list of HTTP-only surfaces.

### 3.6 Creator side (browser)

- **Capture:** new `live-source.ts`: camera to a hidden `<video>`, frames drawn with the same
  `requestVideoFrameCallback` plus canvas path that `encode.ts` and `source.ts` already use for files. This works
  wherever the stored-video uploader works. (A faster path exists in Chrome and newer Safari but not Firefox; not used.)
- **Encode:** reuse `SizeEncoder` in `web/src/features/video/lib/encode.ts`. Change `latencyMode` from `"quality"`
  (line 125) to a parameter and use `"realtime"` for live; no B-frames; a forced keyframe at every piece start on the
  existing `SegmentClock` grid; `PackWriter` already takes a segment length, pass 1000.
- **Pieces:** `PackWriter.add` returns each segment the moment it closes. `PackIndexer` keeps the running pack hash and the
  index entries, which is exactly what the replay needs.
- **Uplink check:** a creator needs an upload of at least twice the video rate. The page tests it first and drops to a
  smaller size rather than stuttering for everyone. Never queue without limit: if the upload falls behind, drop a size,
  then end the live with a plain message.
- **Stay alive:** use the Screen Wake Lock that preparing a video already uses. It keeps the screen on; it does not keep
  the page alive when the person switches app. Copy: "Keep Creaton open while you are live."

### 3.7 Viewer side (browser)

- New `packages/creaton-core/src/storage/live-session.ts` (pure, like `video-session.ts`): applies a head, keeps the
  window of pieces, picks the next piece, drops anything more than a limit behind. Reads each piece through the existing
  `ServerBook` and `readPart` (`video-read.ts`), so bytes from any server are checked against the signed hash and a server
  that sends wrong bytes once is dropped for the visit.
- **Hedged fallback:** every piece has a deadline (its play time minus about 1.5 s). If the preferred server is late the
  viewer asks the next one anyway.
- New `live-player.ts` shaped like `mse-player.ts`: reuses the lane, append, quota and `PlaybackSource` code (classic
  `MediaSource`, and `ManagedMediaSource` on iPhone). Changes from stored playback: the duration grows with each append;
  playback starts at the newest piece minus 2; old buffer is trimmed behind the playhead; if more than about 3 pieces are
  ahead, play at about 1.05x so the delay does not creep up.
- **Never strand the viewer** (repo rule 6): "Back to live" is always visible; a gap longer than the head window (about
  8 seconds) jumps to the edge.
- **Fence async results by generation** (repo rule 2): reads in flight at a jump, a reconnect or the end of the session
  are dropped. The existing seek fence in `VideoSession` is the model; the live session needs the same fence and a test
  that fails if it is removed. Backfill and the live subscription must overlap; the window of 8 plus the stored session
  record is that overlap.
- **Picture size:** the stored-video rules in `video-pick.ts` want 8 seconds loaded; a live holds 3 to 6, so live needs its
  own thresholds.
- **Stale rule:** no head for about 15 seconds shows "Live may have stopped"; no head for 60 seconds shows the live as
  stopped. (The stored session record is refreshed every 10 seconds, so a ghost "LIVE" card disappears within a minute.)
  Exact numbers are a setting.

### 3.8 Delay: where the seconds go (model, not measured)

At 1-second pieces, 720p at 2.5 Mbit/s, good connection:

| Step | Seconds |
|---|---|
| Wait for a piece to close (average) | about 0.5 to 1.0 |
| Encoder delay in realtime mode | about 0.1 to 0.3 |
| Upload one piece (about 310 KB plus 16 KB sound, on a 5 Mbit/s uplink) | about 0.7 |
| Head note reaches viewers | about 0.1 to 0.3 |
| Viewer fetches the piece | about 0.3 |
| Viewer holds two pieces before playing | about 2.0 |
| **Total** | **about 4 to 6** |

With 2-second pieces the first, third and sixth lines roughly double: about 7 to 10 seconds. Levers: piece length;
buffer depth (one piece instead of two saves a second and raises the chance of a stall). Cutting a piece into smaller
parts while it is still being encoded could save about a second but conflicts with "a piece is named by its hash before
it is fetched"; not in v1.

**To read the number honestly:** vendors quote low-latency HLS at roughly 2 to 5 seconds, ordinary HLS 6 to 30 s, and
WebRTC or Media over QUIC about a second or less (secondary sources, ranges vary). We will be slower than WebRTC and
about level with a good low-latency HLS setup, with no extra servers.

**The keyframe cost** (a keyframe every second against every four) is widely quoted as 10 to 20 percent more bits for the
same picture. That is a rule of thumb, not checked for our encoder; slice 1 measures it.

### 3.9 Private and backers-only lives

A backers-only live is the same live with scrambled pieces. Everyone, including the server, can hold the pieces; only
people the key desk has opened for that month can unscramble them. Creaton still cannot stop someone recording their
screen or passing the key on (the same honest limit as private video, and the app already says so).

- **Reuse:** `Sealing`, `TrackSealer`, `PackWriter.addSealed`, `video-seal.ts` (AES-256 counter mode over the `mdat` bytes
  only; counter built from track slot and the segment's own number), the key desk (`key-desk.ts`), `openVideoKey`. Piece
  `n` is segment `n`, so counters never repeat as long as `n` only goes up.
- **The one real change:** a stored private video builds its access block at the end. A live needs it before piece 1. New
  `live-access.ts` makes the block at the start, keyed by track name instead of pack hash (`parseAccess` in
  `video-access.ts` validates slots against pack hashes today, so this is a real edit there and the first thing to
  prototype). At the end the replay list (version 2) maps the slots to the final pack hashes; slot numbers do not change,
  so replay pieces open with the same key.
- **Month boundary is a firm rule:** a live that crosses into a new billing month **changes its key at the boundary**.
  The creator's page re-locks the live's key under the new month's key and announces it in the live session record, so
  someone who cancelled at the boundary cannot read what follows. The new month's keys must already be ready before
  going live in the last hours of a month (the existing rule that a creator does not publish for a period until its keys
  exist). The replay of such a live is cut into parts at the boundary, one key per part, which is simpler than adding
  key changes to the list format.
- **Restart rule:** after a creator's page crash or restart, a (track, piece number) pair must never be sealed twice under
  one key. A restart starts a new session id; `Sealing` already refuses to seal a pair twice.
- **Joining mid-live as a new backer:** ask the key desk, get the month's key, follow from the live edge. No going back
  before joining (no rewind in v1).
- **Free opening:** `clearSegments` can show non-backers the first moments; default 0 for a live.
- **Chat for a backers-only live** uses the backers' room (`crates/buzz-relay/src/handlers/room_write.rs`: only holders
  above a floor may write, never decided from a tag). No new chat code.
- **Not hidden, same as private video:** piece sizes and cut times (activity is visible), the heads themselves, and who
  fetches (the server sees it).
- The key desk for paid viewers is the same open question as for private video; a test-network desk comes first and no
  real money is involved. The live work does not depend on that decision.
- **No viewer-to-viewer sharing for backers-only lives, ever in v1:** it would show backers each other's network
  addresses.

### 3.10 Scale (model numbers)

- 720p at 2.5 Mbit/s plus sound 0.128 Mbit/s = 2.63 Mbit/s = 1.18 GB per viewer-hour. A 480p size at 1.0 Mbit/s is about
  0.51 GB per viewer-hour.
- One 1 Gbit/s link feeds about 380 viewers of 720p or 880 of 480p (ignoring 5 to 10 percent overhead and everything else
  on the machine). 100 viewers for an hour at 720p is about 118 GB out.
- Cost at an assumed 0.05 dollars per GB: about 6 dollars per 100 viewer-hours at 720p. That price is an assumption, not
  a quote; the real figure depends on where we host.
- Requests: 2 a second per viewer; 1,000 viewers is 2,000 requests a second. Head fan-out is small (1.5 KB a second times
  1,000 viewers is about 12 Mbit/s).
- Creator uplink: 720p alone is about 2.7 Mbit/s up; pushing to the server and two mirrors at once would be about 8, too
  much for most homes. So mirrors must **pull** from the server, never be pushed to by the creator.
- Server disk: 1.18 GB per hour per live per size, kept up to 24 hours: 100 one-hour lives at once is a few hundred GB at
  worst.
- **Edge options, in order, none of them in the first builds:** (a) public cacheable reads with a short immutable lifetime
  for public and backers-only lives, so any web cache can serve them (new route behaviour; `/media` is `private` today);
  (b) storage operators opt in as mirrors: they subscribe to heads of lives they may serve, pull pieces, serve them, and
  are listed in the session record's server list (new, bounded, unpaid operator mode; today operators accept a file only
  for an existing deal, and a live piece has none); (c) viewer-to-viewer sharing, which is **not planned** and, if ever
  built, only after a live passes about 150 viewers, opt-in with one plain sentence ("other viewers will be able to see
  your network address"), off on phones and off for backers-only lives.
- **Who pays:** in v1, whoever runs the community server, like any other file service. Storage operators are paid to
  keep files, not to serve a stream, so nothing is paid per piece (a deal per file per second would be thousands of
  deals).

### 3.11 Replay through the existing storage deals

Pressing End turns the live into an ordinary posted video.

1. The creator's page has kept every piece as a file blob and has run `PackIndexer` all along, so it already holds the
   pack hash, the index and the init part. At End it uploads, with the existing `upload-video.ts`, the pack (init plus
   pieces end to end), the index, the sound's pack and index, a poster (a frame drawn from the stream), and **the list
   last**. Then it posts through `social/post-video.ts` and updates the live session record: status ended, `recording` =
   the list. The viewer code needs no change to play it.
2. Keeping works as for any video: the deal paths (`keep-plan.ts`, deals per file) apply to the closed pack, index and
   list. During the live there is no deal.
3. **Keep or Discard, plus free trimming.** Pieces are independent and start on keyframes, so the creator can drop pieces
   from the start and end by editing the list. An hour of 720p is about 1.2 GB per size, so keeping is the creator's
   choice, not automatic.
4. **Limits that bite (verified in code):** the server takes at most 500 MiB a file (`UPLOAD_LIMITS.video`), so one pack
   at 2.5 Mbit/s covers about 28 minutes and at 1 Mbit/s about 70 minutes. The composer's video limit is 10 minutes
   (`MAX_VIDEO_MS` = 600,000) and would be raised for lives. An index holds at most 21,600 segments (`MAX_SEGMENTS`: six
   hours at 1-second pieces). So a live longer than about 25 minutes is **cut into replay parts**, each its own list,
   linked in order by tags in the session record and in the posts. Each part restarts at a keyframe, which a part boundary
   already is. Replay pieces stay 1 second long (more requests than a 4-second replay, but no new code; merging pieces
   into 4-second segments is possible for public lives only, because sealed pieces each carry their own number).
5. **If the creator's page dies:** every piece and every head is on the server until a replay exists (24-hour cap, then
   gone and the page says so). The live record stays marked live with the stale marker, and the app shows **"Finish your
   replay"** until the creator finishes it from any browser that holds the account key; the creator signs the list. Until
   then no replay exists. This follows the repo rule that a caught failure must leave a durable retry record.
6. **Phone memory:** one hour at 2.6 Mbit/s is about 1.2 GB of file blobs. Fine on a laptop; unverified on a phone. If it
   fails, the server assembles each part's pack from its own append log and the creator only signs the list (it already
   holds every piece). Prefer that for phones.
7. **Not in v1:** rewinding during a live beyond about 30 seconds of buffer. Full rewind needs the whole piece list, sent
   as hash-named index chunks listed in the session record (a 2-hour live's list is about 800 KB). Later.
8. **Chat replay:** chat messages already carry stream time, so a replay can show chat scrolling in time with the video.
   Later, no new protocol.

### 3.12 Abuse and moderation hooks (wired from the first real-server step, not later)

Live cannot be reviewed before it is seen. So:

- **"End this live now":** a moderator or the safety team can end a session. The server refuses further pieces and marks
  the record ended. Nothing can un-show what was already shown. Takedown of the replay works on its hashes as for any
  file (deny list, [CREATE-STAKING.md](CREATE-STAKING.md) section 8.1).
- **Who may go live:** a decision for you (decision 4). Recommended at first: the project team and holders above a floor.
- **Per-account caps:** one live at a time, a hard length cap, a bytes-per-second budget, a request budget per session,
  a piece size cap, connections per address. Every resource is bounded (repo rule 4); an upload that falls behind has a
  terminal state, not a queue.
- **A creator can sign any list of fingerprints.** That is harmless to viewers' safety of bytes (they check the bytes
  against the signed hashes) but a creator can show anything; abuse is a moderation problem, not a format one.
- **Open reads for public and backers-only lives** need per-community scoping tests and rate limits.
- **Viewer cap:** at a set limit the page says "This live is full right now" rather than failing.
- **Accessibility and input (repo rules 7 and 8):** the player needs keyboard control, a "Back to live" button that is
  never hidden, a polite live region for "you are behind", and no autoplay with sound (a start tap). Captions are not
  possible in v1 (nothing turns sound into text).
- **Copy:** "Live", "a few seconds behind", "Backers only", "Live (slower connection)", "Keep Creaton open while you are
  live". No protocol words in main text; product name from `APP_NAME`; run `check:copy`.

### 3.13 What we do NOT do

- Nothing metered: no per-second or per-megabyte payment, no step keys for lives.
- No two-way calls, and nothing below about half a second. A sub-second delay is reachable on this design with 0.5 s pieces and a one-piece buffer (about 0.8 s on a clean network in the MoQ spike's measurements, and 1.5 to 1.7 s on its shaped bad path, which favours HTTP; it needs the creator's piece length choice widened beyond 1 s and 2 s first); only something below about 0.5 s needs a different carrier (3.14). If you want under half a second from day one, this design is the wrong one.
- No viewer-to-viewer sharing in v1 (and never for backers-only lives or phones).
- No new media server product, no UDP service, no new dependency in the first slices.
- No pay-per-piece deals for storage operators during a live.
- No copy protection claim for backers-only lives.
- No rewind beyond the buffer.
- No more than one or two live picture sizes.
- No reliance on any outside relay network; a public one may be used only as a test ladder or an emergency spare.
- No porting of video screens into the phone-first app inside this plan.

### 3.14 Later fast lane (optional)

Because the head note and the fingerprint-named pieces are independent of how they travel, a faster carrier (Media over
QUIC or WebRTC) can be added later for creators who want below about half a second (about 0.8 s is already reachable on HTTP
with 0.5 s pieces and a one-piece buffer, on a clean network), carrying the same pieces and the same heads. Sending every
frame as it is made is the part that needs more than a carrier: it cannot carry hash-named pieces and signed heads as they
are (a frame plays before the head that would name it exists), so it needs a new trust promise first.
A plain broadcast server (WebRTC with a forwarding server) is also the right tool for a future "on stage with guests"
mode. Neither is planned here.

**Measured (11 December 2026, `MOQ-SPIKE.md`):** we do not use Media over QUIC today; the live path is HTTP only. One
computer, a headless browser, no camera and no screen: the figures are **paint to decode** delay, and a real glass-to-glass
figure is typically 100 to 300 ms higher (not measured). With the stock MoQ relay and the creator's own pieces, 1 s pieces and
a two-piece buffer read 2.04 s over MoQ, 2.60 s for the same pieces over HTTP into the same bare test player, and 2.78 s in the
shipped viewer (the middle of 20 joins from 5 interleaved passes; HTTP joins span 2.2 to 3.0 s). The MoQ test viewer checks no
head, no signature and no hash, so this is a gap between two viewers and **the transport was not isolated** (the head wait and
where in a piece a viewer starts are mixed into it). At 0.5 s pieces with a one-piece buffer all three read about 0.8 s (0.86,
0.82, 0.80), so there is no measured transport gain there, and about 0.8 s is reachable on HTTP on a clean network (1.5 to
1.7 s on the bad path below). Sending every frame as it is made reached about 0.4 s (0.26 to 0.57), which
our hash-named pieces and signed heads do not allow. On a bad path (360 lines, 200 ms round trip, 3 % loss, 2 Mbit/s; **this
shaper favours HTTP**, whose loss was recovered over a loopback hop; 3 passes, 6 joins) frame by frame had a middle of 0.6 s;
whole pieces over MoQ had a middle of 1.1 s (0.5 s pieces) or 6.0 s (1 s pieces, joins from 2.6 to 9.0 s) with single readings
up to 24 s, against 3.8 s for the shipped viewer at 1 s pieces and 1.7 s at 0.5 s pieces. The MoQ tail was not the shaper's queue
(with the loss set to 0 nothing was dropped and the delay was a steady 2.6 s), but whether it is QUIC, this relay or this
client was not separated. Cost: a second service with UDP and a certificate that small storage operators would find harder than
mirroring plain files, a 256 KB gzipped client, a slower TCP fallback on iPhones that was not measured, a draft (23) and a
moq-lite draft (07) that are still moving. Recommendation: adopt later, and settle first what a viewer is promised when a frame
plays before its head exists. The cheap lever meanwhile is 0.5 s pieces on HTTP, which needs the creator's piece choice widened
beyond 1 s and 2 s and costs more keyframes and twice the heads and requests. A managed outside relay would be an emergency spare
only (3.13).

**Network of relays (12 December 2026, `MOQ-NETWORK-SPIKE.md`):** a chain of three independently run stock MoQ relays carried the live and our viewer checks held; yes with caveats, not built.

### 3.15 Decisions taken for step 2

Settled by reading the relay and by running a prebuilt relay (the `buzz-relay` binary from the main checkout, built 9 December;
`handlers/event.rs`, `router.rs` and `handlers/req.rs` have not changed since) against a scratch Postgres and Redis, with
`BUZZ_GIT_CONFORMANCE_PROBE=false` and fake S3 settings so it would start. Nothing was changed in the repository except this
section. **Not tried:** any of the new route (it does not exist), a membership-required community, more than one pod.

**1. How a head signed by the throwaway key gets through.** Confirmed by running it: on the socket, an event signed by another
key than the connection's is refused ("event pubkey does not match authenticated identity"); the same refusal holds on
`POST /events`. Also run: an ordinary member's event of an unlisted ephemeral kind (24401, 24400) is accepted on the socket and
reaches a subscriber whose filter names the kind and `#d` (a different `d`, or a kind not asked for, is not delivered); a 600 KiB
event is dropped by the frame limit with no answer; `POST /events` answers "unknown event kind" for 24401 and for 30316 (the
ingest scope table in `handlers/ingest.rs` has no row for them), so heads can never be stored by accident. So: **option 1 of 3.4,
with one change.** Heads do not go to `/events`. The creator's page posts each head, signed by the session key, to the live
route; the route checks it, keeps the newest, and publishes it to viewers through the pub/sub and local fan-out the socket path
already uses (`state.pubsub.publish_event` and `fan_out_event_to_local_subscribers`, the code at the end of
`handle_ephemeral_event`). Options 2 and 3 are out: the session key is not a member (a members-only community refuses its
login), and option 3 changes a core rule. One correction to 3.5: a NIP-98 token is per request (a minute of clock slack, a
nonce, remembered in Redis for two minutes), so there is no "one token for the session"; the page signs every request with the
session key, which is cheap and local.

**2. Viewer read path: the relay socket plus a snapshot, not a server-sent stream, not polling.**
- Heads reach viewers over the socket they already have: `REQ {kinds:[24401,24400], "#d":[session]}`. Reasons: the login
  (membership, ban, community boundary) is the existing one; a browser `EventSource` cannot send the signed `Authorization`
  header, so a stream route would need a second way to log in; other pods get heads through Redis for free; no new open
  connection per viewer to bound; the stand-in's server-sent route was never going to be the real one.
- Ephemeral heads are never stored, so a viewer who joins or loses the socket reads `GET /api/live/{session}`, which returns the
  newest head and the live's state. A viewer subscribes first and reads the snapshot second (the overlap rule 2 asks for), then
  applies heads by sequence number, which the step-1 session already does (`fresh` start, `skipped`, `old`).
- Polling alone is refused: one signed request and a membership read a second per viewer. The snapshot carries an `ETag` (the
  head's id) and answers 304, so it is also the slow fallback (not faster than every 2 seconds) when the socket is down.
- Cost note: a head is matched against every subscription to kind 24401 in that community (an index by community and kind), so
  with the head carrying no `h` tag the work grows with all viewers of all lives. Fine for the first server. Step 3 can add the
  chat channel's `h` tag to the signed head (the strict parser in `live-head.ts` allows one tag today) and the same fan-out
  becomes per channel with the channel's access rules.

**3. Delegation: the repository's existing owner attestation, no new format.** `buzz_sdk::nip_oa` (the agent "auth" tag) is
exactly "an account key authorises another key for a time", and the web already writes and checks it
(`web/src/features/launchpad/lib/agent-launchpad.ts`, `agent-label.ts`; same Schnorr preimage). Fields:

```
["auth", "<account pubkey hex>", "created_at>T0&created_at<T1", "<128 hex, Schnorr by the account key>"]
signed message = SHA-256("nostr:agent-auth:" + <session pubkey hex> + ":" + "created_at>T0&created_at<T1")
```

The relay accepts it only if: the account is the person who signed the start request; the conditions are exactly those two
clauses (a `kind=` clause is not evaluated by the relay, so it is refused rather than trusted); T1 minus T0 is at most 7200 s
(`BUZZ_LIVE_KEY_MAX_SECS`) and T0 is not in the future by more than 60 s; the key is not the account and not in use by another
live. It lives in the in-memory live registry, not in a database row and not in an event, so no migration. Viewers get the same
four strings in the snapshot and can check them (the check exists in `agent-label.ts`); heads must be signed by that key within
the window. Renewal (every two hours, one more tap): the same start route again, same session and account, replaces key and
window, never extends the live's own end. Limits this implies: the registry is per server process, so a restart or a second pod
loses live sessions (the creator's page gets a plain "this live is gone" and ends), and the viewer must be told the live's
account by the link or post, not only by the snapshot, before step 4 relies on it.

**4. Kinds: no new stored kind in step 2.** 30316 is not needed (no stored session record until the feed and replay need one;
liveness comes from the snapshot). Two numbers are reserved so nobody reuses them: **24401 live head** (the head's own signed
kind, as in step 1) and **24400 live ended** (signed by the relay's own key, so a moderator's End reaches viewers at once; viewers
accept it only from the relay key shown as `self` in the server's info document). Both are ephemeral (range check
`is_ephemeral`), neither gets a row in the ingest scope table (so `/events` keeps refusing them), and both are added to
`crates/buzz-core/src/kind.rs` and `ALL_KINDS`, then `just regen-kinds`. Checked: no constant in `kind.rs`, in the generated
TypeScript table or in the web sources uses 24400, 24401 or 30316 (the other hits are in `live-head.ts`). Not checked: other
Nostr clients' use of these numbers in the wider registry (no network search was done). One guard to add: a member can today
publish a fake 24401 or 24400 over the socket (viewers would drop it after checking the signature, but each costs a check).
`handle_ephemeral_event` should refuse both kinds from sockets ("live notes go through the live route"), about ten lines and one
test.

**5. Moderation.** Existing levers: community owner and admin can ban or time out a person (`handlers/moderation_commands.rs`);
`enforce_write_restriction` blocks their writes, but only on paths that call it. The live route calls it for the account at start
and again at most every 5 seconds per live (a failed check refuses, like the rest of the relay), so a ban or timeout stops a
live within seconds. The minimal "end this" is **`POST /api/live/{session}/end`**: allowed for the creator, or for anyone passing
`authorize_moderation_action` with a new `ModerationAction::EndLive` (owner and admin only; the existing decision table already
denies everyone else for an unlisted action; add one table test). It marks the live ended with who ended it, publishes the
relay-signed 24400, and from then on every upload and head for it is answered 410. No audit-log row in step 2 (the audit actions
live in `buzz-audit`); a log line and a counter `buzz_live_ended_total{by}` instead. Who may go live: an off-by-default switch
`BUZZ_LIVE_ENABLED` (routes answer 404 when off, like the sponsor route) and `BUZZ_LIVE_CREATORS=admins|members`, default
`admins`; "team and holders above a floor" (decision 4) needs chain data and is not step 2.

**6. Routes, auth and caps.** Two prefixes, both under `/api/` (already server-owned in full single-page mode, so a mistyped call
never gets the app's page, and no clash with a future `/live/...` page).

| Route | Who, how | Caps |
|---|---|---|
| `POST /api/live` start or renew | account, NIP-98 with payload tag, normal admission, member, not restricted | body 4 KiB; one live per account (409); pod cap 8 lives (429); length cap 4 h; declared bits per second at most 6 Mbit/s (`BUZZ_LIVE_MAX_BPS`) |
| `GET /api/live/{session}` snapshot | any member, NIP-98 | shared admission limit (300 a minute); `ETag` and 304 |
| `GET /api/live/{session}/piece/{hash}` | any member, NIP-98 | per-account bucket 20 a second (burst 60), at most 64 reads in flight per live (429 "full") |
| `POST /api/live/{session}/end` | creator or moderator | body 256 bytes; idempotent |
| `PUT /api/live-up/{session}/piece/{hash}` | the session key, NIP-98 whose payload tag equals the hash in the path and the SHA-256 of the body | body 4 MiB (`MAX_LIVE_PART_BYTES`); 4 in flight per live; bytes per second 1.5 times the declared rate (burst two pieces); 8 requests a second per live |
| `POST /api/live-up/{session}/head` | the session key, NIP-98 with payload tag | body 16 KiB; head must be signed by that same key, `d` equal the session, `created_at` inside the delegation, sequence one more than the last and `previous` the last id, its newest piece's parts already held with the right sizes (a head cannot name bytes the server lacks), and 410 after end |

Session routes check, in this order and before reading any body: community from the Host header, NIP-98 against that host's URL,
registered live for (community, session) else 404, signer equals the registered key, request time inside the window, replay
guard, then the body, bounded. They never ask whether the session key is a member. A session id is only unique inside its
community: the registry key is (community, session), and a test must show community B cannot reach A's session.

**7. Storage.** In memory only in step 2. Per live: a ring of the newest 180 pieces (at most 90 seconds of two tracks; never
fewer than the head's window of 8) and at most 32 MiB, the oldest dropped first, never one the newest head names; opening parts
kept for the whole live; the newest head and its event text. Per pod: 8 lives and 256 MiB (`BUZZ_LIVE_MAX_LIVES`,
`BUZZ_LIVE_MAX_BYTES`). A sweeper task every 5 seconds (started next to the other background tasks in `main.rs`) ends a live
past its length cap, past its key window with no renewal, or with no head for 120 seconds, and forgets an ended live after 10
minutes. **The append log with a 24-hour TTL is moved to step 5**, where its reader (recovery and server-built replay) exists: a
log with no reader now would have no test that fails without it. Sizing for that step, from the model: 2.5 Mbit/s is about 1.1
GB an hour, so one 4-hour live is about 4.5 GB; the log needs its own per-pod disk cap.

**8. Where it mounts and what to touch.**
- `crates/buzz-relay/src/api/live.rs` new: pure registry and rules in one part (no I/O, clock passed in, so tests are plain),
  handlers in another; keep each under the file-size gate. `api/mod.rs`: `pub mod live;`.
- `router.rs`: a `live_router` built like `media_router` (its own `RequestBodyLimitLayer`, `.with_state`), merged only when the
  switch is on (the way `sponsor_router` is); add `"/api/live-up/"` to `NIP_FI_EXEMPT_PREFIXES` with a comment (session-key
  requests carry no account assertion; the delegation, checked at start under normal NIP-FI admission, is their authority).
- `state.rs`: one field, the registry. `config.rs`: a `LiveConfig` read from the `BUZZ_LIVE_*` variables, `None` when off.
  `main.rs`: spawn the sweeper. `handlers/event.rs`: the socket refusal of 24400 and 24401. `handlers/moderation_authz.rs`:
  `EndLive`. `buzz-core/src/kind.rs` plus the regenerated `packages/creaton-core/src/kinds.generated.ts`.
- Web: `live-head.ts` imports the kind from the generated table; `live-send.ts` signs each request with the session key
  (`finalizeEvent` kind 27235 with `u`, `method`, `nonce`, `payload`) and uses the new paths; `live-view.ts` and
  `live-stream.ts` take heads from a relay subscription and the snapshot (the `HeadStream` reopen policy becomes "resubscribe,
  then read the snapshot"); a delegation builder next to `signHead`; `web/tests/e2e/live-watch.spec.ts`. The stand-in stays for
  step-1 tests.
- Layers a request meets, outermost first (read, not run): CORS, trace, metrics, the NIP-FI assertion guard (off by default),
  then the sub-router's body limit and the handler. There is no global rate limit and no compression layer (so nothing buffers
  a stream). axum's default 2 MiB body limit applies to `Bytes` and `Json` extractors, so piece uploads must take the raw body
  and read it with their own cap.

**9. What to test, and how each guard is proved.** Rust unit tests on the pure part (`cargo test -p buzz-relay --lib live`),
each guard broken once to see its test fail: delegation (wrong signer, key equal to account, three clauses, `kind=` clause,
window over 7200 s, expired, key in use); head chain (skipped sequence, wrong `previous`, other session, other key, newest piece
not held, after end); ring (count cap, byte cap, never evicting a named piece); budgets (bytes, requests, in flight, one live per
account, pod cap); sweeper transitions with a passed-in clock. Handler tests with the shared test state (needs Postgres and
Redis, marked ignored like the others): payload tag not equal to the path hash is 401; body not equal to the hash is 400; unknown
live is 404 before any body is read; two hosts with the same session id stay apart; a non-member is refused on the account routes
and not on the session routes; End by an admin works, by a member is 403, a ban stops uploads within the check period; a socket
subscriber receives the head and the ended note; a member's 24401 over the socket is refused. Node: the head and delegation
builders against the Rust rules with one shared fixture (a signed delegation and head in a JSON file read by both sides, so
neither side can drift alone). Then the Playwright spec against the real-relay config, and the three-window run in 4 (step 2).

**10. Risks.**
- Every viewer read is a signed request. The web helper supports a durable local identity; a browser-extension identity would
  prompt on every piece, so such viewers need a local identity (or step 6's open reads). To be measured on a phone.
- The delegation is a raw Schnorr signature by the account key, which the web has only when the key is held locally (the
  launchpad does the same); an extension-held key cannot sign it, so "Go live" must be hidden there.
- State is in one process: restart, deploy or a second pod ends lives (heads would still cross pods; pieces would not). Needs
  one pod or routing by session until step 6. Which the deployment is was not checked.
- Redis is on the request path (replay guard, fails closed): a Redis outage stops uploads; the sender's bounded retry applies.
- Client clocks: requests outside a minute of server time are refused; the creator page should say so in plain words.
- No `h` tag on heads in step 2, so fan-out cost grows with all viewers in the community (above).
- A viewer of a renewed live must re-read the snapshot for the new key when a head fails its signature check, once.
- Prebuilt binary evidence is from a 9 December build; re-run the same two probes against the step-2 build before relying on it.

---

## 4. Build order

Sizes are one engineer's focused work, my estimates, assuming the existing video code is understood and no surprises
from phones. Each step ships alone. Total to a fun, usable product (public and backers-only lives, chat, replays,
one-server scale): about **11 to 14 weeks**. (One design estimated 10 to 13 before the delegated key and the firm
month-boundary key change were added.)

Not counted: moving screens into `app/`, a live strip in the feed, notifying followers when a live starts, rewind, a
faster carrier, a security review of the new route, anything metered.

**Step 1. Thin slice with a stand-in server (about 1.5 to 2 weeks; no Rust, no new kinds).**
- New pure logic with node tests: `packages/creaton-core/src/storage/live-head.ts` (head shape, strict parser, window and
  chain checks) and `live-session.ts` (section 3.7). Creator page: `live-source.ts`, `live-send.ts`; the `latencyMode`
  parameter in `encode.ts`. Viewer page and a bare debug page with the delay shown. A stand-in `scripts/live-standin.mjs`
  (plain Node, about 300 lines with its limits: `PUT` and `GET` by hash, heads over server-sent events), modelled on
  `scripts/storage-proof-shared.mjs`.
- Includes a "test picture with a clock" source, and a headless proof `scripts/storage-live-proof.mjs` (modelled on
  `scripts/storage-video-proof.mjs`) using Chromium's fake camera flags.
- **Two-browser test:** run the helper, press Go live in window A, open the link in window B, read the delay. Slow the
  network in B; pause and return; join a third window at second 15 and see it start at the edge; flip one byte at the
  server and see it refused; send a head that skips a number and see it refused. The proof also breaks the hash check on
  purpose and checks that its test fails (the repo's falsifiability rule).
- **Measure and write down:** delay at 1 s and 2 s pieces; keyframe cost; whether the encoder keeps up at 720p on a mid
  laptop; creator-page CPU.
- **Measured (11 December 2026, in a headless Chromium in a container with no screen, no camera and no phone; the test
  picture with a clock, the stand-in server on the same machine; `scripts/storage-live-measure.mjs`, run again after the
  fixes to the pacing, the opening parts and the end of a live).** The viewer joins late and holds the newest two pieces,
  then reads the clock burned into the picture it shows. The picture was **about 2.2 s late (720) and 3.0 s late (360)
  with 1 s pieces, and about 4.9 s (720) and 5.4 s (360) with 2 s pieces** (40 readings each, and they hardly vary,
  because the pieces are the same size every time). The delay is two pieces held, plus about half a piece on average for
  the piece being cut, plus the encode and upload time (under half a second): **roughly the piece length times 2 to 3**.
  The server is not where it goes (a piece took 0.01 to 0.06 s to upload and a head 0.02 to 0.10 s, but that is to the
  same machine, so it says nothing about a real uplink). A viewer that started with the first piece instead of the edge
  read about 2.1 s on 1 s pieces (an earlier run, not repeated). **Keyframe cost** (VP9, the same 20 s of the test
  picture): a keyframe is about 30 KB at 720 and 15 KB at 360, against 5 KB and 2 KB for the frame after it; a keyframe
  every second makes the file 1.8% bigger than one every 4 s at 720, and 10% bigger at 360, because a keyframe is a
  bigger share of a small picture. At the asked bit rate the encoder spends less than it was told, so what a keyframe
  costs is quality, which was **not** measured. **The encoder, all four runs:** its queue stayed empty in every one;
  frames that had to repeat the picture before them (the page was late for a frame): 2 of 1276 (0.2%) at 720 with 1 s
  pieces, 27 of 1576 (1.7%) at 720 with 2 s pieces, 0 of 1246 at 360 with 1 s pieces and 0 of 1562 at 360 with 2 s
  pieces. So it kept up, with a few repeated frames at 720; 20 s of video encoded in 1.6 to 4.4 s when not paced (a PC
  without a hardware encoder would do worse). Nothing was refused or lost in these runs. **Not measured:** creator-page
  CPU, a mid laptop, a phone, a camera (a camera picture is busier than the test picture, so every byte figure here is
  low), a real uplink, sound, and quality.
- **Failure paths, each with a node test that fails when its guard is removed:** opening parts that cannot be read are asked
  for again (a growing wait, a bounded number of tries, "Back to live" starts them again); a link whose live never speaks
  goes from "waiting" to "may have stopped" to "stopped"; a head stream the browser gave up on is reopened a bounded number
  of times; the creator never reports "ended" when the opening part, the last piece or the last note failed, ends a live that
  is left with its page, and ends one by itself, cleanly, before the most pieces a note can name; a late page is caught up
  gradually and ends the live in the words of what was late (the page, the encoder or a camera that stopped); the stand-in
  answers 413 to what is too big and refuses a limit that is not a number.
- **Decision point at the end of week 2:** continue, change piece length, or stop.

**Step 2. Real server route, kinds, session key, moderation lever (about 2 to 2.5 weeks).** *Built on 11 December 2026
(by an agent, on the `pin` branch, not committed). Follows section 3.15.*
- **What was planned:** new kinds and `just regen-kinds`; `api/live.rs` with budgets, a log and the end-live lever; the
  delegation and the head path chosen in section 3.4; relay tests including per-community scoping; Playwright spec
  `web/tests/e2e/live-watch.spec.ts` against the real-relay config.
- **What was built.**
  - *Relay* (`crates/buzz-relay/src/api/live.rs` and `api/live/`): the creator's pieces and heads go in with `PUT
    /api/live-up/{session}/piece/{hash}` and `POST /api/live-up/{session}/head`, signed per request by the live's own key;
    the account starts a live with `POST /api/live` (the delegation, signed once by the account, rides in the body),
    reads with `GET /api/live/{session}` (state, the newest head, an ETag) and `GET /api/live/{session}/piece/{hash}`, and
    ends one with `POST /api/live/{session}/end` (the creator, or a moderator or admin). A body must hash to the name it
    claims and be one moof+mdat or an opening part (checked in this crate, not by editing `buzz-media`). Limits: a piece
    size cap, a bytes-per-second budget, a request rate, uploads and reads in flight, a length cap, one live per account
    and per key, and a per-pod count and byte cap (section 3.15 has the numbers). Everything is keyed by the community
    of the host the request came to.
  - *Heads reach viewers* over the relay's own socket: a head is published through the same fan-out as other ephemeral
    events, as kind 24401, and the relay's own "ended" note is kind 24400 signed by the relay key. A viewer asks the socket
    for those two kinds with the live's name, and reads the state once as a safety net. A member cannot publish either
    kind over the socket (it answers that live notes go through the live route), so only the route can make one. The two
    kinds are in `buzz-core/src/kind.rs` and the generated list.
  - *The end-live lever:* `ModerationAction::EndLive`, owner or admin only. A moderator's End, or a restriction, also
    withdraws reads (410); a creator's End, a limit or a quiet end keeps reads until the live is forgotten (10 minutes).
  - *Web and core:* `transport` option "This server" on the test page next to the stand-in helper (the test page is still
    in no menu); `live-delegation.ts` (the account signs the key's permission once, with a window of an hour that the page
    renews every minute with the same key before it runs out), `live-auth.ts` (per-request signing), `live-ended.ts` (reads
    the relay's note) and `LiveSession.noteEnded`. All words are in `live-copy.ts`.
- **Moved to step 5, on purpose:** the on-disk append log. This step keeps only a memory ring of the last minute or so
  (180 parts, never dropping a part the newest head names) and forgets an ended live after 10 minutes. A restart of the relay
  ends every live in progress. Nothing here can rebuild a replay.
- **Where it differs from the plan:** a viewer does not use the stand-in's `HeadStream` against the server; it uses the
  socket subscription already in the app plus a snapshot read (on open, again after a moment, and every 3 seconds while no
  head has come). The fragment check lives in the relay crate. The Rust handler tests that would need Postgres are not
  written; the route-level behaviour is proven by the script below against a real relay instead.
- **Tests:** 61 Rust tests in the crate's `live::` modules, none needing a database (the registry, the delegation, the
  fragment and head parsers, the body reader, and one that feeds the page's real delegation, opening parts, pieces and heads
  from `packages/creaton-core/src/storage/live-fixture.json` through the relay's own code). 21 new node tests in core (storage) and
  12 new in the video feature (sender, creator, copy). **Every new guard was broken once and a test failed**: 29 relay-crate guards (one live per
  account and per key, the pod cap, the key's window on a request and on a head, the request, upload, byte and read limits, the
  hash that must match a name, the ring never dropping a part a head names, a moderator's End withdrawing reads, the quiet
  cutoff, the opening-part rules, the head's signer and its chain, the delegation checks, the socket refusing live kinds, the
  body cap and the body deadline, and the End lever's owner-or-admin-only table row) each failed a Rust test, and 3 route-level
  guards (the signed body hash must be the piece's name, only the creator or a moderator may End, an account route needs
  membership) each failed `scripts/storage-live-relay-proof.mjs` against a rebuilt relay; 19 page-side guards (the delegation,
  the relay's end note, the request signature, the server end in the session, the sender's 410 and 429, the permission renewal and its
  bound, the plain words for "already live") each failed a node test. Breaking guards found 4 that no test covered, and tests
  were added for them (the opening-part count, an opening part that is the wrong kind of track, the exact shape of an
  opening part, the body deadline's length), and one page-side guard that was dead code (the session handed nothing over
  after a withdrawal, already done by clearing what it held) and was removed.
- **Two-window proof, run against a real local relay (`scripts/storage-live-relay-proof.mjs`, 47 checks at first, 52 after the review fixes below, all passed):** with a
  closed community of five accounts (creator, another account, a member, a moderator, an outsider): a member goes live; a
  second live from the same account is refused (409; in the page: "You are already live..."); a person who is not a member is
  refused to start, read the state or read a piece; a permission signed by another account is refused; bytes that do not hash
  to their name, a request whose signed body hash is not the name, the account's own key where only the live's key may
  upload, an unsigned upload, a body that is no part, an unknown live and a 5 MiB body are each refused with the right code;
  a head naming a piece the server does not hold (409) and a skipped number (409) are refused, a repeat is answered; the same
  name under another community's host is no live; a head published over the socket is refused; bytes faster than the
  declared rate are held back (429); an ordinary member cannot End (403); a moderator can (200), twice without harm; the
  relay's own signed note reaches the socket and is read by the page's reader; after the End pieces, heads and reads are all
  410; and the account can start a fresh live. In two browser windows the creator goes live, the member's second window
  plays, a non-member's window receives no piece, and a moderator's End stops the viewer, who says "A moderator ended this
  live.", with the picture paused and the creator's page saying the server ended it.
- **Measured (a container, a headless Chromium, 1 second pieces, the test picture at 1280 wide, Postgres and Redis on the
  same machine; one run):** over 5 runs the clock in the picture read 2.07 to 2.42 s late (median of about 21
  readings per run; 2.00 to 2.20 s behind the newest piece); the creator's page made 12 uploads, and a piece went from closed to
  uploaded in 25 to 28 ms (median) and to its head being accepted in 41 to 47 ms (median; 53 to 189 ms at the 95th); **a
  moderator's End stopped the viewer in 35 to 54 ms** (the budget was 8 s). One further run, started right after a rebuild,
  stopped at its 13th check with a thrown error whose text was not kept; the 5 runs after it passed all 47, and the cause is not known. **Not measured:** more than one viewer per live, a different network,
  a phone, a camera, sound, the relay under real load, two relay processes (the live registry is per process; a second pod
  would not know of a live that started on the first, which is a step 6 matter) and an account whose clock is far off (the
  per-request signature allows 60 seconds).
- **Review fixes after the first run:** an ended live's bytes are given up under pressure and an account keeps at most 4 ended lives
  (the pod caps entries at 4 times its live count); a final head whose relay note could not be published is answered 200 with the
  note left owed, and sent again later; every head re-checks that the creator is still a member (and, under the admins setting, still
  an owner or admin), ending the live as a restriction when not; the page keeps a record of an end it could not send and sends it before
  the next start, with a retry limit; watching on the server needs the key too, stops asking for snapshots once the live is over, and tells
  a non-member so; the permission window is 50 minutes so any limit of an hour or more fits. Each has a test that fails when the guard
  is broken (21 relay guards and about 47 page guards were broken once; the few that survived were duplicated defences, where either guard alone is covered by the other).
  The role check under the admins setting is covered by unit tests only; the proof runs the relay in members mode.
- **Open:** an identity held in a browser extension or a locked passkey cannot go live on the server yet (the page needs the
  account's secret to sign the permission once; the option says so); the viewer's snapshot "ended" state is not signed (the
  socket note is); no audit row is written for an End; the viewer-side server mode is covered by the proof only, not a node test.
- **First task, done:** a head reaches viewers over the socket (section 3.15), and an ordinary member's ephemeral kind in
  that range is refused on the socket, so the route is the only way in.
- **Two-browser test:** a local relay, two members signed in; A goes live, B watches. Close A's tab and watch B show "may
  have stopped" then "stopped". A moderator in a third window presses End; B stops within seconds and the server refuses
  further pieces. Try to start a second live from the same account and be refused. (The proof runs the End and the
  second-live legs; the "close A's tab" leg is the same as step 1's quiet-live path and is not repeated against the server.)

**Step 3. Chat beside the video, and real phones (about 1 to 1.5 weeks).** *The chat half was built on 11 December 2026 (by
an agent, on the `pin` branch, not committed). The phone half was not tried.*
- **What was planned:** chat in the live's channel with the stream-time tag; a viewer holds a message until the playhead
  reaches it; then the test that decides the biggest unknown (an Android phone as creator with the screen locked and the app in
  the background; an iPhone as viewer).
- **What was built.**
  - *Transport: the relay is left alone.* A chat message is an ordinary room message (kind 9, the room's `h` tag) with one more
    tag, `["live", "<session>", "<stream time in ms>"]`. Nothing was added to the relay, the kinds, the database or the
    contracts, and no dependency. The relay's own room rules do the rest: a private room refuses a reader or writer who is not
    in it ("restricted: not a channel member"), and the room's existing history-then-live subscription gives a late joiner
    the room's last 100 records (see the limit under "Not tried" below). The channel-scoped head fan-out that the plan allowed for was **not needed**: heads stay as step 2 made them and
    chat does not ride on them.
  - *Core* (`packages/creaton-core/src/storage/live-chat.ts`, pure): a strict parser (a bounded number of tags, one `live` tag
    that must name this live, a whole-number time, a length cap counted in characters, an `h` tag that must name this room);
    `LiveChat`, a queue that holds a message until the viewer's play head reaches its time (it keeps at most 200 held and at
    most 10 held per sender, shows at most 100 and at most 20 per sender, remembers at most 1000 ids and 500 removed ones, and
    counts everything it drops: wrong live, unreadable, repeated, let go for lack of room, aged out). When it must let go of
    a held message it lets go of the one **farthest in the future**, never the one due next, and what it released is judged
    first, so a message already behind the play head is shown even when the queue is full of messages for later moments. A
    message stamped far past the newest picture is **held, not dropped** (the edge a reader knows can be stale after a phone
    unlock or a reconnect, so it is no judge); only a message let go for lack of room is dropped, and that id is forgotten so
    a later copy is judged again. In the creator's view a message is shown at once unless it is stamped more than 2 s past the
    edge (the creator's own clock is exact), and then it waits for the edge. A person's own deletion of a message is applied
    from what the queue itself holds (it knows who wrote each message it holds or shows), not from the page's capped store of
    room records; `SendLimiter` (at least 1 s between messages, 6 in 30 s, 500
    characters); `streamMsFor` (what time to stamp a new message with) and `chatTemplate`. 37 node tests.
  - *The stream time is the live's own clock* (the same milliseconds the pieces use). A viewer stamps its message with its
    **play head**, so a message typed over a given moment of the picture shows up under that moment for everyone. The creator
    has no play head and stamps with the **edge** (the end of the newest closed piece, plus the time since it closed, never more
    than one piece), which `live-creator.ts` now keeps (`chatClock`) and `live-view.ts` exposes the play head and edge of
    (`chatClock`). The creator sees every viewer's message at once, since the creator's own clock is the live's end.
  - *Web:* `LiveChatPanel` beside the video on `/live-test`, for the creator and for a watcher (the creator picks a chat room from
    a list in the page, "No chat" first, and the link for watchers then carries the room). A labelled box and a Send button
    (Enter sends), a list that is a polite live region, plain words from `live-chat-copy.ts`, rem tokens, a "Technical details"
    fold with the counts. A held message shows as nothing until released. A person who is in the community but not in the room
    sees why in words and has no box. A moderator sees **Remove** on messages, which is the existing deletion path
    (`useModeratorRemovals`; the author's own delete is read too). One send at a time is in flight; words stay in the box when
    a send fails or is held back.
- **Where it differs from the plan:** the tag is milliseconds, not a piece number; chat has no head tag and no relay change;
  the creator's edge is an estimate (a closed piece's end plus the time since it closed, capped at one piece) and so is a
  little behind the camera.
- **Tests:** 37 node tests in `live-chat.test.mjs` (core), 4 in `live-chat-copy.test.mjs`, 2 added to `live-creator.test.mjs`
  and 1 to `live-view.test.mjs`. **Guards broken once each, with a test failing:** 56 mutations of the first version of `live-chat.ts` (55 caught;
  the one survivor is an early return in the length check that only saves walking a huge string, so no test can tell), then 18 more
  on the queue as rewritten after review (release before trimming, trimming from the near end, the return value, forgetting a
  let-go id, each per-sender share, the creator's allowance, the deletion rules and their memory), all caught, 8 of
  the creator's chat clock, 4 of the viewer's, 5 of the copy, and 4 more in the browser proof below (the hold queue, the
  sender's bound, the room's removals, the page saying a reader is not in the room).
- **Two-window proof, run against the real local relay (`scripts/storage-live-chat-proof.mjs`, 25 checks, all passed in the
  final run; the helpers it shares with step 2's proof are in `scripts/storage-live-relay-lib.mjs`):** the creator (A) makes a
  private room and goes live on the server with it as the chat; a member (B) watches. B types and **A sees it in 55 to 83 ms**,
  tagged with B's play head (2198 against 2167 ms in one run). A types and **B shows it 2.3 to 2.6 s later, when its play
  head reaches the tag** (play head 6085 against tag 5863 ms), which is the picture's own delay (2.1 to 2.4 s by the clock in
  the picture, so the two agree to within 1.5 s). B pauses for 10 s: nothing new shows (3 held), and after it plays again the
  three messages show one by one as the play head reaches them (within 0.3 s of their tags in the runs kept), in order; a second pause and
  "Back to live" release what was held. A 40 ms watchdog in the page saw **no message shown ahead of its picture, in any
  window, over the whole run**. A late joiner (C) sees exactly the history its play head has passed (8 of the room's 8 messages)
  and a message typed as it joined shows only when its picture reaches it. A person (D) in the community but not in the room
  can watch, is told in words that they cannot use the chat and gets no box; the server also refuses a message D signs and
  sends directly (`restricted: not a channel member`), and nothing from D reaches the creator. A moderator who is an admin of the
  room sees Remove on messages, an ordinary member does not, and a removed message left every window in about 120 to 135 ms.
  The page's own send bound holds a second message sent at once ("Wait a moment before you send another message.") and keeps
  the words in the box. No page threw an error. **Broken on purpose, each run failing the checks that watch it:** the hold queue
  (the play head ignored: the message was shown 74 ms after it was typed, at play head 3800 against tag 5861 ms; four
  checks failed), the sender's bound, the room's removals, and the "not in this room" words; each run passes only if the
  checks that watch the guard fail and the broken code was really served.
- **A limit, said plainly: a late joiner gets at most the room's last 100 records, shared with everything else in the room.**
  The room's subscription asks for 100 records of *all* kinds the room holds (chat, reactions, edits, deletions, removals),
  because the live tag cannot be filtered on the server (only single-letter tags are indexed). In a busy room the live's
  earlier chat is pushed out of that window, and the removal records inside it use up the same 100. So a late joiner or a
  reconnecting viewer sees the chat typed *after* it joined, and only as much older chat as fits in those last 100 records.
  The proof's busy-room leg shows it: after 110 other records, a late joiner sees none of the live's earlier messages (and
  the ones typed afterwards show). A bound on the live's start time in the request would stop old records from using the
  window but would not lift it; it was not added (the page does not know a wall-clock start for the live). Reading further
  back means paging, which was not built.
- **Not tried, and said plainly:** a **phone of any kind** (so the biggest unknown, an Android creator with the screen locked
  and the app in the background, and an iPhone viewer, is still open), a real camera, more than a handful of windows, more
  than one viewer per live at scale, a real network or a lossy one, a long live (the longest proof ran about 1 minute 30
  seconds), and a person at a keyboard in two real windows. Edits to a message (kind 40003) are not applied by the live chat.
  Signatures are not checked again in the page (it trusts the server, which does). A play head that goes backwards does not
  hide a message that has been shown. A person who can write in the room can stamp a message with any time; the queue's per-sender
  shares (10 held, 20 shown) and its "farthest in the future goes first" rule keep one sender from pushing other people's
  messages out, but many senders together are not bounded per person (a room of members is the trust boundary). Chat sent by a viewer lands at *their* picture: a viewer that is 5 seconds further behind
  than another will see the same message 5 seconds later, by design.
- **Open:** the relay lets only the author or a **room** owner or admin delete a message (kind 9005); the page also offers
  Remove to a **community** admin who is not an admin of the room, and that press is refused by the server. The chat panel
  does not hide this (the failure shows in words), but the right fix is to show Remove only to those the relay will allow.
  The creator's edge estimate has been checked in node tests, not against a camera.
- **Two-browser test:** type in B, see it in A at once; type in A, see it in B at the matching moment of the picture. Pause B for
  10 seconds and watch chat catch up with the picture, not run ahead of it. (The proof runs these.) On phones, lock the creator's
  screen for 30 seconds and record what happens (not done).

**Step 4. Backers-only lives (about 1.5 to 2 weeks).** *Built on 11 December 2026 (by an agent, on the `pin` branch, not
committed). The key operator network, phones and real paying viewers were not tried; the stand-in key desk is the only desk.*
- **What was planned:** `live-access.ts` (access block at the start, slots keyed by track), sealing in the creator page, the
  key-desk path for viewers, the month-boundary re-key, a test with a key and without. Depends on the private-video work
  already built.
- **What was built.**
  - *Where the access block rides: in the signed head.* A sealed live's head has one optional extra field, `access`, listing
    the keys that govern its window (a key is the video key locked under the period key, plus the first piece it governs,
    the plan, the period, the slot of each track and the free opening). Heads of an open live have exactly the fields they
    always had (a test compares the bytes). A late joiner gets the block from the newest head or the snapshot, and every
    head is checked against the one before it (a key already named is never changed or taken back; a new key only governs
    pieces not yet named; a live never turns from open to sealed). The other places the block could go (a separate
    announcement route, a record of its own) each needed more server or a new kind.
  - *Core* (`packages/creaton-core/src/storage`, pure, node tests): `live-access.ts` (strict, bounded parsing; the creator's
    `LiveSealer`, which seals each piece once and in order, keeps one key per period and changes it with `rekey`, and refuses
    with `NextKeyNotReady` or `TooManyKeys` rather than go on; `checkStart`, which refuses to go live in the last 6 hours of
    a period without the next key; `periodForPiece`), `live-keyring.ts` (the viewer's side: asks the desk once for each key
    of the live, calls a refusal a "lock" and not an error, retries only the refusals asking again can fix, a bounded number
    of times with doubling waits), and small edits to `live-head.ts`, `live-session.ts` and `video-sealing.ts`. A piece is
    checked against its head's hash FIRST; only a piece that passed is handed to a key. A lock names the first piece that
    needs a key it cannot get (past any free opening, which plays with no key); the pieces before it are still played, and the
    note covers the picture only once the pictures before it have played out (its controls stay reachable), so a person dropped at
    a boundary still watches what they were let in for. A live that restarts is a new session, so
    a (track, piece) pair is never sealed twice under one key.
  - *Relay: one small change, said plainly.* `crates/buzz-relay/src/api/live/head.rs` read heads strictly and refused any
    unknown field, so the relay would have rejected every sealed head. It now accepts the optional `access` block, checks its
    shape with the same bounds as the page (at most 8 keys, key ids and locked keys of fixed length, slots exactly the
    head's tracks, one plan, rising periods, a free opening only from piece 1) and checks that a head keeps the keys the
    one before it named. It holds no key and opens nothing. No new route, kind, table or dependency; relay tests cover each
    check, and each was broken once to see a test fail.
  - *Creator page:* "Backers only" on the live test page, with the honest limit in plain words (a backer could still record
    it or pass the key on; the key is kept only in this browser) and a reminder to pick a room only backers are in for the
    chat (the page adds no chat code: the room's own rules decide who may write). Each piece is sealed before it is
    handed to the sender, one at a time and in order, at most 4 waiting; a piece that cannot be sealed ends the live and is
    never sent in the clear or under the old key. A test-only setting changes the key every N seconds with made-up keys
    held in the page (copyable as "period:key" lines); a second test-only setting limits how many of those keys exist, to
    see a live refuse to go on without the next one. Left empty, the page uses the account's own private-video keys (the newest period it
    already holds, for the whole live). A live never makes a key: with none held it refuses in plain words and asks the creator to
    make the key first (by choosing Private video on a post), so a live is never locked under a key no backer holds.
  - *Viewer page:* a person whose key desk opens plays, with the same desk private video uses (the keys this browser holds,
    then the box the creator made) and, for the test page, a box to paste the test keys. Someone without a key sees a calm
    "This live is for backers only" note over the picture, with Try again only where asking again may help; no error, no
    alert. A person whose key is not given from the new key's first piece on stops there and is told the live went on to a new
    month. A new backer joining mid-live starts at the live edge (no rewind). No viewer-to-viewer sharing was added.
- **Numbers (seen by an agent on 11 December 2026, headless Chromium, one machine, 360-line test picture, 1 second pieces,
  the key changing every 30 seconds):**
  - *Sealing cost on the creator's page:* a median of 0.43 ms and at worst 1 ms a piece over 39 pieces of the test picture (about 100 KB
    each). In node, for pieces of 100 KB, 300 KB and 1.2 MB: sealing a median 0.36, 0.52 and 1.69 ms (worst 2.0, 4.6, 4.7), and
    opening on the viewer a median 0.28, 0.43 and 1.52 ms (worst 2.5, 1.3, 4.0). Against a 1 second piece that is under half a
    percent, so **the added delay is the sealing and opening time, a few thousandths of a second**, not something the viewer can see:
    backers' pictures were a median 2.04 and 2.06 s late by the clock in the picture in two full runs (360 lines; the open live
    of step 1 measured 2.6 s at 720 lines in the same pass, so the two cannot be compared one to one: not tried at the same size).
  - *Head size:* each key adds about 350 bytes to a head; a head carries at most 8 (the relay's 16 KiB cap is far away).
  - *Boundary:* with the key changing every 30 seconds, the heads named 2 keys (from pieces 1 and 30); the person with the first key
    opened 29 pieces and stopped at piece 30; the continuing backer opened all 39 pieces with none lost or refused.
  - *Tests:* core 2399 node tests (2395 pass, none fail); the relay's live-route tests 83 pass (5 new); the web's 4402 (4400 pass, none fail).
    Every guard was broken once to see a test fail, including the ones a later review found unguarded (the rising order of a
    block's start numbers, the free opening belonging to the first key only, the key id in the "same key" check, the relay's
    count, start and opening bounds).
    The earlier proof of step 1 passes unchanged (late joiner at the edge, a changed byte and a skipped head refused, both guards break the proof).
- **Two-browser test (the proof, `scripts/storage-live-backers-proof.mjs`):** A is a backer with the keys, B is not, E held only
  the first key, F joins in the middle. B saw the note and no picture, with no alert. A played across the change of key
  with no piece lost or refused and pieces never standing still for as much as 4 seconds. The picture itself was read from the
  video's play head, about every half second, from before the key changed to 8 seconds after: it never stood still for as much
  as a piece and a half (1.5 seconds; the proof's own freeze test, a play head held still for 3 seconds, makes it fail). Readings
  were about half a second apart, at worst 1.2 s, so this cannot see a freeze shorter than that. (An earlier version of this line said "under 1.2 seconds"; that was the count of
  pieces, not the picture.) E played 29 pieces, stopped at piece 30, the first of the
  new key, and was told the live went on. F started at the live edge. A piece the stand-in changed by one byte was
  refused (counted) and never opened. Every piece the **stand-in helper** held was fetched back from it and none held any of the creator's
  clear bytes (40 pieces, 160 samples searched). The server's own live route was not used in this proof: the creator's page always sent to the stand-in
  helper, so a sealed live through the relay (its head check, the signed head, its piece check seeing the `mdat`) has relay unit tests only, and
  nobody has run it in a browser. Then the hash check, the sealing and the change of key were broken, one at
  a time, and each time the assertion that watches it failed (and the broken code was confirmed served to the browser).
- **What this is not, and what nobody has tried:**
  - **The operator key network is NOT built.** The stand-in key desk (the hand desk of private video, and the box of keys the
    creator makes for paid-up people) is the only desk. Nobody has run a live with real operators holding pieces of a key, or with
    real paying viewers.
  - **A backers-only live through the server's live route was not tried in a browser.** The proof sends to the stand-in helper only.
    The relay accepts a sealed head and checks its keys (unit tests), but nobody has watched a sealed live end to end through it, so
    "the server holds only locked bytes" is shown for the stand-in helper, and for the server it rests on the relay holding no key
    and the page sealing before it sends.
  - **The account's own keys path** (no test setting): its reading of the keys, the refusals (not signed in, keys unreadable, no
    key made yet, never making one) and the order of a viewer's desks (pasted keys, then the account's) have node tests with
    made-up keys. Nobody has tried it in a real browser with a live and a real private-video key and box.
  - **The picture's freeze at the boundary** was read about every half second (at worst 1.2 s apart); a freeze shorter than the gap between readings would not be seen.
    Whether the note covers the picture only after it played out is a node-tested rule (`playedOut`, `showsLockNote`); in the
    proof the picture loaded at the moment the note appeared was under half a second with the rule and also without it, so the
    browser run does not tell the two apart.
  - **No phone.** Sealing was measured in node and in headless Chromium on a laptop-class machine only.
  - **No month calendar and no plan record.** Periods are numbers the creator holds; the real "billing month" and the
    list of who paid are the private-video work's open decisions. The only thing driving a key change on the page is the
    test-only setting; real mode seals the whole live under the account's newest key. The proof's boundary is a few
    seconds long on purpose.
  - **No cover picture.** A live has none yet, so the note sits over the picture area. A free opening for a live is in the core
    and the head, but the page does not offer it (default 0).
  - **A live that cannot get the next key ends there** (in words, nothing sent unlocked) rather than carrying on; viewers see it stop.
    The replay (step 5) is not built, so the cut of a replay into one part per key is still a plan.
  - **What a person could do:** a backer could record the picture or hand on the key, as with private video; piece sizes, cut
    times and who fetches are visible, as section 3.9 said.

**Step 5. Replay at End, parts, "Finish your replay" (about 2 to 3 weeks).**
- Close the list from the running indexes, upload at End, replay parts over about 25 minutes with linking, Keep or
  Discard, trimming, recovery from the heads, and server-assembled packs if phones cannot hold the blobs.
- **Two-browser test:** A ends the live; B opens the post and plays the replay in the normal video player, with pieces
  identical to what the live played. Kill A's tab mid-live, sign in on a different browser, press "Finish your replay",
  and see the replay appear. Trim the first minute and see the replay start later.

**Step 6. Scale: cacheable reads, mirrors, viewer cap, quality drop (about 3 weeks, mostly the operator side).**
- Public cacheable reads, an operator mirror mode with a disk and rate limit, "This live is full" at the cap, the
  creator's uplink test and size drop.
- **Test:** a script that simulates a few hundred viewers against one server and prints server bandwidth; then a second
  server listed in the session record. Stop the first mid-live and see viewers move to the second without a visible gap;
  make one server send a flipped byte and see it dropped for the visit.

---

## 5. Product-contract check

Advances: creators live to followers and backers, chat beside, replay and Keep, no single server we cannot replace.
Intentional tensions, to be stated aloud: it adds an HTTP route where the repo prefers Nostr events (justified in 3.5),
it departs from the plan in [CREATE-STAKING.md](CREATE-STAKING.md) section 8.2 (live later, under a second, Media over
QUIC), live bytes are not paid for anywhere yet so the community server carries them, and live quality and delay are
lower than uploaded video and a fast live.

---

## 6. Where these numbers and facts come from

Three kinds of fact, marked each time. I did not run any web searches of my own for this note. Browser and standards
facts were gathered by the three design passes that this note merges, from tables and articles they read; I list them as
"reported" and I have not re-checked them.

### Checked in this repository in this pass (read, not run)

- `web/src/features/video/lib/encode.ts` sets `latencyMode: "quality"` (line 125).
- `SEGMENT_MS` is 4,000; `MAX_SEGMENT_MS` is 30,000; `MAX_SEGMENTS` is 21,600 (`video-list.ts`). `MAX_VIDEO_MS` is 600,000
  (`video-encode-plan.ts`). `UPLOAD_LIMITS.video` is 500 MiB (`client/upload-limits.ts`).
- Media upload defaults: 30 uploads a minute and 2 at once per person (`crates/buzz-relay/src/config.rs`). Media reads
  answer `private, max-age=31536000, immutable` (`api/media.rs`). Pack checker expects `ftyp` and `moov` first
  (`crates/buzz-media/src/video_pack.rs`).
- The human WebSocket limit defaults to 10 events a second (`crates/buzz-auth/src/rate_limit.rs`).
- The relay rejects an event whose author differs from the connection's authenticated identity, except gift wraps
  (`handlers/event.rs` around line 706). Ephemeral kinds (20000 to 29999) are dispatched by range and need the
  messages-write scope.
- Kind numbers 30316, 24400 and 24401 are not used by any constant in `kind.rs` today.
- `app/src` contains no video code; `web/` and `packages/creaton-core/src/storage` hold all of it. `web/` still exists in
  this worktree although `CLAUDE.md` says it was removed from the Lite branch.
- `VISION.md` and the other `VISION_*.md` files do not mention live video.
- All the named files (`mse-player.ts`, `playback-source.ts`, `video-build.ts`, `video-seal.ts`, `video-access.ts`,
  `video-session.ts`, `video-read.ts`, `key-desk.ts`, `room_write.rs`, the video proof scripts) exist.

### Reported by the design passes, from outside sources (secondary, not re-checked)

- Browser encoders: Chrome 94 and later and Firefox 130 and later on desktop for the video encoder; Safari 26 and later
  for the sound encoder; Firefox on Android none. The stored-video uploader has the same limits today.
- The phone's `ManagedMediaSource` from iOS 17.1 (the existing player already handles it).
- WebTransport in Safari from 26.4 (one table; not tested on a real iPhone). Used only for the later fast lane.
- Vendor figures for the delay of other live systems (low-latency HLS 2 to 5 s, ordinary HLS 6 to 30 s, WebRTC and Media
  over QUIC about a second or less). Ranges vary by vendor.
- The public live-activity tag names (title, status, starts, ends, recording).
- The Media over QUIC relay and library licences (Apache 2.0 or MIT) and the standard's state (a draft near the end of
  its process). Used only for the comparison.
- Peer-sharing: a vendor claims 81 percent of traffic came from peers at one big event (self-reported, not independent).

### My estimates (arithmetic or judgement, not measured)

- Every delay figure (4 to 6 s with 1 s pieces, 7 to 10 s with 2 s pieces, 6 to 12 s for helpers, 1 to 2 s for Media
  over QUIC).
- Every bandwidth figure (2.63 Mbit/s, 1.18 GB per viewer-hour, 380 viewers per Gbit/s) and every price (0.05 dollars per
  GB is a placeholder).
- Every build time, and the code sizes: roughly 2,500 to 3,500 lines of TypeScript and 1,200 to 1,800 lines of Rust, a
  guess from neighbouring file sizes.
- The 10 to 20 percent extra bits for a keyframe each second.
- 30 to 60 percent as the plausible saving from viewer sharing (so planned for, if ever built).

### Unverified and must be tested before we promise anything

1. Whether a creator's page keeps encoding with the screen locked or the app in the background, on Android Chrome,
   iPhone Safari and desktop browsers in a hidden tab. The biggest unknown.
2. `ManagedMediaSource` on iPhone with a growing duration and how aggressively iOS drops buffered time on a live.
3. Whether a camera stream's frame callback works in Firefox, and 60 frames a second on phones.
4. Whether browsers spill large file blobs to disk on phones during an hour-long live.
5. Realtime encoder quality at a 1-second keyframe interval.
6. How a head reaches viewers (section 3.4), and whether the relay forwards an ephemeral kind that is not in its kind list.
7. How many simultaneous socket subscribers a server pod holds with one head a second each (the repo's load notes under
   `perf/` were not read).
8. The real price of bandwidth on the deployment target.
9. Everything about real phones as live creators (heat, battery, uplink over an hour).

---

## 7. Decisions for you, with a recommended answer each

1. **Direction.** Is a few seconds of delay acceptable for the first live, replacing the earlier plan of under a second
   with Media over QUIC? **Recommend yes:** build the simple version first, measure, and add the fast lane later only if
   creators ask for it. If you want under a second from day one, say so now; this design is then the wrong one.
2. **Go ahead with the thin slice?** About two weeks, nothing real is touched. **Recommend yes.**
3. **How long may the throwaway signing key last?** **Recommend 2 hours, renewable** with a tap (shorter than the 12
   hours one design offered, so a leak is bounded).
4. **Who may go live at first?** **Recommend the project team and holders above a floor**, one live per account at a
   time, widening later.
5. **Hard length cap and kill switch.** **Recommend a 4-hour cap per live and an "End this live now" action for
   moderators from the first real-server step.**
6. **Who can use backers-only lives, and the month boundary.** **Recommend allowed from step 4, with the key changed at the
   month boundary** so a person who cancelled cannot watch the rest, and the replay cut into parts at that boundary.
7. **Do we allow viewers to share pieces with each other?** **Recommend no for v1.** Reconsider only once a live passes
   about 150 viewers, and then opt-in, off on phones and off for backers-only lives.
8. **Phone creators.** If the real-phone test fails, **recommend launching live for laptop creators first** (still a good
   product) rather than delaying or building a native capture path.
9. **Where it first appears.** The only video code is in the web app, not the phone-first app. **Recommend building and
   testing there, then porting the screens as a separate job**, and deciding that job's size after step 3.
10. **Who pays for the video bytes.** **Recommend the community server's operator in v1** (nothing metered), with a
    viewer cap and a calm "This live is full" message; revisit public caching or operator mirrors when a real live
    approaches a few hundred viewers.
11. **Public relay networks.** **Recommend we never depend on one;** use one only as a test ladder or emergency spare for the
    later fast lane.
12. **Replays.** **Recommend replays are the creator's choice** (Keep, trim, Discard), not automatic, because an hour of
    720p is about 1.2 GB per size and keeping costs deal money.
13. **A person on an older iPhone as a creator.** The sound encoder they need is only in Safari 26 and later (reported), the
    same limit the video uploader has today. **Recommend the same rule:** hide "Go live" where the browser cannot encode,
    and say why in plain words.
