# Creaton Lite

Status: the `lite` branch, cut from `v6.5` on 27 November 2026. The full line before the cut is the tag `v6.5-full`.
Money is play dollars on a test network. Nothing here is legal or tax advice.

## What this branch is

The same product as `v6.5` with the code that does not ship removed from the tree, so the repository matches what a
backer, a founder and the server actually use. The app, the migrations and `contracts/pot` are as they were on `v6.5`.
The relay lost the routes and workers no client calls (listed below); nothing the app, the CLI docs or the shell
journeys call was removed.

## What was removed

| Removed | Why |
|---|---|
| `web/` and `admin-web/` | The old web app and its admin bundle. The image served them by default; it now serves `app/`. |
| `desktop/` | The desktop app and its release pipeline. |
| `mobile/` | The Flutter app and its release scripts. |
| `contracts/src`, `contracts/next`, `contracts/test`, `contracts/script`, `contracts/deployments` | The two earlier contract lines. `contracts/pot` is the one the app reads. |
| `contracts/lib` submodules other than forge-std and OpenZeppelin | Only the earlier lines used them. `apptoken-dev` went with them. |
| Workflows, scripts and Justfile recipes for the above | They built, tested or released only the removed code. |

## What stays

- The relay and its Rust crates, and every migration (0001 onward: the server needs them in order).
- `app/` (the phone-first web app, `@creaton/app`) and `packages/creaton-core`.
- `contracts/pot`, with `contracts/lib/forge-std` and `contracts/lib/openzeppelin-contracts`.
- `deploy/compose`, the Docker image (`runtime-creaton`; at the time also `runtime`) and the pot journeys.

## The second cut (code nothing calls)

After the first commit removed whole directories, a second pass removed code inside the kept crates and packages that
no client, script, doc or journey reaches. The work is one commit per cluster, so each can be reverted alone.

| Cluster | What went | Lines |
|---|---|---|
| `packages/creaton-core` | `launchpad/`, `org/`, `templates/` except the files the app and the kept tests import, plus `dm.ts` and `link-device.ts` | about 42k |
| `buzz-cli` | `team`, `projects`, `agwiki`, `issues`, `pr`, `patches`, `mem`, `gifs`, `trustgraph`; the launchpad raise and chain commands; `org grant/contribution/allowance/bind/ragequit`; `repos default-branch` | about 24k |
| Relay HTTP admin API | `api/admin/**`, the admin host and bundle config, and the database code only it used | about 20k |
| Relay routes | operator provisioning, self-serve communities, the community list, GIF search, the `/buzz/v1` read-state API, SIWE wallet routes, the demo mesh echo, the NIP-IA archive chain (kinds 9035 and 9036 are now unknown kinds) | about 25k |
| Huddle audio, tunnel, mesh | `audio/`, `tunnel/`, `mesh_boot` and the `buzz-relay-mesh` crate | about 31k |
| Push and pairing | NIP-PL push delivery (kind 30350) and device pairing. Browser web push (`/push/web`) stays | about 9k |
| SDK | the broker, unused builders, two agent-only core modules, old e2e tests | about 10k |

Rust crates went from 42 to 22 over both cuts. The workspace passes `cargo check --workspace --all-targets`, clippy with
`-D warnings`, `cargo fmt --check` and every test that needs no database (the Postgres-backed ones compile but were not
run). The app (2113 tests) and `creaton-core` (305) pass.

## What was not cut, on purpose

- No app features were removed. The routes, tabs and sheets are the same as on `v6.5`. Cutting those waits for the pot
  journeys and a real-phone join and leave test (see below).
- Left for an owner decision, because each is a product choice and not dead code: git hosting's write half, the
  template, workflow, persona, wiki and org chain, NIP-FI, `buzz-deletion`, invites, the audit log and `buzz-conformance`.
- `buzz-agwiki` and `buzz-skillopt` stay while the relay depends on them.
- Kept on purpose inside the relay: the chain reader (kind 39009), LLM gateway and budget caps, board moderation,
  launch update authority, join-policy routes, the git read path, `RELAY_OPERATOR_PUBKEYS`, and `buzz-admin`
  (reports, add and remove member, archive).
- Migrations 0001 to 0076 and `schema/` are untouched, so tables for cut features (operator listener, archived
  identities, read state) still exist and are unused. A migration that drops them is possible later; it was not made.

## Known gaps after the cuts

- Unread counters on rooms and boards come from the `/buzz/v1` read-state API, which is cut. The app already shows no
  counters when the server lacks the API, so nothing breaks, but the markers are gone.
- `packages/creaton-core` still exports about 300 things that nothing imports. The unused-exports scan is switched off
  for that package in `knip.jsonc`; turn `includeEntryExports` back on to list them.
- `crates/buzz-cli/README.md` and `TESTING.md` may still describe a few cut commands.
- `scripts/ci-selection.test.mjs` needs the pinned paths-filter action bundle (`PATHS_FILTER_ACTION`) and was not run
  here. The other script tests pass.
- Shell journeys that need services (`pot-full-loop`, `pot-chain-loop`, `app-real-loop-e2e`) had only their file paths
  repointed. They have not been run on this branch.
- Three Rust tests that read the desktop's TypeScript now use pinned values taken from `v6.5-full` instead (the v1 audit
  digest, the audit envelope field list), and one voice test reads its reference sound from `BUZZ_VOICE_REFERENCE_WAV`.
- The link-preview card image moved to `app/public/assets/share-card.png`.

## Before cutting further

1. Run the 90 pot journeys that were skipped on this line.
2. Test join and leave with a passkey on a real phone. Nobody has.

Features come out only after those two pass, so a broken base is not mistaken for dead weight.

## Getting the removed code back

```bash
git checkout v6.5-full -- web desktop mobile admin-web
```

Or branch from the tag: `git switch -c restore v6.5-full`.

## Lite-plus: what came back (clients, contracts and shared code)

Branch `lite-plus` is `lite` with part of the cut put back, for a product that is a DAO launchpad with social features where
anyone can start a community. From `v6.5-full`:

- `web/` (the old web app) and `admin-web/` (the moderation dashboard). Neither imports anything from `desktop/`; only
  comments name it, so no desktop file came back.
- `packages/creaton-core`, in full (the launchpad, org, dm, link-device and templates modules the second cut removed). The
  event-kind table is regenerated from `crates/buzz-core/src/kind.rs`, not copied.
- The earlier contract lines `contracts/src`, `contracts/next`, `contracts/test`, `contracts/script`,
  `contracts/deployments`, `contracts/foundry.toml`, `contracts/foundry.lock`, `contracts/remappings.txt`, the README, the
  seven library submodules and `apptoken-dev`. `contracts/pot` is untouched and still builds on its own.
- Their wiring: workspace entries for `web` and `admin-web`, the web recipes in the Justfile, the web and earlier-contracts
  CI jobs, the Dockerfile's `web-builder` stage and a `runtime-web` target, `BUZZ_ADMIN_WEB_DIR` in the image, and the
  scripts that build or test them (web journeys, the simulations, the Sepolia deploys, the contract checks).

Still cut: the desktop app, the mobile app, push delivery, huddle audio, the tunnel, the inter-relay mesh and the SDK broker.

The image keeps two targets. `runtime-creaton` serves the Creaton app from `app/`. `runtime-web` serves `web/` with the
admin dashboard from `admin-web/`. Since 4 December 2026 `runtime` (the last stage, so a plain `docker build .`) is
`runtime-web` (LITE-PLUS.md, "Which client the image serves").

See `docs/next-version/LITE-PLUS.md` for the branch as a whole: what it is, what is still cut, which image serves which client, and what was and was not run.
