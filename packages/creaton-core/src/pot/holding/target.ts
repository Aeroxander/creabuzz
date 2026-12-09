/**
 * Where a project's money lives, as far as a take-out or a look at what a person holds needs: the chain, the Treasury, the
 * two Share tokens and the Vester. It comes from the server's record when there is one and from the Launcher when there
 * is not, so a person can always reach their Shares.
 */
export interface MoneyTarget {
  chainId: number;
  /** The project's chain key (what history is kept under). */
  key: string;
  treasury: string;
  shares: string;
  team: string;
  vester: string;
  /** The dollar's address when it is known (the record names it; the Launcher fallback reads it). */
  dollar: string | null;
  /** The dollars here are play money (always, until real money is switched on). */
  playMoney: boolean;
  /**
   * The pause contract the project's record names, or null/absent. Only a hint: where Shares are approved to is always what
   * the Treasury itself says (`pauseGateOf`). A hint makes a failed read of the pause a stop instead of a "none".
   */
  pauseHint?: string | null;
}
