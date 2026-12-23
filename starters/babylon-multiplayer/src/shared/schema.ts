import { schema, t, type SchemaType } from "@colyseus/schema";

/** One player's authoritative avatar. */
export const OrbPlayer = schema(
  {
    name: t.string().default("Player"),
    x: t.float32().default(0),
    z: t.float32().default(0),
    score: t.uint16().default(0),
    color: t.uint8().default(0),
  },
  "OrbPlayer",
);
export type OrbPlayer = SchemaType<typeof OrbPlayer>;

/** A glowing pickup. The id only gives it a stable client-side mesh identity while it lives. */
export const Orb = schema(
  {
    id: t.string().default(""),
    x: t.float32().default(0),
    z: t.float32().default(0),
    hue: t.uint8().default(0),
  },
  "Orb",
);
export type Orb = SchemaType<typeof Orb>;

export const OrbState = schema(
  {
    players: t.map(OrbPlayer),
    orbs: t.array(Orb),
  },
  "OrbState",
);
export type OrbState = SchemaType<typeof OrbState>;
