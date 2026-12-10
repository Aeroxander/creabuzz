// The request scripts/pq-agent.mjs makes when a payment is refused: one ordinary chat message in the project's channel,
// posted by running the buzz command (no shell, a deadline, a cap on what it may print). It is never reported as sent
// when it was not, and it is bounded: the same request is posted once in ten minutes and at most twenty are made in a day.
import { spawn } from "node:child_process";

import {
  ASK_WORDS,
  requestText,
} from "../packages/creaton-core/src/pq/agent-words.ts";
import {
  markPosted,
  mayRequest,
  noteRequest,
  requestsPath,
  StateBad,
} from "./pq-agent-state.mjs";

/** The longest the buzz command may run, and the most it may print (on each of its two outputs), in bytes. */
export const POST_TIMEOUT_MS = 30_000;
export const POST_OUTPUT_CAP = 65_536;

/** The arguments that make buzz post `content` in `channel`: a list, never a line for a shell. */
export const buzzArgs = (channel, content) => [
  "messages",
  "send",
  "--channel",
  channel,
  "--content",
  content,
];

/**
 * Run `command` with `args` and no shell. Gives `{ok: true}` when it exits 0, else `{ok: false, why}` with a short plain
 * reason (never the whole output): it could not start, it ran out of time, it printed too much, or it exited with a code.
 */
export function runBuzz(
  command,
  args,
  {
    env = process.env,
    timeoutMs = POST_TIMEOUT_MS,
    cap = POST_OUTPUT_CAP,
  } = {},
) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(result);
    };
    let child;
    try {
      child = spawn(command, args, {
        shell: false,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      finish({ ok: false, why: `${command} could not be started` });
      return;
    }
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({
        ok: false,
        why: `${command} took more than ${timeoutMs / 1000} seconds`,
      });
    }, timeoutMs);
    let stderr = "";
    let size = 0;
    const take = (stream, keep) =>
      stream.on("data", (chunk) => {
        size += chunk.length;
        if (size > cap) {
          child.kill("SIGKILL");
          finish({ ok: false, why: `${command} printed too much` });
          return;
        }
        if (keep && stderr.length < 200) stderr += chunk.toString("utf8");
      });
    take(child.stdout, false);
    take(child.stderr, true);
    child.on("error", (error) =>
      finish({
        ok: false,
        why:
          error?.code === "ENOENT"
            ? `${command} was not found: install the buzz command or give --buzz <path>`
            : `${command} could not be started`,
      }),
    );
    child.on("close", (code) => {
      if (code === 0) return finish({ ok: true });
      const line = stderr
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l !== "");
      finish({
        ok: false,
        why: `${command} exited with ${code}${line ? `: ${line.replace(/[^\x20-\x7e]/g, "").slice(0, 120)}` : ""}`,
      });
    });
  });
}

/**
 * Ask the founder for the payment that was refused. `ask` is `{to, amount, words, grantId}`. Gives one of
 *   `{requested: true}`                      the message was posted;
 *   `{requested: false, asked: true, note}`   the same request was posted a few minutes ago (nothing new posted);
 *   `{requested: false, askFailed}`           the founder could not be asked, and why.
 * It posts nothing without a channel, when the record says a bound was reached, or when the record cannot be read or
 * saved. The attempt is written to the record before the post, so a post that never comes back still counts toward the
 * day's twenty; it counts toward the ten-minute wait only once the post went through, so a failed post can be tried again.
 */
export async function askFounder(config, ask, { now, run = runBuzz, env }) {
  if (!config.channel)
    return { requested: false, askFailed: ASK_WORDS.noChannel };
  const path = requestsPath(config.stateDir);
  const key = `${ask.to.toLowerCase()}|${ask.amount}|${ask.grantId.toLowerCase()}`;
  const at = now();
  try {
    const may = mayRequest(path, key, at);
    if (!may.ok)
      return may.why === "recently"
        ? {
            requested: false,
            asked: true,
            note: ASK_WORDS.recently(may.minutes),
          }
        : { requested: false, askFailed: ASK_WORDS.tooMany(20) };
    noteRequest(path, key, at, false);
  } catch (error) {
    if (error instanceof StateBad)
      return { requested: false, askFailed: ASK_WORDS.stateBad(path) };
    return { requested: false, askFailed: ASK_WORDS.stateUnwritable(path) };
  }
  const posted = await run(
    config.buzz,
    buzzArgs(config.channel, requestText(ask)),
    { env },
  );
  if (!posted.ok)
    return { requested: false, askFailed: ASK_WORDS.postFailed(posted.why) };
  try {
    markPosted(path, key, at);
  } catch {
    // posted, but the ten-minute wait cannot be kept: said, and the attempt is already in the day's count
    return { requested: true, note: ASK_WORDS.stateUnwritable(path) };
  }
  return { requested: true };
}
