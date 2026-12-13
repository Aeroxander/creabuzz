/**
 * The ids of the lines that say why a video cannot be picked yet. The composer's "Add a video" button points at them
 * (`aria-describedby`), so a person who cannot focus a disabled button still hears the reason. Kept apart from the sale fields,
 * which load only when a private video is chosen: the composer needs these names at once.
 */

/** The one line that says the project or wallet is not ready for a sale (reading, unread, not the runner, none), per composer. */
export const saleReasonId = (testId: string): string => `${testId}-sale-reason`;

/** The price's own problem line (a price the shop does not take). */
export const salePriceReasonId = (testId: string): string =>
  `${testId}-sale-reason-price`;
