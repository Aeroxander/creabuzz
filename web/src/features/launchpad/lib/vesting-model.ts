/**
 * A launch's vesting config and its strict parser, split out of `models.ts`
 * (which re-exports both) so it stays under the file-size gate. Alias-free
 * with `.ts` specifiers, so `node --test` drives it like its neighbours.
 */

interface VestingTranche {
  /** Unlocks when the token price reaches this multiple of the floor. */
  multiple: number;
  /** Tranche size in percent of the unlocked pool (sums to 100). */
  percent: number;
}

export interface VestingConfig {
  /** Blocks before the first tranche can unlock. */
  cliffBlocks: number;
  /** Price-multiple tranches, ascending. */
  tranches: VestingTranche[];
  /** TWAP window used to observe the price (blocks). */
  twapWindow: number | null;
}

export function parseVesting(value: unknown): VestingConfig | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const v = value as Record<string, unknown>;
  if (typeof v.cliffBlocks !== "number" || !Array.isArray(v.tranches)) {
    return null;
  }
  const tranches: VestingTranche[] = [];
  for (const raw of v.tranches) {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw))
      return null;
    const t = raw as Record<string, unknown>;
    if (typeof t.multiple !== "number" || typeof t.percent !== "number") {
      return null;
    }
    tranches.push({ multiple: t.multiple, percent: t.percent });
  }
  if (tranches.length === 0) return null;
  return {
    cliffBlocks: v.cliffBlocks,
    tranches,
    twapWindow: typeof v.twapWindow === "number" ? v.twapWindow : null,
  };
}
