import { useEffect, useMemo, useRef, useState } from "react";

import { resolveUserName, useProfiles } from "@/features/profiles/use-profiles";
import { Button } from "@/shared/ui/button";
import { MAX_CHAT_CHARS } from "@creaton/core/storage/live-chat.ts";
import type { ChatClock } from "@creaton/core/storage/live-chat.ts";

import { CHAT_COPY, noPictureWords, removeLabel } from "../lib/live-chat-copy";
import { LIVE_COPY } from "../lib/live-copy";
import { useLiveChat } from "../use-live-chat";

/**
 * The chat beside a live's picture. A viewer reads each message when the picture reaches the moment it was written (a
 * message held back is shown as nothing); the creator reads them as they arrive. Whoever is not in the room can read the
 * picture but not the chat, and is told so.
 */
export function LiveChatPanel({
  room,
  session,
  mode,
  clock,
}: {
  room: string;
  session: string;
  mode: "viewer" | "creator";
  clock: () => ChatClock;
}) {
  const chat = useLiveChat({ room, session, mode, clock });
  const authors = useMemo(
    () => chat.messages.map((message) => message.pubkey),
    [chat.messages],
  );
  const { data: profiles } = useProfiles(authors);
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const list = useRef<HTMLDivElement | null>(null);
  /** True while the list is scrolled to its end: new messages then keep it there; one scrolled up is left alone. */
  const atEnd = useRef(true);
  const count = chat.messages.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new message is the reason to scroll
  useEffect(() => {
    const element = list.current;
    if (element && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [count]);

  const blocked = chat.refusal !== null;
  const typing = !blocked && chat.canType;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!typing || chat.sending) return;
    const result = await chat.send(draft);
    if (result.ok) {
      setDraft("");
      setProblem(null);
    } else {
      setProblem(result.words);
    }
  };

  return (
    <section
      className="space-y-2"
      aria-labelledby="live-chat-heading"
      data-testid="live-chat"
      data-mode={mode}
    >
      <h2 id="live-chat-heading" className="text-lg font-semibold">
        {CHAT_COPY.heading}
      </h2>
      <p className="text-xs text-muted-foreground">
        {mode === "creator" ? CHAT_COPY.creatorHint : CHAT_COPY.viewerHint}
      </p>
      {chat.refusal ? (
        <p role="alert" className="text-sm" data-testid="live-chat-refused">
          {chat.refusal}
        </p>
      ) : (
        <>
          <div
            ref={list}
            role="log"
            aria-live="polite"
            aria-relevant="additions"
            aria-label={CHAT_COPY.listLabel}
            // Scrollable by keyboard: a list that scrolls must be reachable without a pointer.
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling log is focusable so keys can scroll it
            tabIndex={0}
            onScroll={(e) => {
              const el = e.currentTarget;
              atEnd.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 24;
            }}
            className="h-64 max-w-2xl overflow-y-auto rounded-md border border-border bg-background p-2 text-sm"
            data-testid="live-chat-list"
          >
            {count === 0 ? (
              <p className="text-muted-foreground">{CHAT_COPY.empty}</p>
            ) : null}
            <ol className="space-y-1">
              {chat.messages.map((message) => {
                const name = resolveUserName(
                  profiles?.[message.pubkey],
                  message.pubkey,
                );
                return (
                  <li
                    key={message.id}
                    className="flex items-start gap-2 break-words"
                    data-testid="live-chat-message"
                    data-id={message.id}
                    data-at={message.at}
                  >
                    <span className="min-w-0 flex-1">
                      <span
                        className="font-medium"
                        data-testid="live-chat-name"
                      >
                        {name}
                      </span>{" "}
                      <span data-testid="live-chat-text">{message.text}</span>
                    </span>
                    {chat.canRemove ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={removeLabel(name)}
                        onClick={async () => {
                          const result = await chat.remove(message.id);
                          setProblem(result.ok ? null : result.words);
                        }}
                        data-testid="live-chat-remove"
                      >
                        {CHAT_COPY.remove}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </div>
          {chat.status === "reconnecting" ? (
            <p role="status" className="text-xs text-muted-foreground">
              {CHAT_COPY.reconnecting}
            </p>
          ) : null}
          <form
            className="flex max-w-2xl items-end gap-2"
            onSubmit={submit}
            data-testid="live-chat-form"
          >
            <label className="flex flex-1 flex-col gap-1 text-sm">
              {CHAT_COPY.inputLabel}
              <input
                type="text"
                className="rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                value={draft}
                maxLength={MAX_CHAT_CHARS}
                autoComplete="off"
                enterKeyHint="send"
                disabled={!typing}
                onChange={(e) => setDraft(e.target.value)}
                data-testid="live-chat-input"
              />
            </label>
            <Button
              type="submit"
              disabled={!typing || chat.sending || draft.trim() === ""}
              data-testid="live-chat-send"
            >
              {CHAT_COPY.send}
            </Button>
          </form>
          {!chat.canType ? (
            <p className="text-xs text-muted-foreground">
              {noPictureWords(mode)}
            </p>
          ) : null}
          <p
            role="status"
            className="min-h-4 text-sm"
            data-testid="live-chat-problem"
          >
            {problem}
          </p>
        </>
      )}
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer select-none font-medium">
          {LIVE_COPY.technical}
        </summary>
        <pre
          className="mt-1 whitespace-pre-wrap break-words"
          data-testid="live-chat-json"
        >
          {JSON.stringify({ status: chat.status, ...chat.counts }, null, 1)}
        </pre>
      </details>
    </section>
  );
}
