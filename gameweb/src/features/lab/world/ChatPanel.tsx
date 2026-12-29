import type { FormEvent, ReactNode, Ref } from "react";
import { ChevronDown, ChevronUp, Send, X } from "lucide-react";
import type { ChatLine } from "./types";

/** Chat card: emote row, world log, message form and desktop collapse / mobile close controls. */
export function ChatPanel({
  wideLayout,
  chatCollapsed,
  onToggleCollapsed,
  onCloseChat,
  visibleChatLog,
  chatLogRef,
  canChat,
  onEmote,
  chatText,
  onChatTextChange,
  onChatSubmit,
}: {
  wideLayout: boolean;
  chatCollapsed: boolean;
  onToggleCollapsed: () => void;
  onCloseChat: () => void;
  visibleChatLog: ChatLine[];
  chatLogRef: Ref<HTMLDivElement>;
  canChat: boolean;
  onEmote: (emote: string) => void;
  chatText: string;
  onChatTextChange: (value: string) => void;
  onChatSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <section aria-label="Chat" className="hm-card hm-note pointer-events-auto flex min-h-0 flex-col p-3" data-testid="world-lab-chat">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-2xs font-semibold tracking-wide text-muted uppercase">Chat</h2>
        {wideLayout ? (
          <button
            aria-expanded={!chatCollapsed}
            aria-label={chatCollapsed ? "Expand chat" : "Minimise chat"}
            className="inline-flex size-7 items-center justify-center rounded-full text-muted transition hover:bg-white/10 hover:text-ink"
            data-testid="world-lab-chat-collapse"
            onClick={onToggleCollapsed}
            type="button"
          >
            {chatCollapsed ? <ChevronUp aria-hidden="true" size={15} /> : <ChevronDown aria-hidden="true" size={15} />}
          </button>
        ) : (
          <button
            aria-label="Close chat"
            className="inline-flex size-7 items-center justify-center rounded-full text-muted transition hover:bg-white/10 hover:text-ink"
            data-testid="world-lab-chat-close"
            onClick={onCloseChat}
            type="button"
          >
            <X aria-hidden="true" size={15} />
          </button>
        )}
      </div>
      {chatCollapsed && wideLayout ? (
        <p className="mt-1 truncate text-2xs text-muted">
          {visibleChatLog.length > 0
            ? `${visibleChatLog[visibleChatLog.length - 1]!.who} ${visibleChatLog[visibleChatLog.length - 1]!.text}`
            : "No messages yet."}
        </p>
      ) : (
        <>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {["wave", "sparkle", "dance", "heart"].map((emote) => (
              <button
                className="rounded-full border border-white/10 bg-black/25 px-2.5 py-1 text-2xs font-semibold text-ink transition hover:bg-white/10 disabled:opacity-40"
                disabled={!canChat}
                key={emote}
                onClick={() => onEmote(emote)}
                type="button"
              >
                {emote}
              </button>
            ))}
          </div>
          <div
            className="hm-letter mt-2 max-h-40 min-h-16 flex-1 overflow-y-auto rounded-xl border border-white/10 bg-black/25 p-2 text-xs"
            data-testid="world-lab-chat-log"
            ref={chatLogRef}
          >
            {visibleChatLog.length === 0 ? <p className="text-muted">Chat and world events appear here.</p> : null}
            {visibleChatLog.map((line) => (
              <p className="py-0.5" key={line.id}>
                <span className="font-semibold text-mint-ink">{line.who}</span>{" "}
                {line.kind === "emote" ? "sent " : ""}
                {line.text}
              </p>
            ))}
          </div>
          <form className="mt-2 flex items-center gap-1.5" onSubmit={onChatSubmit}>
            <label className="sr-only" htmlFor="world-lab-chat">
              Chat message
            </label>
            <input
              className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-ink"
              data-testid="world-lab-chat-input"
              id="world-lab-chat"
              maxLength={240}
              onChange={(event) => onChatTextChange(event.target.value)}
              placeholder="Say something to the world"
              value={chatText}
            />
            <button
              aria-label="Send chat"
              className="btn btn-secondary btn-sm h-10 px-3"
              data-testid="world-lab-chat-send"
              disabled={!canChat || !chatText.trim()}
              type="submit"
            >
              <Send aria-hidden="true" size={14} />
              <span className="hidden sm:inline">Send</span>
            </button>
          </form>
        </>
      )}
    </section>
  );
}

/** Mobile bottom sheet that hosts the chat card while the chat toggle is open. */
export function MobileChatSheet({ touchControls, children }: { touchControls: boolean; children: ReactNode }) {
  return (
    <div
      className={`fixed inset-x-3 z-40 ${touchControls ? "bottom-44" : "bottom-3"}`}
      data-testid="world-lab-chat-sheet"
    >
      {children}
    </div>
  );
}
