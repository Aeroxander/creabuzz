import type { QueryClient, QueryKey } from "@tanstack/react-query";

/**
 * Refresh what a write changed, so the reader sees it.
 *
 * A read already under way started before the write was stored. On a query that has no data yet (its first load) a
 * refresh joins that read instead of reading again, so the write would stay missing until something else reads: a post
 * made while Home was still loading did not show. Those reads are cancelled first, and every query on screen under
 * `keys` then reads again.
 */
export async function refreshAfterWrite(
  queryClient: QueryClient,
  keys: readonly QueryKey[],
): Promise<void> {
  await Promise.all(
    keys.map((queryKey) => queryClient.cancelQueries({ queryKey })),
  );
  await Promise.all(
    keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}
