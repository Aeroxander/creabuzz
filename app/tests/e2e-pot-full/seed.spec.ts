import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "@playwright/test";
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
} from "nostr-tools/pure";
import {
  goalRecordTemplate,
  projectRecordTemplate,
} from "../../src/features/start/start-record";
import * as pot from "../../../packages/creaton-core/src/pot/pot-calls.ts";
import {
  postTaskRecord,
  takeRecord,
  type ProjectTask,
} from "../../src/features/tasks/task-record";
import { walletOf } from "../anvil/pot-chain";
import { backFor, checkIn, launchProject } from "../e2e/helpers/live-chain";
import {
  NOT_RUNNABLE,
  nameTheLaunch,
  ok,
  publishSigned,
  RUN,
  startMiner,
  waitForRecord,
  worldOnThisChain,
} from "./world";

/**
 * Not a test: `scripts/pot-full-loop.sh --serve` runs this once to leave a project on the local chain and the server for a
 * person to try on a phone. A throwaway founder key (made here, never printed or stored) starts "Lantern" through the same
 * records the app's Start writes, launches it on the chain from anvil's second account, names the launch in the record, and a
 * first backer puts 50 play dollars in so the page has numbers. The link goes to `serve.json` in the run's folder.
 */
test.skip(
  NOT_RUNNABLE !== null || process.env.POT_SERVE !== "1",
  "only run by scripts/pot-full-loop.sh --serve",
);

test("leave a demo project for a person to try", async () => {
  const w = await worldOnThisChain();
  const stopMiner = startMiner();
  // In the earlier-backers world the project is "Project zero", signed by the key that world's list was made for (a throwaway made
  // from a public string, worth nothing): the claim contract was bound to that project's key at deploy.
  const earlier =
    process.env.POT_WORLD_KIND === "earlier" && process.env.POT_EARLIER_FILE
      ? (JSON.parse(readFileSync(process.env.POT_EARLIER_FILE, "utf8")) as {
          links: { index: number; fragment: string }[];
        })
      : null;
  const key = earlier
    ? createHash("sha256").update("creaton earlier-grant test world").digest()
    : generateSecretKey();
  const pub = getPublicKey(key);
  const id = earlier ? "zero" : "lantern";
  const now = Math.floor(Date.now() / 1000);
  const draft = earlier
    ? {
        name: "Project zero",
        goal: "A first project, older than this network.",
        how: "Its earlier backers are listed.",
      }
    : {
        name: "Lantern",
        goal: "Solar lamps that ten night-market stalls use.",
        how: "Ten stalls light up with them.",
      };
  const record = projectRecordTemplate(id, draft, now);
  await publishSigned(
    finalizeEvent(
      {
        kind: 0,
        tags: [],
        content: JSON.stringify({ name: "Demo founder" }),
        created_at: now,
      },
      key,
    ),
    key,
  );
  await publishSigned(finalizeEvent(record, key), key);
  const goal = goalRecordTemplate(pub, id, draft);
  await publishSigned(finalizeEvent({ ...goal, created_at: now }, key), key);
  const project = await launchProject(w, id, pub);
  await nameTheLaunch(key, pub, id, project.key);
  await backFor(w, project, w.who.member, 50n);
  await waitForRecord(
    project.key,
    "the first backer's money is in",
    (n) => n.totals.joined === "50000000",
    120,
  );
  ok("a demo project is on the chain and the server shows its numbers");

  // One planned task, so a phone has something to read about the task queue: the team (the throwaway founder) posted it, a
  // worker (a throwaway key) took it and named anvil's account number 5 as the wallet to be paid at, and the team planned its
  // pay on the chain. The notice is long: the chain's clock has to be moved to try the worker's side (see the script's words).
  const coordinate = `37001:${pub}:${id}`;
  const taskWhat = "Paint the lamp shades";
  const taskEvent = finalizeEvent(postTaskRecord(coordinate, taskWhat, 2), key);
  await publishSigned(taskEvent, key);
  const workerKey = generateSecretKey();
  await publishSigned(
    finalizeEvent(
      {
        kind: 0,
        tags: [],
        content: JSON.stringify({ name: "Demo worker" }),
        created_at: now,
      },
      workerKey,
    ),
    workerKey,
  );
  await publishSigned(
    finalizeEvent(
      takeRecord(
        coordinate,
        { id: taskEvent.id, author: pub } as ProjectTask,
        w.who.stranger,
      ),
      workerKey,
    ),
    workerKey,
  );
  await checkIn(w, project);
  await walletOf(w.who.founder).sendCalls(
    [
      pot.announceTaskCall({
        treasury: project.treasury,
        what: `0x${taskEvent.id}`,
        payee: w.who.stranger,
        maxDollars: 2_000_000n,
        shareBps: 449,
      }),
    ],
    31337,
  );
  await waitForRecord(
    project.key,
    "the server read the planned task",
    (n) => n.tasks?.list.some((row) => row.state === "announced") === true,
    120,
  );
  ok("a task is planned on the chain and the server shows it");
  writeFileSync(
    resolve(RUN.stateDir, "serve.json"),
    JSON.stringify({
      link: `/p/${id}-${pub.slice(0, 16)}`,
      key: project.key,
      // The web app's page for the project needs the founder's whole key, and its real-chain run reads the contracts.
      id,
      founder: pub,
      treasury: project.treasury,
      shares: project.shares,
      dollar: project.dollar,
      ...(earlier ? { earlierLinks: earlier.links } : {}),
    }),
  );
  stopMiner();
});
