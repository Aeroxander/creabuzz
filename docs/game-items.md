# Game items and passkey checkout

This is the first item/payments layer for Play. A game lists items in its package manifest; the platform registers them
in one ERC-1155 **GameItems** store on an EVM chain; a player buys an item with their **passkey smart account** (or the
wallet in their browser); the item is minted to that account. The game page shows the shelf and confirms the purchase
with the person's chosen sender.

It is intentionally a small first slice. A fixed-supply `$GAME` token and the launch-campaign controller now exist
separately ([docs/game-token-launch.md](game-token-launch.md)); no CCA launch or pool is wired yet, no CREATE facility
and no host-share payout. Games can already read which items an account owns and act on them through the builder item
SDK below.

## What exists

| Piece | Where |
| --- | --- |
| ERC-1155 item store (`buy`, supply caps, fee split, creator payout, transfers) | `contracts/pot/src/GameItems.sol` |
| Deploy script | `contracts/pot/script/DeployGameItems.s.sol` |
| Contract tests (29, including native + ERC-20, attested host split, self-service, package admin and a fuzz purchase test) | `contracts/pot/test/GameItems.t.sol` |
| Manifest item catalog (`game.json` → `items`) | `packages/creaton-core/src/project/game-package.ts` |
| Token id, price, `buy` calldata and `balanceOf` helpers | `packages/creaton-core/src/play/game-items.ts` |
| Item shelf + purchase confirmation in the app | `app/src/features/games/GameItemShelf.tsx` |
| Owner address bridge from the app frame into a game | `app/src/features/games/use-item-owner.ts` |
| Builder item/entitlement SDK (RPC reads + buy call helpers) | `packages/play-items-sdk`, served at `/assets/creaton-items-sdk.v1.js` |
| Tests | `contracts/pot/test/GameItems.t.sol`, `packages/creaton-core/src/play/game-items.test.mjs`, `app/src/features/games/GameItemShelf.test.tsx`, `app/src/features/games/use-item-owner.test.tsx`, `app/src/features/games/item-frame.test.ts`, `packages/play-items-sdk/test/items.test.ts` |

## A game's manifest

Add an `items` list to `game.json` (optional; up to 50 items):

```json
{
  "format": 1,
  "name": "Orb Collect",
  "entry": "client/index.html",
  "server": { "entry": "server/index.js", "room": "orbs", "tickRate": 20, "maxPlayers": 8 },
  "items": [
    {
      "sku": "star-hat",
      "name": "Star Hat",
      "description": "A small glowing hat.",
      "priceWei": "1000000000000000",
      "maxSupply": 100
    }
  ]
}
```

- `sku` is a stable lower-case key (letters, digits, `_`, `-`, up to 32), unique in the package.
- `priceWei` is the price in **wei of the chain's native ETH**, as a decimal string (for example `1000000000000000`
  is 0.001 ETH).
- `maxSupply` defaults to 0, meaning unlimited.
- The token id is `keccak256(abi.encode(bytes32(packageId), string(sku)))`; the app and the contract are pinned to the
  same vector in their tests.
- **Optional ERC-20 pricing** (for example a game's presale `$GAME`): add `paymentToken` (20-byte address),
  `priceToken` (price in that token's base units), `paymentSymbol` (e.g. `GAME`) and `paymentDecimals`. `priceWei` stays
  required for manifest compatibility but is ignored for a token-priced item (use `"0"`). Without `paymentToken` the
  item is priced in native ETH. A token item needs all four fields; a partial set is rejected.

Uploading the package does not register items on-chain by itself. The platform owner can register each item from a
manifest before its shelf can be bought; once a package is attested, its creator can register and update its own items.
The registration CLI reads the package's `game.json` (a local file or the content host) and uses Foundry's `cast`:

- **owner mode** (`--key` + `--creator`) sends `setItem` for ETH items or `setItemWithToken` for token-priced items;
- **attest once** (`--key` + `--attest-creator 0x…`) calls the owner-only `attestCreator(packageId, creator)`;
- **creator self-service** (`--creator-key`) sends one `registerItems(packageId, ItemInput[])` batch; the attested
  creator becomes `msg.sender` for every item. Batches are capped at 50, duplicate SKUs are refused, and a cap cannot
  be lowered below what was already minted.

```bash
node --experimental-strip-types scripts/register-game-items.mjs \
  --package 0x<packageId> --store 0x<GameItems> --rpc "$ROBINHOOD_RPC_URL" \
  --key "$ITEM_ADMIN_KEY" --creator 0x<creator payout address> \
  --manifest starters/babylon-multiplayer/game.json
  # or --content "$BUZZ_GAME_CONTENT_URL" instead of --manifest
```

Add `--dry-run` to print the commands without sending; `--uri-base` fills each item's metadata URI (otherwise empty).
The CLI is in `scripts/register-game-items.mjs`; env fallbacks are `PACKAGE_ID`, `GAME_ITEMS_STORE`, `RPC_URL`,
`ITEM_ADMIN_KEY`, `ITEM_CREATOR`, `ITEM_CREATOR_KEY`, `ITEM_ATTEST_CREATOR`, `BUZZ_GAME_CONTENT_URL` and
`GAME_ITEMS_URI_BASE`. The owner key is only passed to `cast` for that command and is never printed. Owner mode was
exercised on a local Anvil (the starter's `star-hat` registered and read back); the creator mode's calldata was checked
with `cast calldata` and the contract path is covered by the Foundry suite.

The raw call (if not using the CLI) is:

```bash
cast send "$ITEM_STORE" \
  "setItem(bytes32,string,uint256,uint256,address,string,bool)" \
  "0x<packageId>" "star-hat" 1000000000000000 100 "<creator payout address>" "" true \
  --rpc-url "$ROBINHOOD_RPC_URL" --private-key "$ITEM_ADMIN_KEY"
```

The item's `uri` (last string argument) can stay empty; the app's shelf reads name/description from the manifest. Pass
a metadata URL if you want standard ERC-1155 metadata too. `setItem` can later change the price, cap, creator or active
flag; a cap cannot be lowered below what has already been minted.

**Self-service trust anchor.** `attestCreator(packageId, creator)` and `unattestCreator(packageId)` are owner-only;
`creatorAttestation(packageId)` is public. The owner is expected to verify the project author and their EVM binding
(kind 37017), and should be a multisig/timelock rather than a hot key. The owner path stays available for migration and
legacy items. Re-attesting replaces the attested address; existing items keep the creator recorded on them until updated.
A zero price is a free item, as in the owner path; there is no separate zero-price refusal. The owner still controls
the platform fee/treasury.

## Buying

The game page (below **How to play**) renders an **Items** shelf when the package lists items and the build sets both
`VITE_CREATON_ITEM_STORE` and `VITE_CREATON_CHAIN_ID`. Pressing **Buy** sends calls through the existing sender
choice — the same passkey account with a sponsored fee, or the wallet in the browser:

- **Native ETH item:** one call to the store, `value = priceWei × quantity`, `data = buy(tokenId, quantity)`.
- **Token-priced item:** two calls in one sender batch — `approve(store, priceToken × quantity)` on the payment token,
  then `buyWithToken(tokenId, quantity)` on the store, both with zero native value. The approval is exact (never
  unlimited) and is followed immediately by the purchase.

The contract takes the platform fee from the sale, pays the rest to the item's creator, and mints the ERC-1155 item to
the buyer. The shelf marks the item Bought and says "… is yours."; a sender refusal is shown in a toast and the item is
not marked bought. The item stays in the buyer's account and can be transferred. The shelf displays the token price
using `paymentSymbol`/`paymentDecimals`; `buyExpression`/`itemBuyCalls` in `@creaton/core/play/game-items.ts` builds
the same calls for a builder's own store UI (`itemBuyCalls` returns one or two calls, `value` included).

`GameItems` stores the payment token per item (`paymentToken`, zero means native ETH); `setItem` resets it to native,
`setItemWithToken` sets an ERC-20. `buy` rejects token-priced items and `buyWithToken` rejects native items. Token
buyers must approve the store first; the sale split is the same (platform fee + creator) in the token's base units.

**Creator earnings (A2).** A creator-only panel on the game page reads `ItemBought` logs by the indexed creator
topic over a recent block window (`readItemSales` in `packages/creaton-core/src/play/item-earnings.ts`), aggregates per
item and actual payment asset (`summarizeItemEarnings`), and shows sales count plus gross, platform fee and net. The
window is bounded by public RPC limits and the copy says "recent window"; it is not a complete history index. The
attested creator check uses `creatorAttestation(packageId)`; a non-creator never sees the panel. The panel reads the
public item RPC (`VITE_CREATON_ITEM_RPC_URL`). If the earnings view becomes settlement-grade, use a relay/indexer
accessory rather than the bounded RPC window. `readItemSales` rejects on RPC failure (no partial total), skips
malformed logs, and is capped at 200 log chunks. 4 core tests + 3 component tests.

**Attributed purchases and split-at-purchase (A0/A3).** `ItemBought` carries `paymentToken` (zero = native),
`matchKey` (zero for an unattributed purchase), `host`, `hostShareBps` and `hostShare`. An attributed purchase calls
`buyForMatch(id, quantity, matchKey, host, hostShareBps, attestation)` or `buyWithTokenForMatch(...)`; a zero match key
is refused. The host share is paid **at purchase**: `platformFee = paid × platformFeeBps / 10000`, then
`hostShare = (paid - platformFee) × hostShareBps / 10000`, the remainder goes to the creator. The host address and share
must be signed by `matchAttestor` under EIP-712 `MatchAttestation(bytes32 matchKey,bytes32 packageId,address host,
uint16 hostShareBps)`, domain `CreatonGameItems` version `1` at the item store; the package in the payload must be the
item's package. One signature can cover every purchase in the same match. `matchAttestor` is set to the item-store owner
at construction and can be rotated by the owner (`setMatchAttestor`).

`packages/creaton-core/src/play/match-attestation.ts` builds the exact EIP-712 digest and signs with the platform EVM
key; `@creaton/play-items-sdk`/`itemBuyCalls({attribution})` builds the attested calls from `{ matchKey, host,
hostShareBps, attestation }`. `game-rooms` signs one attestation per match when it has `BUZZ_GAME_MATCH_ATTESTOR_KEY`,
`BUZZ_GAME_CHAIN_ID` and `BUZZ_GAME_ITEM_STORE`; the host registers `BUZZ_GAME_HOST_PAYOUT`; the match response carries
`hostPayout` and `attestation`, and the app frame/Play SDK expose `connection.attribution` (`matchKey` is the hashed
32-byte key). `GameItems.matchAttestor` must be the attestor key's address.

**A3 trust model.** `game-rooms` is the attribution oracle: it signs one attestation per match with `matchAttestor`, and
the contract trusts only that signature. A compromised or misconfigured oracle can misattribute purchases or pay the
wrong host, and one signature can be reused for every purchase in that match. Hosts that do not set
`BUZZ_GAME_HOST_PAYOUT` earn nothing from attributed sales. The platform fee is taken on the full sale **before** the
host share. The oracle key should live in a multisig/HSM; the owner can rotate it with `setMatchAttestor`. The platform
Ed25519 match receipt is a separate claim document, not verified on-chain.

**Builder/DAO package admin.** The store has one platform owner (a custom address at deployment, so it can be a builder
passkey or DAO multisig). For per-game ownership, the owner can set `packageAdmin[packageId]` to another wallet with
`setPackageAdmin(packageId, admin)`; that wallet may then `attestCreator` / `unattestCreator` only for its own package
(not fees, treasury, match attestor, or other packages). Clearing the admin with zero returns control to the owner.
CLI: `--set-package-admin <wallet>` (owner key, or `--dry-run`); an admin wallet uses `--key <admin key>
--attest-creator <address>`. `ItemBought` is a changed event signature;
there is no live deployment yet, so indexers/earnings read the new fields directly. `just host-share-round` verifies the
whole JS signature → real `GameItems.buyForMatch` path on local Anvil: 1 ETH splits into 0.05 fee / 0.2375 host /
0.7125 creator and the buyer owns one item.

The passkey path is the existing smart-account stack (`packages/creaton-core/src/aa/` and
`app/src/features/money/passkey-sender.ts`). For Robinhood Chain mainnet use chain id **4663**, or **46630** for its
testnet; both support ERC-4337 and ZeroDev. Example build settings for the app (see `app/.env.example`):

```bash
VITE_CREATON_PASSKEY_ACCOUNT=1
VITE_CREATON_CHAIN_ID=4663
VITE_CREATON_RPC_URL=https://robinhood-mainnet.g.alchemy.com/v2/<key>
VITE_CREATON_BUNDLER_URL=<bundler URL from ZeroDev/Alchemy for chain 4663>
# Optional when the fee service is separate from the bundler
VITE_CREATON_SPONSOR_URL=
VITE_CREATON_ITEM_STORE=0x<deployed GameItems address>
# Public RPC for reads inside game frames (not the keyed app RPC)
VITE_CREATON_ITEM_RPC_URL=https://rpc.testnet.chain.robinhood.com
```

`knownSendTargets()` includes the item store so a passkey send to it is allowed; the send still refuses any target
that is not known. Browser wallets use the same call and must be on the item chain.

### Deploying the store

```bash
cd contracts/pot
export PRIVATE_KEY=0x…                 # deployer key; keep it out of this repo
export GAME_ITEMS_TREASURY=0x…        # platform treasury (may be zero only when the fee is zero)
export GAME_ITEMS_FEE_BPS=0            # start at 0 until fees are agreed; max 2000 (20%)
export GAME_ITEMS_OWNER=0x…            # optional; defaults to the deployer
forge script script/DeployGameItems.s.sol \
  --rpc-url https://rpc.testnet.chain.robinhood.com --broadcast
```

Use the public RPC only for a try; Alchemy/Chainstack/QuickNode endpoints are recommended for anything real (see the
[Robinhood Chain docs](https://docs.robinhood.com/chain/connecting/)). The store is owned by the platform; owner can
set items, change the fee, and change the treasury.

## Reading items in a game (builder item SDK)

A game can ask which of its items the player owns and draw/equip them. Load the SDK script (or import
`@creaton/play-items-sdk` in a bundled game) and read the manifest's `items`:

```html
<script src="https://<your-play-app>/assets/creaton-items-sdk.v1.js"></script>
<script type="module">
  const settings = CreatonItems.readItemSettings(); // store, RPC and package from the Play frame
  const owner = await CreatonItems.readItemOwner(); // the player's passkey account or wallet
  const owned = settings && owner
    ? await CreatonItems.ownedItems({
        ...settings, // store, rpcUrl, packageId
        owner,
        items: manifest.items, // the same list from your game.json
      })
    : [];
  const hats = owned.filter((item) => item.sku.startsWith("hat-"));
</script>
```

The Play app adds `creatonItemStore`, `creatonItemRpc` and `creatonItemPackage` to a game frame when the build has
`VITE_CREATON_ITEM_STORE` and a **public** `VITE_CREATON_ITEM_RPC_URL`; `readItemSettings()` validates them and returns
`{ store, rpcUrl, packageId }` or null. The item RPC URL is given to untrusted game code, so it must be a public
endpoint — the app's own keyed `VITE_CREATON_RPC_URL` is deliberately not used here. A builder can also pass those
three parameters itself when running a game outside a Play room. The starter shows the whole flow: its manifest sells a
**Star Hat** and its Babylon client calls the SDK after connecting; if the account owns it, a gold ring appears on the
player's avatar.

`ownedItems` calls `balanceOf(owner, tokenId)` on the store through JSON-RPC and returns
`{ sku, name, description?, tokenId, balance, priceWei, paymentToken?, priceToken?, paymentSymbol?, paymentDecimals? }[]`
for balances above zero. The order follows the manifest. A
failed RPC read rejects; it never pretends the account owns nothing. Also exported: `itemBalance(...)`,
`gameItemTokenId(...)`, `itemPriceWei(...)`, `formatEthPrice(...)`, `buyItemCall(...)` and `itemStoreAddress(...)`.

**How the game learns the owner.** The app's room and game-page frames answer a small postMessage handshake: the item
SDK posts `{ source: "creaton-items", type: "ready" }` to its parent, and the app replies to the frame's own origin with
`{ source: "creaton-room", type: "item-owner", owner }` (a public address, not a credential; `null` when no wallet or
passkey account is available). The app only performs the wallet/passkey lookup when a game asks, so games without items
pay nothing. The handshake never reloads the frame. `readItemOwner()` also accepts a `creatonItemOwner` query parameter
when the builder supplies the owner itself, and resolves `null` after its timeout if the game is not in a Play frame.

**Ownership in the app.** On load the item shelf asks the chosen sender for its account and reads each item's
`balanceOf` through the sender's RPC, so an owned item shows **Owned** (and the count) after a reload, not only after a
purchase in the current page. A failed read says nothing about ownership: the item stays buyable instead of being
hidden. After a confirmed purchase the shelf updates immediately.

## Fees and the host share

- The sale split today is **platform fee + creator payout**. The platform fee is set at deployment/owner and is 0 unless
  configured; the creator receives the rest directly from the contract.
- The agreed **host share is not taken in this contract yet**. It belongs to the creator's hosting-side cut, not added
  on top of the item price; it needs match receipts and a payout ledger so only a host that actually served a match
  earns it. Do not turn on a host share before that exists.
- Native ETH remains the default item asset; ERC-20 pricing is available for `$GAME` (presale) or any token. Stablecoin
  pricing (e.g. USDC) can use the same path once the token has a price; the item id and
  ownership model do not depend on the payment asset.

## Not in this slice yet

- In-game equip/use helpers and a standalone inventory screen beyond the shelf; metadata/images, drops, bundles,
  refunds, royalties, order history and a creator item dashboard.
- Host-share/fee ledger, CREATE token and game coin.
- Audit: the contract has unit/fuzz tests, not an external audit. Start with the testnet and zero platform fee.

## Tests

```bash
cd contracts/pot && forge test --match-contract GameItemsTest   # 29
node --test packages/creaton-core/src/play/game-items.test.mjs   # 12
pnpm -C app exec vitest run src/features/games/GameItemShelf.test.tsx  # 6
just play-items-sdk-test                                             # 6
just app-check
```

Local chain smoke (chain id 31337, Anvil): `forge script script/DeployGameItems.s.sol --rpc-url http://127.0.0.1:8549
--broadcast` deployed the store, `setItem` registered `star-hat`, a second account's `buy` with 0.001 ETH minted one
token (`balanceOf` = 1) and paid the creator 0.001 ETH (fee 0). That exercised the real deploy script, token-id formula
and purchase on an EVM chain; a Robinhood Chain testnet/mainnet broadcast is still pending credentials and gas funds.


## 3D item assets and ownership proofs (v0.2 slice)

`GameItemManifest.asset` carries an optional glTF/VRM file and attachment hints (`format`, `url`, `sha256`, `slot`,
`attachBone`, `scale`, `preview`, `animations`); see `docs/play-games.md`. The game host's `POST /__host/items/check`
verifies an EIP-712 `ItemEntitlement` proof (EOA or ERC-1271 smart account) and reads `balanceOf` before a game uses an
item. The app signs the proof through its wallet/passkey sender; the starter loads a real `star-hat.glb` only after the
host confirms ownership in a match.
