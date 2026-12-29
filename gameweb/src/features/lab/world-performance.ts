/** localStorage key remembering the player's render-quality choice on this device. */
export const LOW_POWER_STORAGE_KEY = "creaton.worldLab.lowPower";

/** Resolved input for the compact performance HUD line. */
export interface PerfSummaryInput {
  fps: number;
  draws: number;
  instances: number;
  renderScale: number;
  backingWidth: number;
  backingHeight: number;
}

/**
 * Decide the initial low-power setting: an explicit stored choice ("1"/"0")
 * always wins; otherwise coarse-pointer devices (phones/tablets) start in
 * low-power mode and fine-pointer desktops start at medium quality.
 */
export function defaultLowPower(stored: string | null, coarsePointer: boolean): boolean {
  if (stored === "1") return true;
  if (stored === "0") return false;
  return coarsePointer;
}

/** One-line renderer readout for the performance HUD (or a measuring placeholder before frames arrive). */
export function perfSummaryText(perf: PerfSummaryInput | null): string {
  if (perf === null || perf.draws <= 0) return "Measuring renderer…";
  const scale = (Math.round(perf.renderScale * 100) / 100).toFixed(2);
  return `${Math.round(perf.fps)} fps · ${perf.draws} draws · ${perf.instances} instances · scale ${scale} · ${perf.backingWidth}×${perf.backingHeight}`;
}
