// Repair of a group: when a piece's deal is lost (its operator was slashed, left or stopped proving), a new deal is
// opened for the very same piece, with a new operator, so the group is whole again before more pieces are lost.
//
// A lost piece is not fetched from anywhere; it is COMPUTED. Anyone who holds any k of the group's pieces can work out
// every other piece (rs-code.ts) and check the result against the root the group record names for it (group.ts)
// before a deal is opened. The new deal has the same file name and the same root as the lost one had, so the record
// does not change and nothing that points at the group needs to know. Who pays: the slashed stake of the lost piece's
// operator is what funds the new deal (the storage network's slash payout); that is a rule of the deal contract, not of
// this code, which only says what to open and from which pieces.
//
// `repairPlan` is pure: given which pieces are alive it says what to reopen and which k pieces to read once for all of
// it. `repairPiece` does the work for one piece held in memory. A repairer of large pieces uses `recipeFor` and
// `applyRecipe` from rs-code.ts on slices (the reading and checking of each piece is then its own), and finishes by
// checking the whole new piece with `pieceFits`.

import { ErasureError, type NumberedPiece, recoverPieces } from "./rs-code.ts";
import { type Group, pieceFits } from "./group.ts";

/** Where a group stands. */
export type GroupState =
  /** Every piece is alive. */
  | "whole"
  /** Some pieces are lost but at least k are alive: the file can be read and the lost pieces rebuilt. */
  | "degraded"
  /** Fewer than k pieces are alive: no repair can bring the file back. */
  | "lost";

export type RepairPlan = {
  state: GroupState;
  /** The pieces whose deals are alive, in order. */
  alive: number[];
  /** The pieces whose deals are lost, in order. */
  lost: number[];
  /** Alive pieces beyond the k needed: how many more can be lost before the file is gone. Negative when lost. */
  spare: number;
  /** The new deals to open now: the lost pieces, or none when the plan waits (`minSpare`) or nothing can be done. */
  reopen: number[];
  /** The k pieces to read, once, to compute every piece in `reopen`; empty when `reopen` is. Data pieces first. */
  from: number[];
};

/**
 * What to repair, given the numbers of the pieces whose deals are alive.
 *
 * `minSpare` is how thin the group may get before repair starts: repair when the spare pieces are at or below it and
 * something is lost. The default, m, repairs after any loss. A lower number saves repair traffic by waiting for
 * several losses to be fixed together, and leaves less room if another piece fails meanwhile; 0 waits until the group
 * is down to exactly k pieces.
 */
export function repairPlan(
  group: Group,
  alive: readonly number[],
  options: { minSpare?: number } = {},
): RepairPlan {
  const all = group.k + group.m;
  const minSpare = options.minSpare ?? group.m;
  if (!Number.isInteger(minSpare) || minSpare < 0 || minSpare > group.m) {
    throw new ErasureError(
      "bad-shape",
      `minSpare is a whole number from 0 to ${group.m}`,
    );
  }
  const live = new Set<number>();
  for (const index of alive) {
    if (!Number.isInteger(index) || index < 0 || index >= all) {
      throw new ErasureError("bad-shape", `this group has no piece ${index}`);
    }
    live.add(index);
  }
  const aliveList = [...live].sort((a, b) => a - b);
  const lost = Array.from({ length: all }, (_, i) => i).filter(
    (i) => !live.has(i),
  );
  const spare = aliveList.length - group.k;
  const state: GroupState =
    spare < 0 ? "lost" : lost.length === 0 ? "whole" : "degraded";
  const act = state === "degraded" && spare <= minSpare;
  return {
    state,
    alive: aliveList,
    lost,
    spare,
    reopen: act ? lost : [],
    from: act ? aliveList.slice(0, group.k) : [],
  };
}

/**
 * Piece `index` computed from pieces found elsewhere. Each source is checked against its root first and set aside if it
 * does not match; at least k good ones are needed ("too-few-pieces" otherwise). The result is checked against the root
 * the group names for `index` before it is returned: a result that does not match means the group record itself is
 * wrong (its roots were not made from one file) and throws "inconsistent-group", so a deal is never opened on a piece
 * nobody can prove.
 */
export function repairPiece(
  group: Group,
  index: number,
  sources: readonly NumberedPiece[],
): Uint8Array {
  if (!Number.isInteger(index) || index < 0 || index >= group.k + group.m) {
    throw new ErasureError("bad-shape", `this group has no piece ${index}`);
  }
  const good: NumberedPiece[] = [];
  const seen = new Set<number>();
  for (const source of sources) {
    if (seen.has(source.index)) continue;
    if (pieceFits(group, source.index, source.bytes)) {
      seen.add(source.index);
      good.push(source);
    }
  }
  const made = recoverPieces(group.k, group.m, good, [index])[0] as Uint8Array;
  if (!pieceFits(group, index, made)) {
    throw new ErasureError(
      "inconsistent-group",
      `piece ${index} computed from good pieces does not match its root: the group record is wrong`,
    );
  }
  return made;
}
