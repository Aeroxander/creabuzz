import {
  Copy,
  Ellipsis,
  Flag,
  Link2,
  Pencil,
  Reply,
  Smile,
  Trash2,
  Ban,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";

import type { NostrEvent } from "@/shared/lib/nostr-client";
import { failureWords } from "@/shared/lib/readable-error";

const QUICK_REACTIONS = ["👍", "❤️", "😂", "🎉"];

/**
 * Permalink for a message.
 *
 * The web client addresses a thread by channel with `?channel=`; the message id
 * rides along so the target row can be scrolled to and highlighted.
 */
function messagePermalink(eventId: string, channelId?: string): string {
  const url = new URL(window.location.href);
  url.search = "";
  if (channelId) url.searchParams.set("channel", channelId);
  url.searchParams.set("message", eventId);
  return url.toString();
}

async function copyText(value: string, label: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(label);
  } catch (error) {
    toast.error("Couldn't copy", {
      description: failureWords(error).text,
    });
  }
}

/** One action in a message's action list: a text-size label with a comfortable touch target. */
const ACTION_BUTTON_BASE =
  "flex min-h-11 items-center gap-1 rounded px-2 py-1 hover:bg-black/5 [@media(hover:hover)]:min-h-7 [@media(hover:hover)]:px-1.5 dark:hover:bg-white/10";
const actionButton = `${ACTION_BUTTON_BASE} hover:text-black/70 dark:hover:text-white/70`;
/** An action that removes something: its hover colour is red. */
const actionButtonDanger = `${ACTION_BUTTON_BASE} hover:text-red-500`;

/**
 * The actions on one chat message: Copy, Link, Reply, Edit, Report, Ban, Remove, Delete, and quick reactions.
 *
 * They take no room in the message. A pointer shows them on hover (and on keyboard focus) as a card over the message's
 * top corner. A touch screen has no hover, so there a "More message actions" button opens the card instead, and it
 * closes again on a tap anywhere else, on Escape, or once one of its actions is picked.
 */
export function MessageActions({
  ban,
  channelId,
  event,
  isOwn,
  onDelete,
  onEdit,
  onReact,
  onRemove,
  onReply,
  onReport,
}: {
  ban: { allowed: boolean; start: () => void };
  channelId: string;
  event: NostrEvent;
  isOwn: boolean;
  onDelete?: (eventId: string) => void;
  onEdit?: (event: NostrEvent) => void;
  onReact: (emoji: string) => void;
  /** Given only to a reader who owns or administers the room: remove someone else's message. */
  onRemove?: (eventId: string) => void;
  onReply?: (eventId: string) => void;
  onReport: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const barId = useId();
  const close = () => setOpen(false);
  useEffect(() => {
    if (!open) return;
    const onPointer = (pointer: PointerEvent) => {
      if (!wrapRef.current?.contains(pointer.target as Node)) setOpen(false);
    };
    const onKey = (key: KeyboardEvent) => {
      if (key.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    // The actions take no room in the message: they float over its top corner. A pointer shows them on hover (and
    // on keyboard focus); a touch screen gets the "More message actions" button, and they open only from it.
    // The wrapper itself never takes a tap: only the card (when open) and the "More" button do. Without this the box
    // covers the top of the message body and a tap on that text lands on the wrapper, not the text.
    <div
      className="pointer-events-none absolute right-1 top-1 z-10 flex items-start gap-1"
      ref={wrapRef}
    >
      <div
        className={`flex max-w-[18rem] flex-col gap-1 rounded-md border border-black/10 bg-background p-1 text-xs text-black/60 shadow-md transition-opacity dark:border-white/10 dark:text-muted-foreground ${
          open
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0 [@media(hover:none)]:invisible [@media(hover:hover)]:group-hover:pointer-events-auto [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:focus-within:pointer-events-auto [@media(hover:hover)]:focus-within:opacity-100"
        }`}
        data-testid="message-actions"
        id={barId}
      >
        <div className="flex flex-wrap items-center gap-x-1">
          <button
            type="button"
            onClick={() => {
              close();
              void copyText(event.content, "Message copied");
            }}
            className={actionButton}
            aria-label="Copy message text"
            data-testid="copy-message"
          >
            <Copy className="h-3 w-3" /> Copy
          </button>
          <button
            type="button"
            onClick={() => {
              close();
              void copyText(
                messagePermalink(event.id, channelId),
                "Link copied",
              );
            }}
            className={actionButton}
            aria-label="Copy link to message"
            data-testid="copy-message-link"
          >
            <Link2 className="h-3 w-3" /> Link
          </button>
          {onReply ? (
            <button
              type="button"
              onClick={() => {
                close();
                onReply(event.id);
              }}
              className={actionButton}
              aria-label="Reply"
              data-testid="reply-button"
            >
              <Reply className="h-3 w-3" /> Reply
            </button>
          ) : null}
          {isOwn && onEdit ? (
            <button
              type="button"
              onClick={() => {
                close();
                onEdit(event);
              }}
              className={actionButton}
              aria-label="Edit message"
              data-testid="edit-button"
            >
              <Pencil className="h-3 w-3" /> Edit
            </button>
          ) : null}
          {!isOwn ? (
            <button
              type="button"
              onClick={() => {
                close();
                onReport();
              }}
              className={actionButtonDanger}
              aria-label="Report message"
              data-testid="report-button"
            >
              <Flag className="h-3 w-3" /> Report
            </button>
          ) : null}
          {!isOwn && ban.allowed ? (
            <button
              type="button"
              onClick={() => {
                close();
                ban.start();
              }}
              className={actionButtonDanger}
              aria-label="Ban the person who wrote this"
              data-testid="ban-author-button"
            >
              <Ban className="h-3 w-3" /> Ban
            </button>
          ) : null}
          {!isOwn && onRemove ? (
            <button
              type="button"
              onClick={() => {
                close();
                onRemove(event.id);
              }}
              className={actionButtonDanger}
              aria-label="Remove message"
              data-testid="remove-button"
            >
              <Trash2 className="h-3 w-3" /> Remove
            </button>
          ) : null}
          {isOwn && onDelete ? (
            <button
              type="button"
              onClick={() => {
                close();
                onDelete(event.id);
              }}
              className={actionButtonDanger}
              aria-label="Delete message"
              data-testid="delete-button"
            >
              <Trash2 className="h-3 w-3" /> Delete
            </button>
          ) : null}
        </div>
        <div className="flex items-center gap-1 border-t border-black/10 pt-1 dark:border-white/10">
          <Smile aria-hidden="true" className="ml-1 h-3.5 w-3.5" />
          {QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => {
                close();
                onReact(emoji);
              }}
              className="flex h-11 w-11 items-center justify-center rounded text-base hover:bg-black/5 [@media(hover:hover)]:h-8 [@media(hover:hover)]:w-8 dark:hover:bg-white/10"
              aria-label={`React with ${emoji}`}
              data-testid={`quick-react-${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        aria-label="More message actions"
        aria-controls={barId}
        aria-expanded={open}
        className="pointer-events-auto hidden h-11 w-11 items-center justify-center rounded-full text-black/60 hover:bg-black/5 [@media(hover:none)]:flex dark:text-muted-foreground dark:hover:bg-white/10"
        data-testid="message-actions-toggle"
        onClick={() => setOpen((value) => !value)}
      >
        <Ellipsis aria-hidden="true" className="h-4 w-4" />
      </button>
    </div>
  );
}
