/**
 * The contracts this client knows a passkey send may go to: the ones a project's record names, the dollar token its
 * rounds take, and the build's own contracts (its Launcher, its dollar, its Router), which each client passes in. The
 * passkey account only sends to these. It catches a client's own mistakes and keeps a person from signing a call to a
 * contract the client never read; it does not stop an attacker, who builds operations in their own code, and the dollar
 * token comes from the configured node, so it is only as honest as that node. The server's own allow-list is the one
 * that holds.
 */

const known = new Set<string>();

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** Remember contracts this client has read from the server's record or the chain; anything that is not an address is ignored. */
export function rememberSendTargets(
  addresses: Iterable<string | null | undefined>,
): void {
  for (const address of addresses)
    if (typeof address === "string" && ADDRESS.test(address))
      known.add(address.toLowerCase());
}

/** Every contract a passkey send may go to now, lower-case: the remembered ones and `built`, the build's own addresses. */
export function knownSendTargets(
  built: Iterable<unknown> = [],
): ReadonlySet<string> {
  const all = new Set(known);
  for (const address of built)
    if (typeof address === "string" && ADDRESS.test(address))
      all.add(address.toLowerCase());
  return all;
}

/** Forget what was remembered (a test, or another community's contracts). */
export function forgetSendTargets(): void {
  known.clear();
}
