/**
 * How the full dashboard (`/admin`) signs: each request to the server's admin API carries a one-use NIP-98
 * authorization signed by whoever is signed in here, with their passkey or key, exactly as the escalated-reports
 * list does. The dashboard calls this with the admin API's own URL, which the server checks against its own
 * configuration, never this page's address.
 */

import { assertMayAct } from "@/shared/lib/action-guard";
import { makeNip98AuthHeader } from "@/shared/lib/nip98";

/**
 * The `Authorization` header for one dashboard request. A change (the dashboard sets feedback statuses) is made as the
 * person, so it waits while changed terms are not agreed to; reading does not.
 */
export function signAdminRequest(
  url: string,
  method: string,
  body?: Uint8Array,
): Promise<string> {
  if (method !== "GET") assertMayAct();
  // The body was written as JSON text, so the bytes read back as exactly the text that is hashed and sent.
  return makeNip98AuthHeader(url, method, {
    body: body === undefined ? undefined : new TextDecoder().decode(body),
  });
}
