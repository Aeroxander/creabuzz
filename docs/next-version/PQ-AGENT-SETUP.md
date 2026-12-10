# Setting up an agent to pay inside a grant

For a person who runs a Buzz agent and wants it to be able to pay, inside limits the project's founder set. Test networks
only. **Not audited.** The wallet holds play money.

The founder has an *Agent wallet* on the project page (see `PQ-AGENT-WALLET.md`). They give your agent a **grant**: who it may
pay, the most for one payment, the most in all, and an end date. The wallet enforces it on the network: a payment outside the
grant is refused by the wallet itself, whatever the agent or this program says. The agent holds only its own key; it has no
power to change a grant, give itself more, or take money out.

What this does and does not claim: no ordinary account key can spend from the wallet, change its grants or recover it. The
network underneath is an ordinary one, and Creaton as a whole is not quantum-safe.

## What you need

- The repository checked out, and Node 22.18 or later (the program runs TypeScript files directly).
- `pnpm install` done once in the repository, so the shared package's dependencies are there.
- The `buzz` command on the PATH, if you want a refused payment to become a request in the project's channel (see "When a
  payment is refused"). Build it with `cargo build --release -p buzz-cli`.
- A node address for the test network, and the wallet's deployments file (`contracts/pq/deployments/pq-<chain>.json`, which the
  deploy script wrote). The founder or whoever runs the network gives you both.

Everything is run as `node scripts/pq-agent.mjs <command>` from the repository.

## 1. Make the two key files

```sh
node scripts/pq-agent.mjs keygen --out ~/.creaton/agent/agent.json
node scripts/pq-agent.mjs gas-keygen --out ~/.creaton/agent/gas.key
```

- `agent.json` is the **agent's key**. It is what a grant is made to. The file is made with mode 0600 in a folder only you can
  open, and the program never writes over a file. It prints the key's fingerprint, never the key.
- `gas.key` is a small **gas key**: an ordinary account whose only job is to pay a payment's network fees. It has no authority
  over the wallet. It prints only its address. Send that address a little of the test network's coin, because a payment costs
  fees (see "What it costs").

Both files must be readable by their owner only. If another user can read one, every command refuses to run and says which file
and to run `chmod 600 <file>`.

## 2. Send the founder the public key

```sh
node scripts/pq-agent.mjs pubkey --key ~/.creaton/agent/agent.json --out ~/.creaton/agent/agent.pub.json
```

It prints one line that starts with `creaton-agent-key:v1:` and ends with a short check code. Send the founder that line (a chat
message is fine), or the small file `agent.pub.json` it saved; both hold public data only. The founder pastes it, or chooses the
file, when they give the grant. The check code makes a line that was cut short or changed on the way get refused, so a grant is
never made to a key you do not hold. Scanning a code with a camera is not built: it needs a camera and a scanner library for little
gain on a test network.

## 3. What the founder gives back

Three things:

1. **The wallet's address** (`--account`, or `PQ_ACCOUNT`).
2. **The grant's name or number** (`--grant`, or `PQ_GRANT`). A name such as `agent-1` stands for the hash of its text, exactly as
   the founder's page shows it; a number is `0x` and 64 hex characters.
3. **The project's channel**, if you want requests: its id (`--channel`, or `PQ_AGENT_CHANNEL`).

You already have the deployments file and the node address.

## 4. The environment

All settings come from flags or from these variables; nothing is read from anywhere else.

| Setting | Flag | Variable |
| --- | --- | --- |
| Deployments file | `--deployments <file>` | `PQ_DEPLOYMENTS_FILE` |
| Node address | `--rpc <url>` | `PQ_RPC_URL` |
| Wallet address | `--account <address>` | `PQ_ACCOUNT` |
| Grant | `--grant <name or number>` | `PQ_GRANT` |
| The agent's key file | `--key <file>` | `PQ_AGENT_KEY_FILE` |
| The gas key file | `--gas-key-file <file>` | `PQ_GAS_KEY_FILE` |
| Project channel for requests | `--channel <id>` | `PQ_AGENT_CHANNEL` |
| The `buzz` command | `--buzz <path>` | `PQ_BUZZ` (default `buzz` on the PATH) |
| Folder for the lock and the record of requests | `--state-dir <dir>` | `PQ_STATE_DIR` (default: the key file's folder) |

Keys are only ever read from files, never from a flag or a variable, so they cannot end up in a process list. The network is
taken from the deployments file, never from the node: a node that answers as another network is refused. Only test networks are
accepted.

Example:

```sh
export PQ_DEPLOYMENTS_FILE=contracts/pq/deployments/pq-31337.json
export PQ_RPC_URL=http://127.0.0.1:8545
export PQ_ACCOUNT=0x...            # from the founder
export PQ_GRANT=agent-1            # from the founder
export PQ_AGENT_KEY_FILE=~/.creaton/agent/agent.json
export PQ_GAS_KEY_FILE=~/.creaton/agent/gas.key
export PQ_AGENT_CHANNEL=...        # optional: the project's channel
```

## 5. Telling the agent

Add this paragraph to the agent's instructions:

> To pay, run: `node scripts/pq-agent.mjs pay --to <address> --amount <dollars>`. To see what you may still pay:
> `node scripts/pq-agent.mjs status`. If a payment is refused it tells you why and asks the founder in the project channel; do
> not retry it with a different amount to get around a limit.

Those are the two commands the agent has. Each prints one line of JSON.

`status` shows the grant's state (`live`, `not-started`, `ended`, `used-up`, `revoked`), who may be paid, the most for one payment,
the total, what is spent and what is left (each as units and as dollars), the end time, what the wallet holds, and a sentence.

`pay` prints `{ok: true, tx, spent, remaining, ...}` when the payment landed, or `{ok: false, ...}` with a `reason` and plain
`words` when it did not. The reasons:

| `reason` | Meaning |
| --- | --- |
| `recipient-not-allowed` | The grant does not list that address. |
| `over-payment-limit` | More than the grant allows for one payment. |
| `over-allowance` | More than what is left of the grant's total. |
| `grant-not-usable` | The grant was taken back, has not started, or has ended. |
| `wallet-holds-too-little` | The wallet holds less than the payment. |

They are checked in the order the wallet checks them, and nothing is signed for a payment that would be refused.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Done: paid, or the status was read. |
| 1 | It failed: the network could not be read, or a payment was sent and the network did not take it. Nothing is said to be paid. |
| 2 | A payment is still on its way: this one has no receipt yet, or an earlier one has not landed. Do not pay again; check `status`. |
| 3 | The grant refuses the payment (and the founder was asked, if a channel is named). |
| 4 | A setting or a safety check stopped it before anything was signed (a key file others can read, a network that is not the one named, code that is not the code Creaton knows, clocks apart, a grant made for another key, an empty gas key). |
| 5 | The grant refuses the payment and the founder could not be asked (no channel, the post failed, the day's limit, or a damaged record). |

## What `pay` does, in order

1. Refuses a key file or gas key file that others can read.
2. Checks the node is on the chain the deployments file names, that the wallet's factory and everything it names is exactly the
   code Creaton knows, and that the wallet is one that factory made. A look-alike is refused with a sentence.
3. Checks the node's clock against this computer's (more than five minutes apart is refused).
4. Takes a lock, so only one payment is in flight. A second `pay` says "a payment is still on its way" and exits 2.
5. Reads the grant and the wallet's balance fresh and asks the shared rules whether the wallet would refuse the payment. If it
   would, it prints why and stops: nothing was signed.
6. Otherwise signs the payment (good for 120 seconds, with the grant's current number), sends it from the gas key and waits for
   the receipt, at most 120 seconds (`--receipt-seconds`). It reads the payment back from the receipt's own record before it says
   it was paid.

A payment that was sent but has no receipt in time prints the transaction, exits 2, and **keeps its lock** until it lands or its
time runs out, so a retry cannot pay twice. Run `status` to see whether it landed.

## When a payment is refused

If `--channel` (or `PQ_AGENT_CHANNEL`) names the project's channel, a refused payment is posted there as one ordinary chat message,
by running `buzz messages send` (no shell, a 30 second limit, its output capped):

```
Payment request: $6.50 to 0x7099...
This grant allows at most $5 for one payment. Pay less, or ask the founder for a new grant.
Grant: 0x...
Give a new grant from the project's Agent wallet if you agree.
```

Why a chat message: it needs no new kind of event, and the channel already has delivery, notifications and who-may-read. The
founder reads it, and if they agree gives a **new grant** from the project's Agent wallet; the page never reads chat, so a message
cannot move money. A request is only a request.

It is bounded: the same request (same address and amount) is posted at most once in ten minutes, and at most twenty requests are
posted in a day, kept in a small record in the state folder (`pq-agent-requests.json`). A damaged record is refused loudly, not
treated as empty. If the post fails, the output says `"requested": false` with `askFailed` and the exit code is 5: a failed post
is never reported as success. A request is not made for a payment that is on its way or for a setting that is wrong, only for a
refusal the founder can fix by granting more. A payment of zero, or an amount that is not dollars, is a mistake in the command and
is refused with exit 4.

`--ask` says a refusal must be asked: with no channel it exits 5 instead of 3.

## What it costs

The wallet's signature check runs on the network, so it is expensive in gas: about 1.9 million gas for a payment (the checking and the signature's data together), and about 10.4
million to save the agent's key on the network the first time. That is fine on a local or test network and far too much for a main
network. The gas key pays for a payment; **the founder pays for saving your key** when they give the grant. Keep a little coin on
the gas key: with none, `pay` says so before signing anything.

## The honest limits

- **A key file is only as private as the computer keeps it.** The program checks that other users cannot read it, but an agent
  that runs as the *same* operating-system user can read it too. To keep the key away from the agent, run the program as another
  user than the agent (so the agent can only run the command, not read the file), or on a separate machine.
- **A stolen agent key is bounded by the grant, not by the file.** Whoever holds it can spend at most the grant's remaining total,
  at most the per-payment limit each time, only to the listed addresses, until its end date, and the founder can take the grant back
  with one press. It cannot change the grant, give itself more, or take money out.
- **The gas key has no authority over the wallet.** What it can lose is its own balance, which is what a payment's fees cost.
  Keep little on it. Its address is public on the network.
- Gas is high, on purpose of the design (see above). Gas sponsoring is not built.
- Test networks only, play money only, and not audited. The contracts and tools it is built from are marked unaudited and
  testnet-only by their authors.
- This protects the wallet from ordinary account keys. It does not make Creaton, or the network underneath, quantum-safe.

## Why this is our own program and not GRIFT's tools

The wallet's contracts and the signing rules are GRIFT's and ZKNOX's (MIT; see `contracts/pq/THIRD-PARTY.md`). Their separate
`pq-account-signer` and `pq-account-mcp` tools are **not** used: the founder's page needs the same signing and checking rules in
the shared package anyway, so the agent uses that one copy instead of a second one to keep byte-correct; their tools bring in
`viem`, the MCP SDK and `zod` and default to their own test network; and the refusal words and the request to the founder are
Creaton's. Buzz agents run shell commands (the `buzz` command, `buzz-dev-mcp`), so two plain commands fit without a server. What
their tools guard (one payment at a time, the clock check, the pinned-code check before signing) is guarded here too, each with a
test that fails without it. Their `docs/AGENTS.md` and `src/signer.js` are kept as the reference.

## Tests

```sh
node --experimental-strip-types --no-warnings --test scripts/pq-agent.test.mjs scripts/pq-agent-state.test.mjs scripts/pq-agent-spawn.test.mjs
```

`pq-agent-spawn.test.mjs` checks real code against the pin build (`node scripts/pq-pins-check.mjs --build-to contracts/pq/out-pin`,
which needs Foundry and solc 0.8.30); without that build those two tests are skipped and say so. `bash scripts/pq-loop.sh` runs the program against the real contracts on a local chain, with recovery (see
`contracts/pq/README.md`).
