/**
 * Whether the old kit's backing pools have a place on Home and the portfolio: the Backing cards in Home's feed and
 * "Projects you back". Those groups belong to the old kit, so they show only when the build offers investing AND at least
 * one project in view has an old pool to read (a DAO-run project the build can read: `backingTarget`). Anywhere else the
 * groups draw nothing and the chain is asked nothing, and the pot's own groups (Your Shares, what the people you follow
 * back) stand alone.
 *
 * A project with a pot that also ran the old kit keeps its old pool here: what someone already holds there stays in sight.
 *
 * Alias-free on purpose: `old-pool-shown.test.mjs` drives it under `node --test`.
 */

import { type ChainEnv, viteEnv } from "../chain-config.ts";
import { type BackingRecord, backingTarget } from "./backing-target.ts";

/** The projects in view whose old pool may hold something: none when the build offers no investing. */
export function oldPoolProjects<T extends BackingRecord>(
  records: readonly T[],
  env: ChainEnv | undefined = viteEnv(),
): T[] {
  return records.filter(
    (record) => backingTarget(record, env).kind === "target",
  );
}

/** Whether the old pool's groups are drawn at all for these projects in view. */
export function oldPoolShown(
  records: readonly BackingRecord[],
  env: ChainEnv | undefined = viteEnv(),
): boolean {
  return records.some((record) => backingTarget(record, env).kind === "target");
}
