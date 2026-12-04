import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { KIND_DM_RELAY_LIST } from "@/shared/constants/kinds";
import {
  existingUserPubkey,
  nip44DecryptAsUser,
  nip44EncryptAsUser,
  signAsUser,
} from "@/shared/lib/identity";
import { isSigningBlockedError } from "@/shared/lib/nostr-signer";
import { publishEvent } from "@/shared/lib/publish-event";
import { relayWsUrl } from "@/shared/lib/relay-url";

import { publishFeedEvent } from "../feed/use-feed";
import { MIRROR_TIMEOUT_MS, withTimeout } from "../feed/lib/mirror";
import {
  createDirectMessageWraps,
  type DirectMessage,
  type DmSigner,
  dmRelays,
  groupConversations,
  openGiftWrap,
} from "./lib/nip17";
import { readInboxWraps } from "./lib/inbox-read";
import type { SignedEvent } from "./lib/timeline";
import { readEvents, readLatest } from "./read";
import { socialKeys } from "./use-social-data";

const DECRYPT_CONCURRENCY = 4;

/** The durable identity as a DM signer — passkey, extension or stored key. */
function userDmSigner(me: string): DmSigner {
  return {
    pubkey: me,
    sign: (template) => signAsUser(template) as Promise<SignedEvent>,
    encrypt: nip44EncryptAsUser,
    decrypt: nip44DecryptAsUser,
  };
}

/** Wraps already opened, by id (null = not a 1:1 message), so a refresh opens only new ones. */
const opened = new Map<string, DirectMessage | null>();

async function mapLimited<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

const messagesKey = (me: string | null) => [...socialKeys.all, "dms", me];

/** How often the inbox is read again: often while Messages is open, slowly elsewhere (for the nav's dot). */
const MESSAGES_OPEN_POLL_MS = 5_000;
const MESSAGES_ELSEWHERE_POLL_MS = 20_000;

/**
 * Your NIP-17 conversations, opened in this browser with your key. `open` while Messages or a conversation is on
 * screen: new messages are then read every five seconds instead of every twenty. Never while the page is hidden. Each
 * read after the first asks only for what can have arrived since the one before.
 */
/** The id a message carries on this page until the server has stored it. */
const PENDING_PREFIX = "pending-";

/** Whether a message is still being sent (shown at once, before the server has stored it). */
export function isSending(message: { id: string }): boolean {
  return message.id.startsWith(PENDING_PREFIX);
}

export function useConversations({ open = false }: { open?: boolean } = {}) {
  const me = existingUserPubkey();
  return useQuery({
    queryKey: messagesKey(me),
    enabled: Boolean(me),
    staleTime: 10_000,
    refetchInterval: open ? MESSAGES_OPEN_POLL_MS : MESSAGES_ELSEWHERE_POLL_MS,
    refetchIntervalInBackground: false,
    queryFn: async (): Promise<DirectMessage[]> => {
      const self = me as string;
      const base = userDmSigner(self);
      // A locked passkey cannot open anything yet. That is not "this wrap is not a message for you": such a wrap is
      // left unopened (to be opened once it is unlocked) and the read fails with the unlock sentence.
      let blocked: unknown = null;
      const signer: DmSigner = {
        ...base,
        decrypt: async (peer, text) => {
          try {
            return await base.decrypt(peer, text);
          } catch (error) {
            if (isSigningBlockedError(error)) blocked = error;
            throw error;
          }
        },
      };
      // The full inbox the first time, then only what can have arrived since (merged, bounded): `lib/inbox-read.ts`.
      const wraps = await readInboxWraps(
        `${relayWsUrl()}|${self}`,
        self,
        (filter) => readEvents(filter) as Promise<SignedEvent[]>,
      );
      await mapLimited(
        wraps.filter((w) => !opened.has(w.id)),
        DECRYPT_CONCURRENCY,
        async (wrap) => {
          if (blocked) return;
          const message = await openGiftWrap(signer, wrap);
          if (!blocked) opened.set(wrap.id, message);
        },
      );
      if (blocked) throw blocked;
      return wraps.flatMap((w) => opened.get(w.id) ?? []);
    },
    select: groupConversations,
  });
}

/**
 * Send a message: one wrap to the recipient and one to yourself on this relay,
 * plus the recipient's own DM relays (kind 10050) so apps like 0xchat that
 * listen elsewhere still receive it. Those extra copies are best-effort.
 */
export function useSendMessage() {
  const queryClient = useQueryClient();
  const me = existingUserPubkey();
  return useMutation({
    mutationFn: async ({
      peer,
      content,
    }: {
      peer: string;
      content: string;
    }) => {
      if (!me) throw new Error("Sign in to send messages.");
      const { toRecipient, toSelf } = await createDirectMessageWraps(
        userDmSigner(me),
        peer,
        content,
      );
      const community = relayWsUrl();
      const ok = (r: { accepted: boolean; message?: string }) => {
        if (!r.accepted)
          throw new Error(
            r.message ?? "The server did not accept this message. Try again.",
          );
      };
      // Both copies at once: your own copy waiting behind theirs could be cut off by leaving the page, and the message
      // would then be missing from your side of the conversation.
      const [theirs, yours] = await Promise.all([
        publishEvent(community, toRecipient, { signAuth: signAsUser }),
        publishEvent(community, toSelf, { signAuth: signAsUser }),
      ]);
      ok(theirs);
      ok(yours);

      const theirRelays = dmRelays(
        await readLatest(KIND_DM_RELAY_LIST, peer).catch(() => null),
      ).filter((r) => r.replace(/\/+$/, "") !== community.replace(/\/+$/, ""));
      await Promise.all(
        theirRelays.map((relay) =>
          withTimeout(
            publishEvent(relay, toRecipient, { signAuth: signAsUser }),
            MIRROR_TIMEOUT_MS,
            `deliver to ${relay}`,
          ).catch((error) => {
            console.info("[social] dm delivery skipped", relay, String(error));
          }),
        ),
      );
    },
    onMutate: async ({ peer, content }) => {
      if (!me) return;
      await queryClient.cancelQueries({ queryKey: messagesKey(me) });
      const stamp = `${PENDING_PREFIX}${Date.now()}`;
      queryClient.setQueryData<DirectMessage[]>(messagesKey(me), (old) => [
        ...(old ?? []),
        {
          id: stamp,
          wrapId: stamp,
          from: me,
          peer,
          content,
          at: Math.floor(Date.now() / 1000),
        },
      ]);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: messagesKey(me) });
    },
  });
}

/** Whether you have published a DM relay list saying you receive DMs here. */
export function useHasDmRelayList() {
  const me = existingUserPubkey();
  return useQuery({
    queryKey: [...socialKeys.lists, "dm-relays", me],
    enabled: Boolean(me),
    staleTime: 5 * 60_000,
    queryFn: async () =>
      (await readLatest(KIND_DM_RELAY_LIST, me as string)) !== null,
  });
}

/** Publish a kind 10050 naming this relay so other NIP-17 apps deliver here. */
export function usePublishDmRelayList() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      publishFeedEvent({
        kind: KIND_DM_RELAY_LIST,
        tags: [["relay", relayWsUrl()]],
        content: "",
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: [...socialKeys.lists, "dm-relays"],
      });
    },
  });
}
