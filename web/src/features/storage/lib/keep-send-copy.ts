/**
 * What the keep dialog says about sending a video's files straight to servers, in plain words. Silent when there was
 * nothing to say (no server takes files this way yet, or every copy is taken): the fetch from the community's server is
 * how copies were always placed, and a sentence about a road not taken would only worry anyone. When something was
 * tried, or the list of servers could not be looked up, it says so and says that the rest will fetch the files
 * themselves.
 *
 * Pure and alias-free on purpose: `keep-send-copy.test.mjs` drives it under `node --test`.
 */

import type { Delivery } from "./keep-send.ts";

/** The look for servers failed (their list, or the chain's word on them). */
export const SEND_LOOKUP_FAILED =
  "Couldn't look up the servers that take files directly. They will fetch the files themselves.";

const copies = (n: number) => (n === 1 ? "1 copy" : `${n} copies`);

/** What the dialog shows of a send: files going (which one, of how many), or what it came to. */
export type DeliveryView =
  | { kind: "sending"; index: number; total: number }
  | { kind: "text"; text: string }
  | null;

/** The line for a send, for the polite status; null when there is nothing to say. */
export function deliveryLine(view: DeliveryView): string | null {
  if (view === null) return null;
  return view.kind === "sending"
    ? sendingProgress(view.index, view.total)
    : view.text;
}

/** The polite line while files go: which one, of how many. */
export function sendingProgress(index: number, total: number): string {
  return total === 1
    ? "Sending the file to servers"
    : `Sending file ${index} of ${total} to servers`;
}

/** What a send came to, as one sentence for the person; null when there is nothing to say. */
export function deliveryText(delivery: Delivery): string | null {
  const tried = delivery.files.filter((f) => f.summary !== null);
  const unread = delivery.files.some((f) => f.unreadable);
  const wanted = delivery.files.reduce((n, f) => n + f.wanted, 0);
  const stored = tried.reduce((n, f) => n + f.stored, 0);
  if (delivery.cancelled)
    return stored > 0
      ? `Sending was stopped after ${copies(stored)}. The rest will be fetched by the servers themselves.`
      : "Sending was stopped. The servers will fetch the files themselves.";
  if (tried.length === 0 && !unread) return null;
  if (stored === 0)
    return "Couldn't send the files to a server. They will fetch them themselves.";
  if (stored >= wanted)
    return `Sent ${wanted === 1 ? "the 1 copy" : `all ${wanted} copies`} straight to servers.`;
  return `Sent ${stored} of ${copies(wanted)} straight to servers. The rest will be fetched by the servers themselves.`;
}
