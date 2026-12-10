# The agent wallet

Test networks only. **Not audited.** The wallet holds play money.

## What it is

A project's founder can give an AI agent a **wallet that pays only inside a grant the founder signed**: who it may pay, the
most for one payment, the most in all, and until when. The wallet itself enforces the grant on the network. A payment outside
it is refused by the wallet, whatever the agent, the page or any program says.

It is a card called **Agent wallet** on the project's page, under the Money card, for the account that runs the project alone.
The founder:

1. makes the wallet (two keys are made in the browser: the founder's own key for this wallet, and a recovery key that is saved as
   a file),
2. moves money in from the project's daily allowance,
3. gives a grant to an agent's public key,
4. watches the agent's payments, and can take one grant back, take every grant back, take money out, or recover the wallet.

The wallet is built from other people's open contracts (GRIFT's post-quantum accounts and ZKNOX's ML-DSA verifier, both MIT, both
marked unaudited and testnet-only by their authors; see `contracts/pq/THIRD-PARTY.md`). Its keys are of a post-quantum signature
kind, so **no ordinary (classical) account key can spend from the wallet, change its grants or recover it.** That is the whole
claim. It is not "Creaton is quantum-safe": the network underneath is an ordinary one, and the app, the server and the pot are
what they were.

The card says none of this in technical words. It uses "keys", "grant", "recovery file". The terms are in the card's collapsed
"Technical details".

## Who holds which key

| Who | Holds | Can | Cannot |
| --- | --- | --- | --- |
| The founder (this browser) | The **owner key** for the wallet, kept locked with the way they already sign in (an encrypted copy in this browser's storage; never sent anywhere) | Give a grant, take a grant back, take every grant back, take money out, start or cancel a recovery's wait | Pay on an agent's behalf; recover without the recovery file |
| The founder (a file, offline) | The **recovery key**, saved once as `creaton-agent-wallet-recovery-<8 characters>.json`. It is shown once and kept nowhere else, not even in this browser | Start a recovery (a new owner key and a new recovery key take over after a wait) | Spend, give a grant, take money out, or cancel a recovery (cancelling is the owner's) |
| The agent | Its own **agent key** (a file on the agent's computer, see `PQ-AGENT-SETUP.md`) | Pay, inside a live grant, to a listed address, up to the limits | Change a grant, give itself more, take money out, recover |
| The project's allowance (the Treasury) | The money before it moves in | Move money to the wallet when the runner draws it | Give a grant |
| Anyone | Nothing | Finish a recovery once its wait is over (it takes no key: it was started by the recovery key and not cancelled) | Start one, cancel one, or touch a grant |
| Ordinary account keys (including the founder's wallet account) | Their usual power | Pay the network's fees, send the founder's draw, send any press the page prepared | **Spend from, change or recover the agent wallet.** Without an owner, agent or recovery key signature the wallet refuses |

The founder's wallet extension or phone wallet only sends the press (and pays the fee). The signature that counts is made in the
browser with the owner key, and the wallet checks it.

## The limits

- Every grant has a most for one payment, a most in all, a list of at most 16 addresses it may pay, a start (now) and an end. On a
  test network a grant runs at most 90 days.
- Two grants on one wallet are two separate limits, and both can be spent. So the card counts what the other grants may still
  spend against a new one (see "The funding rule").
- A payment needs the agent's signature, made fresh for the grant's current number and valid for a short time: it cannot be
  replayed, and a payment for one wallet, one network or one epoch is refused on another.
- **Take back all** (or a recovery) ends every grant of the wallet at once, including ones not yet read from the network.
- **Take money out** has no cap and goes to the founder's own account; it never goes back into the project's allowance.
- A recovery waits first (a day on a test network, at least a minute and at most 90 days is what the contracts allow), so a recovery
  nobody asked for can be cancelled by the owner. When it finishes, the new keys take over and every earlier grant has ended.
- An agent's key cannot be swapped inside a grant. If it is lost or stolen, take the grant back and give a new one to the new key.
- A stolen agent key can spend at most what its grant has left, at most the per-payment limit each time, only to the listed
  addresses, until the end date, and only while the founder has not taken the grant back.

## What it does not do

- It does not make Creaton, the app, the server, the pot or the network underneath quantum-safe. The network's own transaction
  signatures are ordinary ones: someone who can break those can still censor, reorder or replay transactions, though not spend from
  the wallet.
- It is not audited, not offered on a network that holds real money, and not a way to hold more than play money. The page shows it
  only on a test network (chain 31337 or 11155111 here) and only when the build names it.
- It does not show a "payment request" as money: a request from the agent is a chat message and moves nothing.
- It does not reach a project run by two signers: that project's signers see one sentence that says the wallet is not offered for projects run by two signers yet (the phone app has nothing for it either), and the
  card's code is never loaded for them.
- It does not make an agent trustworthy. It limits what an untrustworthy one can lose.
- It does not hide the cost: a payment costs about 1.9 million gas and saving an agent's key about 10.4 million. Fine on a local or test
  network; dear anywhere gas costs money.
- It does not sponsor gas. The agent's program pays a payment's fees from a small gas key of its own; the founder pays for saving the
  agent's key when they give the grant.
- It does not store the founder's key or the recovery file for them. Lose both and the wallet cannot be controlled.
- It does not support rekeying a grant, changing the owner key without a recovery or scheduling a new recovery key from the page. The
  contracts have those calls; the page does not offer them.

## The funding rule

The money in the wallet comes from the project's **daily allowance** (the pot's allowance box), by the pot's own draw: the Treasury's
`draw` with the wallet as the place the money goes. Nothing here is a second way to move money, and no new power was added to the pot.
Only the account that runs the project alone can draw. A paused project, an empty box, an account that does not run the project, and
a project run by two signers each get a sentence and no press.

The one rule, as the page says it:

> You can give an agent at most what the agent wallet holds now plus what is still free in today's allowance, less what the wallet's
> other grants may still spend.

So a grant above its ceiling is refused on the page: nothing is signed or sent. The other grants' unspent remainders are read from
the network, and a list that could not be read in full stops the grant form (the page says so) instead of guessing. The box is read again right before a draw is sent: a box that moved stops the press with a sentence and sends
nothing.

## How a request works

When an agent's payment is refused by the grant (over what is left, over the per-payment limit, to an address not on the list), the
agent's program, if it was told the project's channel, posts **one chat message** there with the amount, the address, the reason in
plain words and the grant, and asks the founder to give a new grant if they agree. The page never reads chat. A message moves nothing.
It is bounded: the same request at most once in ten minutes and twenty in a day. See `PQ-AGENT-SETUP.md`.

## What changes for a real network

The card is a trial of the idea. Before real money, at least:

1. **An audit** of GRIFT's and ZKNOX's contracts and of Creaton's use of them, and an owner for the code hashes in `pins.json`.
2. **A cheaper account.** One payment now costs about 1.9 million gas and a key's registration about 10.4 million. A real network
   needs a proof scheme or a precompile that makes this cheap enough, or gas sponsoring (not built).
3. **Quantum-safe everything the wallet rests on** if the claim is ever to be wider than "no classical key can spend from this
   wallet": the transactions, the contract that holds the founder's allowance, the app and the server's own keys.
4. **Recovery with people**, not one file: a recovery set of several holders, a longer wait, and a way to notice a recovery that
   was not asked for (an alert, not only a page).
5. **A host that says no without being asked.** The page and the agent's program refuse before signing, but only the network's
   refusal is the enforcement; a real deployment needs it monitored, alerts for the founder, and limits for the whole wallet.
6. **Real key custody.** The owner key is kept locked with the founder's sign-in. A passkey or hardware device kept only on one
   computer, with a second copy that can be restored, is the next step.
7. **A review of every sentence on the card** by people who are not the authors, and a camera path for the agent's key.
8. **Taking the test-only limits off, on purpose and last**: the play-money check, the 90 day cap on a grant and the "Test only"
   notice are there to be removed only once the points above hold.

## Where things are

| What | Where |
| --- | --- |
| The contracts, their licences and how the build matches GRIFT's pins | `contracts/pq/` (`README.md`, `THIRD-PARTY.md`) |
| The shared rules (keys, signing, the grant and payment rules, words) | `packages/creaton-core/src/pq/` |
| The agent's program and its setup | `scripts/pq-agent.mjs`, `docs/next-version/PQ-AGENT-SETUP.md` |
| The card on the project's page | `web/src/features/pq/` (its code is a separate part of the page, loaded only for the account that may see it) |
| The whole money path on a local chain | `bash scripts/pq-loop.sh` |
| The browser specs against a stand-in for the contracts | `web/tests/e2e/pq-*.spec.ts`, run by `scripts/web-pot-mock-e2e.sh` |
| What was tried by an agent and what a person still has to try | the part "The agent wallet" in `docs/next-version/TRY-IT.md` |
