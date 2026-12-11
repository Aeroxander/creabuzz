/**
 * The chat beside a live, for one reader: reads the room, holds each message until the picture reaches it (a viewer) or
 * shows it at once (the creator), sends a message tagged with where in the picture it was written, and applies the room's
 * removals.
 *
 * The rules are in core (`live-chat.ts`); this is the room code the app already has, used as it is: one subscription
 * to the room (`subscribeChannel`: the server sends what is stored, then what comes, as one request, so there is no gap
 * between history and live), `publishAsUser` to send, and `useModeratorRemovals` for a moderator's Remove. Nothing here
 * is a new way to talk to the server.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { OVERLAY_KINDS } from "@/features/channels/lib/overlay-kinds";
import {
  subscribeChannel,
  type SubscriptionStatus,
} from "@/features/channels/subscribe-channel";
import { useModeratorRemovals } from "@/features/channels/use-moderator-removals";
import { failureWords } from "@/shared/lib/readable-error";
import { liveRefusalText } from "@/shared/lib/refusal-text";
import { publishAsUser } from "@/shared/lib/publish-as-user";
import { relayWsUrl } from "@/shared/lib/relay-url";
import {
  CHAT_KIND,
  type ChatClock,
  type ChatCounts,
  type ChatMessage,
  chatTemplate,
  LiveChat,
  type LiveChatOptions,
  SendLimiter,
  streamMsFor,
} from "@creaton/core/storage/live-chat.ts";

import {
  CHAT_COPY,
  noPictureWords,
  sendLimitWords,
} from "./lib/live-chat-copy";

/**
 * The most room records kept for the moderator's rules to read (who may remove what): older ones fall off. A person's
 * deletion of their own message does not depend on this store: the chat itself knows who wrote each message it holds.
 */
const KEEP_RECORDS = 400;
/** How often the picture's clock is read to release held messages, in milliseconds. */
const CLOCK_MS = 250;
/** The room's history asked for with the subscription. */
const HISTORY = 100;

export interface UseLiveChatInput {
  room: string;
  session: string;
  mode: LiveChatOptions["mode"];
  /** Where the picture is now; read often, so it must be cheap. */
  clock: () => ChatClock;
}

type SendResult = { ok: true } | { ok: false; words: string };

export interface LiveChatView {
  messages: readonly ChatMessage[];
  counts: ChatCounts;
  /** The state of the room's subscription; null before the first attempt. */
  status: SubscriptionStatus | null;
  /** The reason in plain words when the server turned this reader away from the room for good; else null. */
  refusal: string | null;
  /** True when the reader is not in the room (said by the server, not guessed). */
  notInRoom: boolean;
  /** True when a send is on its way: one at a time. */
  sending: boolean;
  /** Whether a message typed now has a place in the picture (a viewer has none before the picture starts). */
  canType: boolean;
  /** The reader owns or administers the room or the community, so each message offers Remove. */
  canRemove: boolean;
  send: (text: string) => Promise<SendResult>;
  remove: (id: string) => Promise<SendResult>;
}

export function useLiveChat(input: UseLiveChatInput): LiveChatView {
  const { room, session, mode } = input;
  const clockRef = useRef(input.clock);
  clockRef.current = input.clock;
  const chat = useMemo(
    () => new LiveChat({ room, session, mode }),
    [room, session, mode],
  );
  const limiter = useMemo(() => new SendLimiter(), []);
  /** Bumped whenever what the page shows changes. */
  const [, bump] = useState(0);
  const [status, setStatus] = useState<SubscriptionStatus | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const shownRef = useRef<readonly ChatMessage[]>([]);
  const heldRef = useRef(0);
  const [canType, setCanType] = useState(false);

  /** Room records (messages, removals, deletions) kept to read removals from, newest last, bounded. */
  const records = useRef(
    new Map<
      string,
      {
        id: string;
        pubkey: string;
        kind: number;
        tags: readonly (readonly string[])[];
      }
    >(),
  );
  const [recordsVersion, setRecordsVersion] = useState(0);

  const refresh = useCallback(() => {
    const shown = chat.messages();
    const held = chat.counts().held;
    if (shown !== shownRef.current || held !== heldRef.current) {
      shownRef.current = shown;
      heldRef.current = held;
      bump((n) => n + 1);
    }
  }, [chat]);

  // The picture's clock: held messages are released as the play head reaches them.
  useEffect(() => {
    const step = () => {
      const clock = clockRef.current();
      chat.tick(clock);
      setCanType(streamMsFor(clock, mode) !== null);
      refresh();
    };
    step();
    const timer = setInterval(step, CLOCK_MS);
    return () => clearInterval(timer);
  }, [chat, mode, refresh]);

  // The room: one subscription (stored messages, then live ones, as one request).
  useEffect(() => {
    setStatus(null);
    setReason(null);
    records.current.clear();
    const stop = subscribeChannel(
      relayWsUrl(),
      {
        kinds: [CHAT_KIND, ...OVERLAY_KINDS],
        "#h": [room],
        limit: HISTORY,
      },
      {
        onEvent: (event) => {
          if (event.kind === CHAT_KIND) {
            // Read the clock first: a message that is already behind the picture is shown by this very call.
            chat.tick(clockRef.current());
            chat.offer(event);
            refresh();
          }
          if (event.kind === 5) {
            // The person who wrote a deletion may take down their own message, whatever else has gone by since.
            const named = event.tags
              .filter((tag) => tag[0] === "e" && typeof tag[1] === "string")
              .map((tag) => tag[1]);
            if (
              named.length > 0 &&
              chat.noteDeletion(event.pubkey, named) > 0
            ) {
              refresh();
            }
          }
          if (
            event.kind === CHAT_KIND ||
            event.kind === 5 ||
            event.kind === 9005
          ) {
            const kept = records.current;
            kept.delete(event.id);
            kept.set(event.id, {
              id: event.id,
              pubkey: event.pubkey,
              kind: event.kind,
              tags: event.tags,
            });
            if (kept.size > KEEP_RECORDS) {
              const oldest = kept.keys().next().value;
              if (oldest !== undefined) kept.delete(oldest);
            }
            setRecordsVersion((n) => n + 1);
          }
        },
        onStatus: (next, why) => {
          setStatus(next);
          setReason(next === "refused" ? (why ?? "") : null);
        },
      },
    );
    return stop;
  }, [room, chat, refresh]);

  // Removals: a moderator's, through the room's own rules. (A person's own deletion is read as it arrives, above.)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `recordsVersion` stands for the contents of `records`
  const list = useMemo(() => [...records.current.values()], [recordsVersion]);
  const moderation = useModeratorRemovals(room, list);
  useEffect(() => {
    if (moderation.removed.size > 0 && chat.remove(moderation.removed) > 0) {
      refresh();
    }
  }, [moderation.removed, chat, refresh]);

  const send = useCallback(
    async (text: string): Promise<SendResult> => {
      if (sendingRef.current) return { ok: false, words: CHAT_COPY.sending };
      const at = streamMsFor(clockRef.current(), mode);
      if (at === null) return { ok: false, words: noPictureWords(mode) };
      const verdict = limiter.check(text, Date.now());
      if (!verdict.ok) return { ok: false, words: sendLimitWords(verdict.why) };
      sendingRef.current = true;
      setSending(true);
      try {
        await publishAsUser(
          chatTemplate({ room, session, atMs: at, text: verdict.text }),
          CHAT_COPY.sendFailed,
        );
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          words: failureWords(error, CHAT_COPY.sendFailed).text,
        };
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
    },
    [room, session, mode, limiter],
  );

  const removeMessage = moderation.remove;
  const remove = useCallback(
    async (id: string): Promise<SendResult> => {
      try {
        await removeMessage(id);
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          words: failureWords(error, CHAT_COPY.removeFailed).text,
        };
      }
    },
    [removeMessage],
  );

  const refused = status === "refused";
  const notInRoom =
    refused && /not a channel member|access revoked/i.test(reason ?? "");
  return {
    messages: chat.messages(),
    counts: chat.counts(),
    status,
    refusal: refused
      ? notInRoom
        ? CHAT_COPY.notInRoom
        : liveRefusalText(reason)
      : null,
    notInRoom,
    sending,
    canType,
    canRemove: moderation.canRemove,
    send,
    remove,
  };
}
