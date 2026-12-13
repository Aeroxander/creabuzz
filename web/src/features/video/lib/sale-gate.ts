/**
 * Who may touch the draft's video while it is being put up for sale. The page's hook asks this before it starts a press, and
 * before it takes the video away:
 *
 * - one press at a time (a second click on Post while the wallet is open starts nothing, so the wallet is asked once);
 * - the video is not removed from under a press, and not once the sale shows on the network (the sale is live and only its
 *   post is left: Post again finishes it, or "Finish posting" does after a reload).
 *
 * Pure, so `sale-gate.test.mjs` drives the very code the hook runs under `node --test`.
 */

/** The state of one draft's sale. */
export class SaleGate {
  private pressing = false;
  private live = false;

  /** Starts a press. False when one is already running (nothing is started). */
  begin(): boolean {
    if (this.pressing) return false;
    this.pressing = true;
    return true;
  }

  /** The press is over (it landed, or it stopped). */
  end(): void {
    this.pressing = false;
  }

  /** The network shows the sale: only its post is left. */
  markLive(): void {
    this.live = true;
  }

  /** Whether a press is running. */
  get busy(): boolean {
    return this.pressing;
  }

  /** Whether the sale is on the network and its post is still to go. */
  get isLive(): boolean {
    return this.live;
  }

  /** Whether the video may be taken out of the draft now. */
  canRemove(): boolean {
    return !this.pressing && !this.live;
  }
}
