#!/usr/bin/env tsx
import { readFile, writeFile } from "node:fs/promises";
import {
  replaySimulation,
  resolveSimOptions,
  runSimulation,
  type SimOptions,
  type SimResult,
} from "./harness.js";
import { canonicalJson } from "./invariants.js";

const HELP = `Deterministic in-memory simulation of the reference host runtime.

Usage:
  pnpm --filter @creaton/world-rooms sim -- [options]
  pnpm --filter @creaton/world-rooms sim -- --replay result.json [--out replay.json]

Options:
  --seed <text>            Evaluation seed (1..40 chars, default 1)
  --days <n>               Simulated days (2 s each, default 20)
  --players <n>            Simulated players 1..8 (default 4)
  --action-chance <0..1>   Action attempt chance per player per tick (default 0.55)
  --drop-rate <0..1>       Drop command deliveries (default 0)
  --duplicate-rate <0..1>  Redeliver each accepted command once, next tick (default 0)
  --delay-rate <0..1>      Delay command deliveries (default 0)
  --delay-max-ticks <n>    Maximum extra ticks for a delayed command (default 0)
  --restart-every <ticks>  Graceful restart every N ticks; 0 disables (default 0)
  --crash                  Use crash restarts (no flush) instead of graceful
  --fail-save-at <list>    Comma-separated 1-based store.save() attempts to reject
  --out <file>             Write the full result (event log + final state) as JSON
  --replay <file>          Replay an --out file and compare its events and state hash
  --json                   Print the full result instead of a summary
  --help                   Show this help

Exit code 0 only when the run (and replay, if requested) succeeded with no invariant failures.
`;

interface CliArgs {
  seed?: string;
  days?: number;
  players?: number;
  actionChance?: number;
  dropRate?: number;
  duplicateRate?: number;
  delayRate?: number;
  delayMaxTicks?: number;
  restartEveryTicks?: number;
  crash?: boolean;
  failSaveAt?: number[];
  out?: string;
  replay?: string;
  json?: boolean;
  help?: boolean;
}

function parseNumber(name: string, value: string): number {
  const parsed = Number(value);
  if (value.trim() === "" || !Number.isFinite(parsed)) throw new Error(`--${name} needs a finite number`);
  return parsed;
}

function parseInteger(name: string, value: string): number {
  const parsed = parseNumber(name, value);
  if (!Number.isInteger(parsed)) throw new Error(`--${name} needs an integer`);
  return parsed;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {};
  // pnpm forwards a literal "--" separator to the script; accept it optionally.
  const tokens = argv[0] === "--" ? argv.slice(1) : argv;
  for (let index = 0; index < tokens.length; index += 1) {
    const raw = tokens[index]!;
    if (!raw.startsWith("--")) throw new Error(`world-sim: unexpected argument ${raw}`);
    const [flag, inline] = raw.slice(2).split("=", 2);
    const take = (): string => {
      if (inline !== undefined) return inline;
      const value = tokens[index + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`--${flag} needs a value`);
      index += 1;
      return value;
    };
    switch (flag) {
      case "help":
        args.help = true;
        break;
      case "json":
        args.json = true;
        break;
      case "crash":
        args.crash = true;
        break;
      case "seed":
        args.seed = take();
        break;
      case "days":
        args.days = parseInteger("days", take());
        break;
      case "players":
        args.players = parseInteger("players", take());
        break;
      case "action-chance":
        args.actionChance = parseNumber("action-chance", take());
        break;
      case "drop-rate":
        args.dropRate = parseNumber("drop-rate", take());
        break;
      case "duplicate-rate":
        args.duplicateRate = parseNumber("duplicate-rate", take());
        break;
      case "delay-rate":
        args.delayRate = parseNumber("delay-rate", take());
        break;
      case "delay-max-ticks":
        args.delayMaxTicks = parseInteger("delay-max-ticks", take());
        break;
      case "restart-every":
        args.restartEveryTicks = parseInteger("restart-every", take());
        break;
      case "fail-save-at":
        args.failSaveAt = take()
          .split(",")
          .filter((entry) => entry.trim() !== "")
          .map((entry) => parseInteger("fail-save-at", entry.trim()));
        break;
      case "out":
        args.out = take();
        break;
      case "replay":
        args.replay = take();
        break;
      default:
        throw new Error(`world-sim: unknown option --${flag}`);
    }
  }
  return args;
}

function toOptions(args: CliArgs): SimOptions {
  return {
    seed: args.seed ?? 1,
    ...(args.days === undefined ? {} : { days: args.days }),
    ...(args.players === undefined ? {} : { players: args.players }),
    ...(args.actionChance === undefined ? {} : { actionChance: args.actionChance }),
    ...(args.dropRate === undefined ? {} : { dropRate: args.dropRate }),
    ...(args.duplicateRate === undefined ? {} : { duplicateRate: args.duplicateRate }),
    ...(args.delayRate === undefined ? {} : { delayRate: args.delayRate }),
    ...(args.delayMaxTicks === undefined ? {} : { delayMaxTicks: args.delayMaxTicks }),
    ...(args.restartEveryTicks === undefined ? {} : { restartEveryTicks: args.restartEveryTicks }),
    ...(args.crash ? { restartFlush: false } : {}),
    ...(args.failSaveAt === undefined ? {} : { failSaveAt: args.failSaveAt }),
  };
}

function summary(result: SimResult): Record<string, unknown> {
  return {
    ok: result.ok,
    seed: result.seed,
    options: result.options,
    ticks: result.ticks,
    stateHash: result.stateHash,
    events: result.events.length,
    invariants: result.invariants,
    firstFailure: result.firstFailure ?? null,
    commands: result.commands,
    coverage: result.coverage,
    saveAttempts: result.saveAttempts,
    saveFailures: result.saveFailures,
    restarts: result.restarts,
    wallMs: result.wallMs,
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help === true) {
    process.stdout.write(HELP);
    return;
  }
  if (args.replay !== undefined) {
    const raw = JSON.parse(await readFile(args.replay, "utf8")) as { options?: unknown; events?: unknown; stateHash?: unknown };
    if (raw.options === undefined || !Array.isArray(raw.events)) {
      throw new Error(`${args.replay} is not a full result file with options and events`);
    }
    const original = { options: raw.options as SimResult["options"], events: raw.events as SimResult["events"] };
    const replay = await replaySimulation(original);
    const eventsMatch = canonicalJson(replay.events) === canonicalJson(original.events);
    const hashMatch = replay.stateHash === raw.stateHash;
    const output = { replayOf: args.replay, replayMatches: replay.ok && eventsMatch && hashMatch, eventsMatch, hashMatch, ...summary(replay) };
    if (args.out !== undefined) await writeFile(args.out, `${JSON.stringify(replay, null, 2)}\n`);
    if (args.json === true) process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
    else {
      process.stdout.write(
        `${JSON.stringify(
          {
            replayOf: output.replayOf,
            replayMatches: output.replayMatches,
            eventsMatch: output.eventsMatch,
            hashMatch: output.hashMatch,
            ok: replay.ok,
            stateHash: replay.stateHash,
            events: replay.events.length,
            restarts: replay.restarts,
            wallMs: replay.wallMs,
            firstFailure: replay.firstFailure ?? null,
          },
          null,
          2,
        )}\n`,
      );
    }
    if (!output.replayMatches || !replay.ok) process.exitCode = 1;
    return;
  }

  const options = resolveSimOptions(toOptions(args));
  const result = await runSimulation(options);
  if (args.out !== undefined) await writeFile(args.out, `${JSON.stringify(result, null, 2)}\n`);
  if (args.json === true) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else process.stdout.write(`${JSON.stringify(summary(result), null, 2)}\n`);
  if (!result.ok) process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
