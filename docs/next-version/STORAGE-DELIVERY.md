# Sending a file to operators: how a posted file gets its copies without one server in the middle

Status: built and tried. The shared rules (`packages/creaton-core/src/storage/receive-*.ts`), the operator's receiver
(section 6), the web app's push (section 7) and the real local run (`scripts/storage-loop.sh`, section 7) are built and tested.
Read with
[CREATE-STAKING.md](CREATE-STAKING.md) section 8 (the storage network) and section 8.2 (video on it).

## 1. In plain words

Keeping a posted video stored opens a deal for each of its files. Today the operators that want a seat then fetch the
file from the community's own server. That works, and it stays as the fallback, but it makes that one server the only
place copies can come from: if it is down, slow or busy when the deal opens, the seats stay empty.

The new way adds a second road. The person's browser already holds the file (it just prepared and posted it), so after
the deals are open it **sends the file straight to the operators** that said they accept files. The page says so in plain
words: "Sent to 2 of 3 servers; the rest will fetch it themselves." Nothing about keeping a video depends on it: a push
that fails changes nothing but that sentence, and the operators that were not reached fetch the file as before.

## 2. What was decided, and what was left alone

- **Receiving is an option an operator turns on.** An operator started with a receive address accepts one kind of
  request: a push of a file for a deal that exists. It accepts no login and holds no secret for this, because the file is
  public and every check is against the chain and the hash.
- **The browser learns where operators listen from a signed announcement** (section 4), carried by the community's own
  server as an ordinary event. No contract change and no change to the Rust server are needed: the event kind is one the
  server already stores for any member (the list of servers a key's files can be found at, `KIND_BLOSSOM_SERVER_LIST`).
- **The fallback stays.** An operator still walks the deals and fetches what it does not have from the community's
  server. A pushed file and a fetched file go through the same checks and end in the same place on disk.
- **Not changed:** the video format, the chunk proofs, the contracts, the deal's terms. A pushed file is exactly the file
  the deal names, or it is thrown away.
- **Rejected: a receiver address listed in the deal.** It would need a contract change, and a deal is opened by the
  payer, who does not know which operators will want the seat. **Rejected: a registry of operators on chain** for the same
  reason. **Rejected: an announcement uploaded as a plain file**, because a file is named by its hash, so a browser would
  need to be told which hash to ask for; an event can be found by what it is.

## 3. The push, from the operator's side

`PUT <receive address>/deals/<deal number>/<file's sha256>`, with the file as the body and its length in
`Content-Length`. The operator answers, in this order, and keeps no byte before the last check passes:

1. **A length is required** (411), and it must not be more than the operator's own largest file or the largest
   the announcement states (413). A body that turns out longer than it said is cut off.
2. **The deal is read from the chain** (404 when there is none). The file in the address must be the file the deal names,
   and the length must be the deal's length (400). The deal must be live: not closed, not stopped by a takedown and not
   past its last period (404). What was read of a deal is kept a few seconds and shared by askers of the same deal, the
   requests that make a fresh read are counted per minute (429 with a time to wait), and a file is only ever taken on a
   fresh read, so a stranger cannot spend the operator's RPC quota and a seat taken a moment ago is never missed.
3. **There must be a seat the node would take** (409): one this operator already holds (it may be re-sent a file it
   lost), or a free one when the node takes new seats and a proof pays more than its `--pay-floor`. A deal whose seats
   are all held by others gets nothing, so nobody can use a receiver to store files for free. (The stake rules of the
   node's own rounds are not repeated here; a kept file that round cannot take a seat on is pruned at the end of the
   next full walk.)
4. **The body is streamed to a temporary file** under the operator's data directory, with a running hash, under a
   limit on how many pushes run at once (503 with a short "try again in" when full), on how many bytes per minute
   (429), on the size of the data directory (`--receive-disk-bytes`, 507; files being received hold their room) and on
   how long a body may take (408). A body that stops for 20 s, or after 15 s arrives slower than 16 KiB/s, is cut off at
   once, and what did not arrive is given back to the minute's budget, so two idle connections cannot hold the places.
   Nothing is kept past a failure.
5. **At the end the whole file is checked against the deal**, as the fetcher does: the file's hash and the chunk tree's
   root with the length. Both are computed while the body arrives, a piece at a time (`StreamedRoot` in core), so no
   step stalls the node's own rounds and the file is never held whole in memory; only then is the temporary file renamed
   to the file's name (200). Anything else deletes it (400).
6. The next round of the operator takes the seat for it as for any file it has on disk.

Because the check in 5 is the same as the fetcher's, a hostile client can waste only the bounded time, bytes and
slots of a push; it can never make an operator hold a file for a deal that does not exist or does not fit.

## 4. The announcement: where operators listen

A short document the operator signs with the same key that holds its seats:

| part | meaning |
| --- | --- |
| operator | the address that signed; the one its seats are held by |
| network, chain | the storage network and chain it is for, so it cannot be moved to another |
| url | where to push: https, a name (not a number), no login, no query |
| largest file | the most bytes it takes in one push |
| starts, ends | when it counts; at most a week long, and a reader allows five minutes of clock difference |

The signature is over a fixed text built from the parsed values (an Ethereum signed message), so spacing and key order
mean nothing, and a document with any part changed, any extra part, a wrong type, or a signature that is not the named
operator's is dropped whole (`parseAnnouncement`; every refusal carries its reason in words). A reader also drops one for
another network, one that has ended and one that starts too far ahead, and keeps one per operator, the newest.

**How it travels.** The operator publishes it, signed with its Nostr key, as a replaceable event of the kind above with
the tags `["t","creaton-storage"]` and `["creaton-receive", <the document>]`; the browser asks the community's server for
`{kinds:[10063], "#t":["creaton-storage"]}`. The Nostr key is only the carrier: the browser trusts the chain-key
signature, so the community's server can hold back an announcement or replay an old one (which expires) but cannot make
one up or move one. An operator renews before the last quarter of its life (`needsRenewal`), a day by default.

**What a browser will not do with an announcement.** It never pushes to an address that is a number, a name that only
means somewhere local, or this machine (unless the build says it runs on one machine, for tests), and never over plain
http. A signed address can be anyone's, so these rules are what keep a page from being used to knock on someone's own
network.

**Tried against the real server.** The relay built from this checkout (an open community, Postgres, Redis; no media store needed)
accepted an announcement posted with a signed request by an ordinary fresh Nostr key, kept it as a replaceable record, and answered
a signed `/query` for the topic with the whole record, the long tag intact, which `readAnnouncements` parsed. The local run
(section 7) does this end to end. **Not tried:** a community that is not open: there an operator's Nostr key must be a member to post,
and a page that is not a member cannot read the announcements; the fallback is then the same documents carried as one list file at
a configured address, and nothing else in this design changes.

## 5. Choosing operators and the push plan

For one deal (`chooseReceivers`, `receive-choice.ts`): the deal must be live and have a free seat; the candidates are
announcements that count, whose operator the chain shows with live stake (an unreadable chain means no push), who do not
already hold a seat on this deal, and whose largest file is at least this file's length. They are ordered by a hash of
the file and the operator, so the order is the same on every screen and different files start with different operators.
The browser chooses as many as there are free seats plus one spare (a deal has at most eight seats, and a push never takes more than ten servers).

The push itself (`pushFile`, `receive-push.ts`) takes that list and a function that sends the whole file once, and:

- runs at most **two** servers at a time (each is one stream of the file), and starts a server only while the number
  stored plus running is below the number wanted, so the spare is used only to replace a failure;
- reads each answer (`classifyReceiveStatus`): 2xx is kept; 408, 425, 429 and 5xx are worth another try (a server's own
  "try again in" is believed up to a minute); everything else is final for that server and is never retried;
- tries each server at most four times, waiting 1 s, 2 s, 4 s, ... up to 30 s, each wait jittered between half and all of
  it, and never sleeps past the push's own time limit;
- limits one try to 15 minutes and the whole push to 30, and a stop from the page aborts what is running and starts
  nothing more;
- never throws and never holds a byte itself: it returns a summary (who stored, who was refused, who failed, who was not
  needed) and `describePush` turns it into the sentence the page shows.

Memory: the web step streams the file from where the page already keeps it (the prepared pack, or the picked original)
once per running server, so at most two reads of one segment-sized piece at a time; the file is never copied whole into
memory a second time.

## 6. The operator's side (built)

`scripts/storage-node-receive.mjs` (the receiver, section 3), `scripts/storage-node-announce.mjs` (the announcement,
section 4) and the options in `scripts/storage-node-config.mjs` (`--receive-listen`, `--receive-url`,
`--receive-concurrency`, `--receive-bytes-per-minute`, `--receive-timeout`, `--receive-disk-bytes`, `--announce-lifetime`,
`--receive-allow-local`; see `storage-node.mjs --help`). Notes on what the code does beyond section 3:

- A file waits in `<data dir>/incoming/` (emptied at start, never pruned) and is renamed to `<data dir>/<sha256>` only after
  the checks, so the fetcher's `.part` files and a prune never meet a push.
- One limit of time covers the whole push, the chain reads included. A file already kept is read to its end and thrown
  away, and answered 200. The same file is received once at a time. The declared bytes of a push count against the
  minute's budget from the moment its body is accepted and the part that never arrived is given back; a push refused
  before that costs no bytes (it may cost a counted read of the chain, section 3 step 2).
- The answer is sent after the temporary file is gone. A node started with `--no-new-seats` takes a file only for a seat it
  holds. The file is never read whole: its hash and tree are built from the pieces as they are written.
- The announcement is posted to `<community server>/events` with a signed request (as the other tools do) and renewed
  when a quarter of its life is left; a failure is said once, retried after 30 s doubling to 10 min, and never stops the
  rounds.

## 7. The web side (built) and the local run (next)

**Where it runs.** In the keep dialog (`web/src/features/storage/use-keep-stored.ts`), right after a run opens deals: the
files that run opened are sent, and the keep itself is already done and paid by then, so nothing here can hold it up or undo
it. A failed send is one sentence on the dialog's polite status line; the servers that were not reached fetch the file from
the community's server as before. Closing the dialog stops the send (every running push is aborted, nothing more is read).

**What it does, in order** (`lib/keep-deliver.ts`, `lib/keep-send.ts`):

1. Ask the community's server for the announcements (`/query`, kind and topic of section 4) and keep the ones that count
   (`readReceivers`). None: nothing else is read, and nothing is said.
2. Read the deals again from the chain (`readKeepState`), and for each opened file pick the deal this person opened for it
   that is live, has its length and root, and still has a free seat (`dealToFill`).
3. Read who has live stake (`stakedOperators`, `weightOf`, six reads at a time, each operator once, only for servers whose
   largest file is big enough). A chain that answers for none of them is a failed lookup, said as such; it is never read as
   "nobody has stake".
4. For each file in turn, `chooseReceivers` picks the servers. Only if there is one is the file read back from the community's
   server, checked against the hash and length in the video's list (`fileBlob`; a copy that differs is never sent), and pushed
   with `pushFile` (section 5) by `putFile`: a `PUT` of the whole file with no login, no cookies, no referrer, and no redirect
   followed.

**Memory.** A browser can only state a body's length for a `Blob`, which a receiver requires (`411` otherwise), so a file is
gathered into one. What arrives is handed to the `Blob` every 8 MiB, never joined in the page, so the page's own memory is a
few megabytes however long the video; the browser may keep the `Blob` on disk. One file is held at a time, shared by the (at
most two) servers it goes to, and let go before the next is read. The file is read from the community's server a second time
for this (the keep read it once for its opening); the cost is bandwidth, not memory, and it is paid only for files that have a
server to go to.

**What a person sees.** Plain words on the status line: "Sending file 2 of 4 to servers", then "Sent all 8 copies straight to
servers." or "Sent 6 of 8 copies straight to servers. The rest will be fetched by the servers themselves." or "Couldn't send the
files to a server. They will fetch them themselves." or, when the lookup failed, "Couldn't look up the servers that take files
directly. They will fetch the files themselves." Nothing is said when no server takes files this way (it is how copies were
always placed), or when every copy is taken.

**What the operator's receiver gained for it.** A page on another address may only send after the browser's own check, so the
receiver answers that check (`OPTIONS`) and puts `Access-Control-Allow-Origin: *` and a readable `Retry-After` on every answer.
It holds nothing private, so any address is fine.

**A build made to run on one machine** (`VITE_CREATON_STORAGE_RECEIVE_LOCAL=1`) also accepts a receiver at this machine's own
address, for the local run; no other build does.

**The local run (built).** `scripts/storage-loop.sh` (`ONLY=push` for this part alone, about 30 seconds) deploys a third storage
network and runs `scripts/storage-loop-push.mjs`: operator D runs the real `storage-node.mjs` with a receiver and announces to a
stand-in for the community's server (`scripts/storage-loop-community.mjs`, strict about the signed request and the record, holding
no file). Three hostile pushes to D (no such deal, bytes that are not the file, no length) are refused and leave nothing on disk.
The driver, as the uploader's page, reads the announcement, checks stake on the chain, chooses with core's `chooseReceivers` and
pushes with core's `pushFile`: "Sent to 1 of 2 servers; the rest will fetch it themselves." A decoy announcement by an operator with
no stake, whose listener counts what reaches it, gets nothing. D keeps the file byte for byte, takes the seat and proves it in two
periods from the pushed bytes; operator E, which receives nothing, fetches the other copy from a file server and takes the other
seat; the seats are freed by the last proofs and no claim is made. With `COMMUNITY_URL` the same run goes through a real server.

## 8. Tests that exist

`receive-announcement.test.mjs`, `receive-choice.test.mjs` and `receive-push.test.mjs` (51 tests); the receiver's in
`scripts/storage-node-receive.test.mjs`, the announcer's in `scripts/storage-node-announce.test.mjs`, the local run's stand-in server's in
`scripts/storage-loop-community.test.mjs`; the web side's in `web/src/features/storage/lib/keep-{send,deliver,receivers,put,
file-blob,send-copy}.test.mjs` and the browser spec `web/tests/e2e/keep-stored-send.spec.ts`. Every guard named
above (signature, expiry, lifetime, network and chain, exact format, address rules, size limits, live deal, free seat,
stake, held seats, answers, retries, waits, time limits, concurrency, stop at the number wanted) was broken on purpose and
a test failed.
