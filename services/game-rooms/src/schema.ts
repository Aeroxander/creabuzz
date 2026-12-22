import { type SchemaType, schema, t } from "@colyseus/schema";

/** One person in a room. `name` is empty until the app says what to call them. */
export const RoomPlayer = schema(
  {
    id: t.string().default(""),
    name: t.string().default(""),
  },
  "RoomPlayer",
);
export type RoomPlayer = SchemaType<typeof RoomPlayer>;

/**
 * The state of a casual Play room: who is here, who has been here longest (the host), the shared JSON document and its
 * sequence number. `doc` is a JSON string because the document's keys are chosen by the game, not by this schema.
 */
export const PlayRoomState = schema(
  {
    game: t.string().default(""),
    host: t.string().default(""),
    players: t.array(RoomPlayer),
    doc: t.string().default("{}"),
    seq: t.number().default(0),
  },
  "PlayRoomState",
);
export type PlayRoomState = SchemaType<typeof PlayRoomState>;
