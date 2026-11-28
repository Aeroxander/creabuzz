# Plan for the local AI: put Creaton on the OVH server (Sepolia test network)

This is a work order for an AI assistant that runs on the owner's own computer and can reach the owner's OVH server. It
adds no new design. It puts the existing guides in one order, says who does what, and says where to stop. Everything here is
**play money on a test network**. Nothing here is legal or tax advice.

The guides it follows, in the repository:

- `deploy/ovh/README.md` (the machine, the name, the code, backups)
- `docs/next-version/DEPLOY-TEST-NETWORK.md` (contracts, settings, checks)
- `deploy/compose/README.md`, section "First start"
- `docs/next-version/TRY-IT.md` (the phone walk, sections 3 and 4)

## 0. Rules for you (the local AI)

1. **Branch and commit.** Use branch `lite`, at commit `992274ea4` or a later one the owner names. Run `git log -1 --format=%h`
   and say which one you used. Do not push anything. Do not open a pull request.
2. **No secret ever goes in a file in the repository, in a command line, in a chat message or in your report.** That covers
   the deploy key, the helper key, the owner's secret key, the backup key, node URLs that hold a key, and every password in
   `.env`. Keys are made and kept where the guides say. When you must show a setting, show its name and say "set", never its value.
3. **Stop at every line that starts with ⛔ and ask the owner.** Do not guess an answer for them.
4. **Do not skip a check.** Each step ends with something to look at. If it does not look right, stop and go to section 6.
5. **One thing is unproven: the Docker image has never been built since the cuts.** The first `./run.sh build` is the real
   test. If it fails, that is expected information, not a reason to improvise. Go to section 6.
6. Change nothing in `contracts/pot`. The contracts have no owner and no upgrade: a wrong deploy is fixed only by a new deploy.
7. Keep a log of what you did and what you saw in `docs/private/DEPLOY-REPORT.md` (that folder is git-ignored). It must
   hold no secret.

## 1. What the owner must give you before you start (⛔ ask for each)

| Item | Needed for | Notes |
|---|---|---|
| The OVH server's address and an SSH login | everything on the server | The guide makes an Ubuntu 24.04 machine with user `ubuntu`. |
| The host name, with an A record pointing at the server | https and passkeys | Wait until `dig +short <host>` shows the server's address. |
| Two Sepolia node addresses | the page, and the server | One for visitors' browsers (read-only, with a request limit), one for the server only. Neither may be the node the deploy key uses. They hold a key, so they stay out of the repository. |
| A deploy key with Sepolia test ether, in the owner's keystore | the contracts | Imported by the owner with `cast wallet import`. You never see the key. The guide says a few hundredths of test ether is enough. |
| A second new key for the helper, with about 0.05 test ether | fee collection and settling | Made with `cast wallet new`. Its secret goes only in the server's `.env`. |
| Choice: the platform fee | the Launcher's settings | Default is 2% (`FEE_BPS` 200). The owner may choose 0 for a first zero-fee journey. **It cannot be changed later**: a different fee means a new deploy, which on a test network is cheap. Recommend the default unless the owner asks for zero. |
| Choice: phone accounts (passkeys) | the sign-up path on phones | Needs a bundler and a sponsor, which this repository does not ship. **Recommend skipping for the first pass**: people use a wallet app's browser on the phone. Leave the passkey and sponsor settings out. |
| Terms and privacy text approved by counsel | inviting anyone outside the owner | For a first private run you may leave both unset: the server starts and prints a red warning. **Then invite nobody.** |
| The owner's own computer for the contract deploy | the contracts | Needs Foundry (`forge`, `cast`) and this repository with its two submodules (`git submodule update --init contracts/lib/forge-std contracts/lib/openzeppelin-contracts`). |

## 2. The order of work

Each phase says where it runs: **owner's computer**, **server**, or **both**.

### Phase A. The machine (server)

1. In the OVH panel, make a Public Cloud instance: Ubuntu 24.04, flavor **b3-16** (4 vCPU, 16 GB, 100 GB), US-East,
   hourly billing. User data is `deploy/ovh/cloud-init.yaml` with `GITHUB_USER` replaced by the owner's GitHub name (⛔ ask).
2. Wait for `/var/lib/creaton-bootstrap/done` to exist on the server (a few minutes after first boot).
3. Check: `ssh ubuntu@<server> 'docker compose version && ufw status && age --version'`. Compose must be v2.24.4 or newer, the
   firewall must allow only 22, 80 and 443, and `age` must be installed.

### Phase B. The name (owner)

Point the host name's A record at the server. Check `dig +short <host>` from the owner's computer. Ports 80 and 443 must
reach the server (Caddy fetches the certificate on first start).

### Phase C. The code onto the server (owner's computer)

```bash
rsync -az --delete --exclude node_modules --exclude target --exclude .git ./ ubuntu@<server>:/srv/creaton/
```

Run it from the repository root, on branch `lite`, after the contracts are deployed in phase D (so that
`contracts/pot/deployments/pot-11155111.json` is copied too), and run it **again** after phase D if you ran it before.
Check: `ssh ubuntu@<server> 'ls /srv/creaton/contracts/pot/deployments/'` shows `pot-11155111.json`.

### Phase D. The contracts (owner's computer)

Follow `DEPLOY-TEST-NETWORK.md` step 2. In short:

```bash
scripts/ensure-solc.sh 0.8.37
cd contracts/pot && forge build
export SEPOLIA_RPC_URL=<the deploy node>
forge script script/DeployPot.s.sol --rpc-url sepolia --broadcast --account <the owner's keystore name>
```

- Leave `HOLDER_PAUSE` and all six `EARLIER_*` settings unset (⛔ ask if the owner wants any; the guide says leave them).
- Add `FEE_BPS=0` only if the owner chose it in section 1.
- Checks: `contracts/pot/deployments/pot-11155111.json` exists; `cast call <Launcher> "platform()(address)"` and
  `settingsHash()` match what the owner meant (`contracts/pot/DEPLOYMENTS.md` says how). Work out the start block from
  `broadcast/DeployPot.s.sol/11155111/run-latest.json`: the earliest block, in hex, then `cast to-dec <it>`.
- Write the Launcher address and the start block in your report. They are public values, not secrets.

### Phase E. The settings file (server)

On the server, in `/srv/creaton/deploy/compose`: follow `deploy/compose/README.md` "First start" steps 1 to 3, then
`DEPLOY-TEST-NETWORK.md` steps 4, 5 and 8.

1. `cat .env.example .env.creaton.example > .env && chmod 600 .env`.
2. Make each secret **once** with the commands in "First start" step 2, and paste each over its `CHANGE_ME` line. Do not
   print them into your report or this chat. They must never change later.
3. Put the host name in the five settings step 3 lists. None may still say `CHANGE_ME_HOST`.
4. Chain settings (read by the running server, not built into the page): `BUZZ_INVESTING=true`, `BUZZ_CHAIN_RPC_URL`,
   `BUZZ_CHAIN_ID=11155111`, `BUZZ_CHAIN_LAUNCHER`, `BUZZ_CHAIN_START_BLOCK`, **`BUZZ_CHAIN_CONFIRMATIONS=2`**.
5. Helper: `BUZZ_CHAIN_HELPER_KEY` with the new helper key (⛔ the owner does this; do not read it back).
6. Page settings (public, built into the page): `CREATON_DEPLOYMENTS_FILE=../../contracts/pot/deployments/pot-11155111.json`
   and `VITE_CREATON_RPC_URL` (the browser-facing node). Leave the passkey, bundler and sponsor settings out unless
   the owner chose phone accounts.
7. Leave the `BUZZ_EVM_*` and `BUZZ_WEB_PUSH_*` lines commented out (the app no longer uses them).
8. Policies: either set `BUZZ_TERMS_FILE` and `BUZZ_PRIVACY_FILE` to counsel's approved text, then `./run.sh policy-stamp`, or
   leave both unset for a private run with the red warning. Do not fill the drafts' placeholders yourself.

### Phase F. Build the image (server) — the first real test

```bash
cd /srv/creaton/deploy/compose
./run.sh build
```

It checks the settings, asks the page's node which network it is on, then builds `creaton-relay:local`. It needs several GB
of memory and about 15 GB of disk, and the first build takes a while.

- If `build` refuses before Docker starts, it names the setting: fix that setting, nothing else.
- If the Docker build fails, **stop and go to section 6**. Do not edit the Dockerfile, the app or the lockfile to get past it.
- Check: `docker image ls creaton-relay:local` shows the image.

### Phase G. The owner's key (owner's computer and server)

On the server, with the image from phase F:

```bash
docker run --rm --entrypoint buzz-admin creaton-relay:local generate-key
```

- Put the **public key** in `.env` as `RELAY_OWNER_PUBKEY`.
- The **secret key** goes to the owner's password manager. It never goes in `.env`, a file on the server, the repository or
  your report. ⛔ Tell the owner to copy it from the terminal themselves and clear it.

### Phase H. The backup key (owner's computer)

On the owner's computer, not the server: `age-keygen -o creaton-backup.key`. Put the printed public key in `.env` as
`BUZZ_BACKUP_AGE_RECIPIENT`. The private file goes in the password manager, with a second copy somewhere safe. It must
never be copied to the server.

### Phase I. Start and check (server)

```bash
./run.sh start
```

(The command is `start`; there is no `up`.) Then do the checks in `DEPLOY-TEST-NETWORK.md` step 13, in order:

1. `./run.sh status`: every service healthy. `curl -fsS https://<host>/health` answers `ok`.
2. `curl -fsS https://<host>/info` says `"investing": true`.
3. `./run.sh logs relay` has `chain reader started` and, with the helper key, `chain helper on`. A "refused a range" line
   means `BUZZ_CHAIN_LOG_RANGE` is too large for the node: lower it and `./run.sh restart`.
4. `curl -sI https://<host>/sw.js` answers 200 with a JavaScript type; `https://<host>/assets/manifest.webmanifest` answers 200;
   `https://<host>/welcome` answers the app's page, not a 404.
5. `./run.sh backup`, then `./run.sh verify-backup backups/<newest>.tar.age`. Rehearse a restore on another machine before
   inviting anyone (`docs/v3-review/RESTORE-REHEARSAL.md`).

### Phase J. The owner signs in, and the phone walk (owner)

This is a **person's** job. You prepare it and watch the logs while they do it.

1. The owner opens `https://<host>`, chooses Sign up, then "I already have an account", pastes the owner's secret key on
   their own device, and names the account.
2. The owner walks `docs/next-version/TRY-IT.md` sections 3 and 4 on a phone, using a wallet app's browser, with a second
   account for the backer. The path: get play dollars (1 press), Back (2 presses, 1 field), see the Shares and the pot move
   after about a minute, Take out (2 presses) and see the money come back. A founder launches a project (about 2 presses, no fields).
3. While they do it, watch `./run.sh logs relay` and say nothing unless a line is an error. Copy no secret from it.
4. If a step fails, write down: the screen, the exact words on it, the time, and the matching log lines (redacted). Go to
   section 6.

### Phase K. Backups and watching (server)

- Nightly backup and a daily copy that leaves the machine: `deploy/ovh/README.md` section 4.
- Keep an eye on the helper's balance (`cast balance <helper address> --rpc-url <node>`): when it is dry, fee collection
  and settling stop without a message. The guide, step 15, says what else to watch.

## 3. What not to do

- Do not run the contracts' deploy from the server, or with a key you can read.
- Do not turn on the holder pause or the earlier-backers claim: the guide says leave them.
- Do not change `BUZZ_RELAY_PRIVATE_KEY` or any generated secret after the first start: the server becomes a different server.
- Do not invite anyone before the owner has the counsel-approved text in place and the first backup has been restored once.
- Do not mark the work done on your own. The owner's phone walk is the test. Never write that the owner has tested it.

## 4. If a key leaks

`DEPLOY-TEST-NETWORK.md` step 3b is the runbook for each of the four keys. Stop the server first if it is the signing key.

## 5. Done means

1. Phase I's five checks all look right.
2. A founder launched a project and a second account Backed and Took out, on a phone, and the owner says so.
3. A backup was made and a restore of it was rehearsed.
4. `docs/private/DEPLOY-REPORT.md` lists: the commit used, the Launcher address, the start block, the settings you set
   (names only), each check and what you saw, and everything that did not work. It holds no secret.

## 6. When something fails

Do not work around it. Write down, with no secret in it:

1. The phase and the exact command.
2. The full error text, or the log lines around it (`./run.sh logs relay`, or the build output). For a Docker build, the
   last 80 lines and the line that names the file or step.
3. What you checked and what you did not change.

Give the owner that text to bring back to the person working on the repository, who will fix it on branch `lite`. Then wait.
The most likely first failure is in phase F, because the image has not been built since the cuts. The second most likely is
a node that refuses `eth_getLogs` over the default range (phase I, check 3).

## What was proven before this plan

- The branch's tests passed in a development container: 754 app tests, 737 contract tests, the full phone journey on a local
  chain, and the same journey in GitHub's CI (run 46142731790, commit `992274ea4`).
- The app's build stage was proven outside Docker. **The Docker image was not built, and nothing was deployed to Sepolia.**
  That is what this plan is for.
