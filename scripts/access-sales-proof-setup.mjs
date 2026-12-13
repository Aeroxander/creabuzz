// The world of the A5 proofs (scripts/access-sales-proof.mjs, scripts/access-sales-composer-proof.mjs): a real chain with the pot
// and the sales contract, a project launched the way the app's Start launches one, three real key servers, the web app as built
// for production, and the browser with the web app's own stand-ins for the community server and its media store.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { makePages, nsecOf } from "./access-sales-proof-pages.mjs";
import {
  addressOf,
  buildApp,
  bundleFor,
  CHAIN_ID,
  deploy,
  freePort,
  KEYS,
  PEOPLE,
  root,
  serveApp,
  sh,
  startChain,
  startKeyServer,
  startShim,
  trackCloser,
} from "./access-sales-proof-world.mjs";

const requireHere = createRequire(import.meta.url);

/**
 * Brings the world up in `work` (a temporary folder the caller removes): the bundles, the chain, the contracts, the project of the
 * creator (person 0), the key servers, the built web app, and the play dollars everybody needs. `name` names the deployment.
 * Returns everything the stories read.
 */
export async function setUpWorld({ work, name }) {
  // --- the bundles: the creator's page code (browser) and the web app's own browser-test stand-ins (Node)
  const creatorJs = readFileSync(
    await bundleFor({
      entry: join(root, "scripts/access-sales-proof-entry.mjs"),
      dir: work,
      name: "creator",
      platform: "browser",
    }),
  );
  const nodeBundle = await bundleFor({
    entry: join(root, "scripts/access-sales-proof-node-entry.mjs"),
    dir: work,
    name: "helpers",
    platform: "node",
  });
  // The stand-in community server answers the address the app is served from: the helpers read it from E2E_PORT when they load.
  const appPort = await freePort();
  process.env.E2E_PORT = String(appPort);
  const cwd = process.cwd();
  process.chdir(join(root, "app"));
  const H = await import(pathToFileURL(nodeBundle).href);
  process.chdir(cwd);

  // --- the chain, the contracts, the three key servers and the web app
  const chain = await startChain();
  const d = deploy(chain, name);
  const who = Object.fromEntries(
    PEOPLE.map((name) => [name, addressOf(KEYS[name])]),
  );
  // The creator's project: a pot launched the way the app's Start launches one (the id is the hash of the project's record
  // address), so the server's numbers about it can be tied to it. The deploy script's own two plans are not used.
  const creatorNsec = nsecOf(0);
  const creatorNostr = H.pubkeyOf(creatorNsec);
  const coordinate = H.coordOf(creatorNostr, "harbor");
  const projectId = H.projectIdOf(coordinate);
  chain.send(
    KEYS.creator,
    d.launcher,
    "launch(bytes32,string,string,(uint32,uint256),bytes32)",
    projectId,
    "Harbor",
    "HRB",
    "(1000,10000000000000000000000000)",
    chain.read(d.launcher, "settingsHash()(bytes32)"),
  );
  const plan = H.chainKeyOf(who.creator, projectId);
  const planHex = plan.slice(2);
  const potParts = sh("cast", [
    "call",
    d.launcher,
    "projectByKey(bytes32)((address,address,address,address,address,uint64))",
    plan,
    "--rpc-url",
    chain.url,
  ])
    .replace(/[()]/g, "")
    .split(", ")
    .map((x) => x.split(" ")[0].toLowerCase());
  if (potParts[0] !== who.creator)
    throw new Error("the project was not launched under the creator's account");
  const pot = {
    shares: potParts[1],
    team: potParts[2],
    treasury: potParts[3],
    vester: potParts[4],
    launchedAt: Number(potParts[5]),
  };
  const sales = d.sales.toLowerCase();
  const day0 = await chain.now();
  const selector = (sig) => sh("cast", ["sig", sig]);
  const keyShim = await startShim(chain.url, {
    hasAccess: selector("hasAccess(address,bytes)"),
    currentSplit: selector("currentSplit()"),
  });
  const pageShim = await startShim(chain.url, {
    hasAccess: selector("hasAccess(address,bytes)"),
    currentSplit: selector("currentSplit()"),
  });
  const origin = `http://127.0.0.1:${appPort}`;
  const servers = [];
  for (let index = 0; index < 3; index += 1)
    servers.push(
      await startKeyServer({
        index,
        port: await freePort(),
        id: randomBytes(32).toString("hex"),
        rpcUrl: keyShim.url,
        sales: d.sales,
        access: d.access,
        origin,
      }),
    );
  const dist = join(work, "dist");
  buildApp({
    out: dist,
    env: {
      VITE_CREATON_CHAIN_ID: String(CHAIN_ID),
      VITE_CREATON_LAUNCHER: d.launcher,
      VITE_CREATON_DOLLAR: d.usd,
      VITE_CREATON_RPC_URL: pageShim.url,
      VITE_CREATON_ACCESS_SALES: d.sales,
      VITE_CREATON_ACCESS_SALES_FROM_BLOCK: String(d.salesBlock),
      VITE_CREATON_KEY_SERVERS: servers
        .map((s) => `${s.id}@${s.url}`)
        .join(","),
      VITE_ZERODEV_PROJECT_ID: "access-sales-proof",
      VITE_ZERODEV_CHAIN_ID: String(CHAIN_ID),
    },
  });
  await serveApp({
    dist,
    port: appPort,
    extra: {
      "/__creator.html":
        "<!doctype html><meta charset=utf-8><title>creator</title>",
      "/__creator.js": creatorJs,
    },
  });
  // Everybody needs play dollars (the test network's faucet gives 1,000 once to each account).
  for (const name of PEOPLE)
    if (name !== "keeper") chain.send(KEYS[name], d.usd, "faucet()");
  await chain.settle();
  return {
    H,
    chain,
    d,
    who,
    coordinate,
    creatorNostr,
    creatorNsec,
    projectId,
    plan,
    planHex,
    pot,
    sales,
    day0,
    keyShim,
    pageShim,
    origin,
    servers,
  };
}

/**
 * The browser, the stand-in community server and its media store, and the pages of the people (`makePages`), for a world that is
 * up. `pages.blank()` is the creator's sealing page.
 */
export async function openBrowserWorld(world) {
  const { H, chain, who, origin, pageShim } = world;
  // --- the browser, the stand-in community server and its media store, and the creator's sealing page
  const { chromium } = requireHere("playwright");
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM,
    args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
  });
  trackCloser("browser", () => browser.close());
  const relay = H.createMockRelay();
  const store = H.createMediaStore(origin);
  const serverKey = H.pubkeyOf("e8".repeat(32));
  const pages = makePages({
    H,
    browser,
    origin,
    relay,
    store,
    anvil: chain.url,
    appRpc: pageShim.url,
    who,
    serverKey,
    settle: () => chain.settle(),
  });
  trackCloser("pages", () => pages.closeAll());
  return { browser, relay, store, serverKey, pages };
}

/**
 * Puts the creator's project in the community server of the stand-ins: its record and the server's numbers about it, tied to the
 * real pot of the project (its key, its launcher, its contracts and the wallet of the one who runs it), so the page can sell for it.
 */
export function seedProject({ world, relay, serverKey }) {
  const { H, who, d, pot, plan, projectId, coordinate, creatorNostr } = world;
  const numbers = H.numbersV2Content({
    coordinate,
    now: H.now(),
    patch: (c) => {
      c.key = plan;
      c.projectId = projectId;
      c.founder = who.creator;
      c.launcher = d.launcher.toLowerCase();
      c.launchedAt = pot.launchedAt;
      c.contracts = {
        ...c.contracts,
        treasury: pot.treasury,
        shares: pot.shares,
        team: pot.team,
        vester: pot.vester,
        dollar: d.usd.toLowerCase(),
      };
      c.runner = { address: who.creator, isPair: false, signers: null };
    },
  });
  relay.seed(
    H.projectRecord(creatorNostr, "harbor", "Harbor", H.now() - 3000, {
      content: { phase: "building" },
      tags: [["chain-key", plan]],
    }),
  );
  relay.seed(H.event(39009, serverKey, numbers, [["d", plan]], H.now() - 60));
}
