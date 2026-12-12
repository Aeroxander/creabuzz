/**
 * The sentences of the four errors `AccessSales` gained with the operator and signed-buy steps of
 * docs/next-version/OPERATOR-RENEWALS.md: `SlotReserved` (an operator's first day), `TransferFailed` (the dollar refused a
 * payment), `NotOrders` (a buy that did not come through a signed order) and `BadKind` (an unknown kind of purchase).
 *
 * A file of its own, with no imports, so that `access-copy.ts` can take them with one spread
 * (`...SALES_ERROR_WORDS` in its `ERROR_WORDS`) without a cycle: `access-orders-copy.ts` imports `access-copy.ts`, and
 * `access-copy.ts` must not import that file back. Until that spread is there, `access-copy.test.mjs`'s walk of the generated
 * ABI names these four as having no words. Every sentence says what happened and what to do next, and that nothing was taken.
 *
 * Pure: no chain, no clock.
 */

/** What the screen knows that the contract's error does not carry: a date already written for people ("12 Feb"). */
export interface SalesErrorContext {
  date?: string;
}

const NOTHING_TAKEN = "Nothing was taken.";

/** The sentence for each of the four errors; a function when the screen's date makes it clearer. */
export const SALES_ERROR_WORDS = {
  SlotReserved: (c: SalesErrorContext) =>
    c.date === undefined
      ? `For the first day of the renewal window, one operator has the turn to renew this. ${NOTHING_TAKEN} It opens to everyone after that, and the subscriber can renew at any time.`
      : `For the first day of the renewal window, one operator has the turn to renew this. ${NOTHING_TAKEN} It opens to everyone on ${c.date}, and the subscriber can renew at any time.`,
  TransferFailed: `The dollar did not let this payment go through, so it was skipped. ${NOTHING_TAKEN} Try again later.`,
  NotOrders: `This purchase did not come through a signed order, so it was stopped. ${NOTHING_TAKEN} Start again from the buy button.`,
  BadKind: `That kind of purchase does not exist. ${NOTHING_TAKEN} Start again from the buy button.`,
} satisfies Record<string, string | ((context: SalesErrorContext) => string)>;
