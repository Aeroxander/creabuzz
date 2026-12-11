/**
 * Every sentence of the chat beside a live, in one place: plain words, no protocol names, one product name.
 *
 * Alias-free: `live-chat-copy.test.mjs` drives it under `node --test`.
 */

import { MAX_CHAT_CHARS } from "@creaton/core/storage/live-chat.ts";

export const CHAT_COPY = {
  heading: "Chat",
  listLabel: "Chat messages",
  inputLabel: "Write a message",
  send: "Send",
  sending: "Sending.",
  empty: "No messages yet.",
  remove: "Remove",
  roomLabel: "Chat room",
  roomNone: "No chat",
  roomHint:
    "Pick a room to chat in beside the live. Only people in the room can write in it.",
  roomNoneYet:
    "There are no rooms to chat in yet. Make one in the app, then come back.",
  viewerHint:
    "Each message shows when the picture reaches the moment it was written, so chat never runs ahead of what you see.",
  creatorHint:
    "You see messages as soon as they arrive. Viewers read yours when their picture reaches this moment.",
  noPictureYet: "You can write once the picture starts.",
  noPictureYetCreator:
    "You can write once your first moments of video are ready.",
  reconnecting: "Reconnecting to the chat.",
  notInRoom:
    "You are not in this room, so you can't read or write in its chat. Its owner can add you.",
  tooFast: "Wait a moment before you send another message.",
  tooLong: `That message is too long. Keep it to ${MAX_CHAT_CHARS} characters or fewer.`,
  emptyMessage: "Write something first.",
  sendFailed:
    "The server didn't take your message. Your words are still in the box; try sending again.",
  removeFailed: "The server did not remove the message. Try again.",
} as const;

/** Why there is no box to write in yet, in the words of whoever is reading. */
export function noPictureWords(mode: "viewer" | "creator"): string {
  return mode === "creator"
    ? CHAT_COPY.noPictureYetCreator
    : CHAT_COPY.noPictureYet;
}

/** What to tell a person whose message was held back by the sender's own limits. */
export function sendLimitWords(why: "empty" | "too-long" | "too-fast"): string {
  switch (why) {
    case "empty":
      return CHAT_COPY.emptyMessage;
    case "too-long":
      return CHAT_COPY.tooLong;
    case "too-fast":
      return CHAT_COPY.tooFast;
  }
}

/** The label that tells a screen reader whose message a Remove button takes away. */
export function removeLabel(name: string): string {
  return `${CHAT_COPY.remove} the message from ${name}`;
}
