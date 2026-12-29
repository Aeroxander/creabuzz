/**
 * Story and journal content for the Larkspur Hollow world lab.
 *
 * Everything here is original prose written for this project. The module is pure
 * (no React, no host mutations): the Journal derives every goal, villager and
 * companion status from live `world:interest` state passed in by the container,
 * and the unit tests in `tests/world-journal.one.test.ts` hold those derivations
 * to the data the host actually sends.
 *
 * The village name, chapter, letter and character biographies are presentation
 * only. They add no host mechanics or festival state. Friendship hearts are
 * optional and come from the host's `self.friendship` rows; the Journal only
 * renders them.
 */

import type {
  CalendarView,
  CropInfo,
  FriendshipView,
  NpcView,
  QuestView,
  ShipmentView,
  WorldInfo,
} from "./types";

/** The valley the demo worlds belong to. World names (Plaza, Garden) stay host-owned. */
export const VILLAGE_NAME = "Larkspur Hollow";

export interface StoryVillager {
  /** Stable key and Journal test-id suffix. */
  key: string;
  /** Host NPC ids this villager can be reported under. */
  npcIds: readonly string[];
  name: string;
  role: string;
  bio: string;
}

/** The five demo villagers, in Journal card order. `npcIds` never invents a host NPC. */
export const VILLAGERS: readonly StoryVillager[] = [
  {
    key: "wren",
    npcIds: ["guide"],
    name: "Wren",
    role: "Lane guide",
    bio: "Keeper of the lantern rounds and the valley's warmest hello.",
  },
  {
    key: "pip",
    npcIds: ["pip"],
    name: "Pip",
    role: "Seed merchant",
    bio: "Runs the stall by the plaza well and swears every packet is honest — mostly.",
  },
  {
    key: "bram",
    npcIds: ["bram"],
    name: "Bram",
    role: "Village elder",
    bio: "Keeps the welcome table and what's left of the lantern festival's flame.",
  },
  {
    key: "tilly",
    npcIds: ["tilly"],
    name: "Tilly",
    role: "Gardener",
    bio: "Tends the beds and the people around them with the same patient hand.",
  },
  {
    key: "moss",
    npcIds: ["moss"],
    name: "Moss",
    role: "Farmer",
    bio: "Works the beds by the well at his own pace; strong opinions about carrots.",
  },
];

/**
 * The demo's companion, kept separate from the villager cards so the Journal can
 * label him honestly and never imply he has a trade, quest or request. His heart
 * row, like the villagers', is shown only when the host sends one.
 */
export const COMPANIONS: readonly StoryVillager[] = [
  {
    key: "biscuit",
    npcIds: ["biscuit"],
    name: "Biscuit",
    role: "Farm dog",
    bio: "Farm dog and self-appointed welcome committee; believes every pocket might hold a biscuit.",
  },
];

/** "Today in the valley" almanac data derived from the host calendar. */
export interface TodayInValley {
  /** True when the host sent no shared calendar, so the Journal shows a timeless line. */
  fallback: boolean;
  /** e.g. "Spring · Day 3 of 7". */
  dateLine: string;
  weekday: string | null;
  weather: string | null;
  rainy: boolean;
  year: number | null;
}

/** Format the shared calendar for the Journal almanac without inventing a date. */
export function todayInValley(calendar: CalendarView | null | undefined): TodayInValley {
  if (!calendar) {
    return {
      fallback: true,
      dateLine: "The valley keeps its own time.",
      weekday: null,
      weather: null,
      rainy: false,
      year: null,
    };
  }
  const weather = calendar.weather.name || null;
  return {
    fallback: false,
    dateLine: `${calendar.season.name} · Day ${calendar.day} of ${calendar.daysInSeason}`,
    weekday: calendar.weekday.name || null,
    weather,
    rainy: calendar.weather.id === "rain" || /rain|storm|drizzle|shower/i.test(weather ?? ""),
    year: calendar.year,
  };
}

/** Opening letter found inside the Journal (not an auto-opening modal). */
export const BRAM_LETTER = {
  title: "A letter from Bram",
  greeting: "To the new keeper of the old farm,",
  paragraphs: [
    "Welcome to Larkspur Hollow. The lane lanterns have been dim since your aunt set down her hoe, and the festival that once lit them has gone quiet.",
    "I've kept the welcome table set with a bowl for you, and a small errand in mind for when your first turnip comes up. The valley asks little of a newcomer: a seed in the ground, a hand lent to a neighbour, a little produce for the morning cart.",
    "Do that, and the lanterns will do the rest.",
  ],
  signoff: "Bram",
  signoffRole: "Village elder, Larkspur Hollow",
  seal: "B",
} as const;

/** Chapter 1 card. `heading` includes the chapter number exactly as shown. */
export const CHAPTER_ONE = {
  number: 1,
  kicker: "Chapter 1",
  title: "The Lanterns of Larkspur Hollow",
  heading: "Chapter 1 — The Lanterns of Larkspur Hollow",
  paragraphs: [
    "Your aunt's farm sat empty for two winters. Now the key hangs in your pocket, the lane to the Garden is yours to walk, and the soil is waiting to see what you're made of.",
    "Larkspur Hollow once ended every season with lanterns strung from the well to the orchard. Each one was carried up the lane by a neighbour. The festival faded long before the last flame did.",
    "The way back isn't a grand gesture. It's a seed in the ground, a first harvest, a turnip on Bram's welcome table — small kindnesses, gathered one basket at a time.",
  ],
} as const;

/**
 * Later chapters are narrative teasers, not playable or tracked content. They
 * carry no goals and no host mechanics; the Journal only marks which one shares
 * the current host season (or the later almanac year) so the story feels tied
 * to the shared calendar without claiming anything has been unlocked.
 */
export interface LaterChapter {
  number: number;
  /** Season id the teaser belongs to, or null for the year-two entry. */
  seasonId: "summer" | "autumn" | "winter" | null;
  /** Short label shown above the teaser, e.g. "Summer" or "Year Two". */
  seasonLabel: string;
  title: string;
  teaser: string;
}

export const LATER_CHAPTERS: readonly LaterChapter[] = [
  {
    number: 2,
    seasonId: "summer",
    seasonLabel: "Summer",
    title: "The Long Summer Row",
    teaser: "Long days, tall corn, and a stall that could use a second pair of hands.",
  },
  {
    number: 3,
    seasonId: "autumn",
    seasonLabel: "Autumn",
    title: "Harvest at the Welcome Table",
    teaser: "When the orchard comes in, the whole lane brings a dish and pulls up a bench.",
  },
  {
    number: 4,
    seasonId: "winter",
    seasonLabel: "Winter",
    title: "Lanterns for the Long Night",
    teaser: "The festival's oldest night — and the first one in years that might be lit again.",
  },
  {
    number: 5,
    seasonId: null,
    seasonLabel: "Year Two",
    title: "A New Year on the Old Farm",
    teaser: "The almanac turns over, and Larkspur Hollow finds out what you've been growing.",
  },
];

/** Whether a later chapter shares the host calendar's current season or later year. */
export function laterChapterStatus(
  chapter: LaterChapter,
  calendar: CalendarView | null | undefined,
): "in-season" | "ahead" {
  if (!calendar) return "ahead";
  if (chapter.seasonId === null) return calendar.year > 1 ? "in-season" : "ahead";
  return calendar.season.id === chapter.seasonId ? "in-season" : "ahead";
}

/** Small calendar line for the Chapter 1 card; "The first page" when no shared calendar exists. */
export function chapterSeasonLabel(calendar: CalendarView | null | undefined): string {
  if (!calendar) return "The first page";
  return `${calendar.season.name} · Year ${calendar.year}`;
}

export type JournalGoalId = "seeds" | "harvest" | "bram" | "shipping";

/** Goal progress: open (not started), in-hand (accepted but not yet delivered) or done. */
export type JournalGoalState = "open" | "in-hand" | "done";

/** One Chapter 1 goal, truthfully derived from live state. */
export interface JournalGoal {
  id: JournalGoalId;
  title: string;
  detail: string;
  state: JournalGoalState;
  /** True only when the goal is fully done; an accepted errand is "in-hand", not done. */
  done: boolean;
}

/** Live state the Journal reads. All fields are the host's own interest payload. */
export interface JournalState {
  world: WorldInfo | null | undefined;
  inventory: Record<string, number>;
  quests: QuestView[];
  shipment?: ShipmentView | null;
}

function titleCase(id: string): string {
  return id
    .replace(/[-_]+/g, " ")
    .trim()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

/**
 * Display label for an inventory/quest item id, resolved from the world's crop table when possible.
 * Mirrors the naming the Pocket/Cookbook use so the Journal never shows a different item name.
 */
export function storyItemLabel(world: WorldInfo | null | undefined, item: string): string {
  const crops: CropInfo[] = Object.values(world?.cropTable ?? {});
  for (const crop of crops) {
    if (crop.harvestItem === item || crop.id === item) return crop.name || titleCase(crop.id);
  }
  for (const crop of crops) {
    if (crop.seedItem === item) return `${crop.name || titleCase(crop.id)} seeds`;
  }
  if (/[-_]seeds?$/i.test(item)) return `${titleCase(item.replace(/[-_]seeds?$/i, ""))} seeds`;
  return titleCase(item);
}

function seedItemIds(world: WorldInfo | null | undefined, inventory: Record<string, number>): string[] {
  const ids = new Set<string>();
  for (const crop of Object.values(world?.cropTable ?? {})) {
    if (crop.seedItem) ids.add(crop.seedItem);
  }
  // Older/legacy gardens have no crop table; any `*-seed` stack still counts as a seed in the pocket.
  for (const item of Object.keys(inventory)) {
    if (/[-_]seeds?$/i.test(item)) ids.add(item);
  }
  return [...ids];
}

/** Legacy Garden harvest ids used when the world carries no calendar crop table. */
const LEGACY_HARVEST_ITEMS = ["turnip", "carrot", "tomato"] as const;

function harvestItemIds(world: WorldInfo | null | undefined): string[] {
  const ids = new Set<string>();
  for (const crop of Object.values(world?.cropTable ?? {})) {
    if (crop.harvestItem) ids.add(crop.harvestItem);
  }
  if (ids.size === 0) {
    for (const item of LEGACY_HARVEST_ITEMS) ids.add(item);
  }
  return [...ids];
}

function ownedSummary(
  world: WorldInfo | null | undefined,
  inventory: Record<string, number>,
  ids: string[],
): { total: number; text: string } {
  const owned = ids
    .map((id) => ({ id, count: inventory[id] ?? 0 }))
    .filter((entry) => entry.count > 0);
  return {
    total: owned.reduce((sum, entry) => sum + entry.count, 0),
    text: owned.map((entry) => `${storyItemLabel(world, entry.id)} ×${entry.count}`).join(", "),
  };
}

function questRequirementsMet(quest: QuestView): boolean {
  if (quest.items && quest.items.length > 0) {
    return quest.items.every((entry) => entry.have >= entry.count);
  }
  return (quest.have ?? 0) >= (quest.count ?? 0);
}

/**
 * Derive the four Chapter 1 goals from live state. Every `done` flag is a direct
 * reading of inventory, the completed/active quest list or the pending shipping
 * bin; no goal is marked done from "time spent" or a local-only flag.
 */
export function journalGoals({ world, inventory, quests, shipment }: JournalState): JournalGoal[] {
  const seeds = ownedSummary(world, inventory, seedItemIds(world, inventory));
  const harvest = ownedSummary(world, inventory, harvestItemIds(world));

  const bramQuests = quests.filter((quest) => quest.npcId === "bram");
  const bramActive = bramQuests.find((quest) => quest.status === "active") ?? null;
  const bramDone = bramQuests.find((quest) => quest.status === "done") ?? null;
  let bramDetail: string;
  let bramState: JournalGoalState = "open";
  if (bramActive) {
    bramState = "in-hand";
    bramDetail = questRequirementsMet(bramActive)
      ? `You have what Bram asked for. Bring it to him for the welcome table.`
      : `In your keeping: ${bramActive.title}.`;
  } else if (bramDone) {
    bramState = "done";
    bramDetail = "Bram's errand is done, and he is much obliged.";
  } else {
    bramDetail = "Bram has a small errand in mind. Look for him in the plaza or the garden.";
  }

  const shippingConfigured = world?.shipping !== undefined;
  const pendingItems =
    shipment && shipment.items
      ? Object.values(shipment.items).reduce((sum, count) => sum + (Number.isFinite(count) ? count : 0), 0)
      : 0;
  const pendingValue = shipment && Number.isFinite(shipment.value) ? shipment.value : 0;
  const shippingDone = shippingConfigured && (pendingItems > 0 || pendingValue > 0);
  let shippingDetail: string;
  if (!shippingConfigured) {
    shippingDetail =
      world?.kind === "garden"
        ? "This garden has no shipping bin."
        : "The shipping bin lives in the Garden, just past the plaza gate.";
  } else if (shippingDone) {
    shippingDetail =
      pendingValue > 0
        ? `Your bin is waiting for the morning cart — ${pendingValue} coins to come.`
        : "Something is waiting in the bin for the morning cart.";
  } else {
    shippingDetail = "Tuck a harvest into the shipping bin in the Garden before the cart comes.";
  }

  return [
    {
      id: "seeds",
      title: "Seeds in your pocket",
      detail: seeds.total > 0 ? `Ready to sow: ${seeds.text}.` : "Pip's stall by the plaza well sells a packet for every season.",
      state: seeds.total > 0 ? "done" : "open",
      done: seeds.total > 0,
    },
    {
      id: "harvest",
      title: "Your first harvest",
      detail: harvest.total > 0 ? `First basket in: ${harvest.text}.` : "Water your rows and bring in your first crop from the Garden.",
      state: harvest.total > 0 ? "done" : "open",
      done: harvest.total > 0,
    },
    {
      id: "bram",
      title: "Lend Bram a hand",
      detail: bramDetail,
      state: bramState,
      done: bramState === "done",
    },
    {
      id: "shipping",
      title: "Something for the morning cart",
      detail: shippingDetail,
      state: shippingDone ? "done" : "open",
      done: shippingDone,
    },
  ];
}

/** Spoken-present activity phrase for a host NPC activity id; null when the host reports none. */
export function activityPhrase(activity: string | null | undefined): string | null {
  if (!activity) return null;
  const phrases: Record<string, string> = {
    greeting: "greeting neighbours by the plaza",
    patrolling: "walking the lantern rounds",
    tending: "tending the garden beds",
    trading: "keeping the seed stall",
    resting: "resting by the well",
    strolling: "strolling down the lane",
  };
  return phrases[activity] ?? activity.replace(/[-_]+/g, " ");
}

/** One Journal villager card, mapped to the host's live NPC and request state. */
export interface VillagerCardView {
  key: string;
  name: string;
  role: string;
  bio: string;
  /** Host-reported current activity phrase, or null when none is available. */
  activity: string | null;
  /** Raw host activity id when present (useful for tests and data attributes). */
  activityId: string | null;
  request: { status: "active" | "done"; title: string; count: number } | null;
  /** Host-reported friendship for this villager, when the world enables the feature. */
  friendship?: { points: number; hearts: number; maxHearts: number } | null;
}

/** Join the static cast to live NPC activity, open/completed requests and optional friendship hearts. */
export function villagerCards(
  npcs: NpcView[],
  quests: QuestView[],
  friendship: FriendshipView[] = [],
): VillagerCardView[] {
  return VILLAGERS.map((villager) => {
    const npc = npcs.find((candidate) => villager.npcIds.includes(candidate.id)) ?? null;
    const own = quests.filter((quest) => villager.npcIds.includes(quest.npcId));
    const active = own.filter((quest) => quest.status === "active");
    const done = own.filter((quest) => quest.status === "done");
    const request = active.length > 0
      ? { status: "active" as const, title: active[0]!.title, count: active.length }
      : done.length > 0
        ? { status: "done" as const, title: done[0]!.title, count: done.length }
        : null;
    const bond = friendship.find((row) => villager.npcIds.includes(row.npcId)) ?? null;
    return {
      key: villager.key,
      name: villager.name,
      role: villager.role,
      bio: villager.bio,
      activity: activityPhrase(npc?.activity),
      activityId: npc?.activity ?? null,
      request,
      ...(bond ? { friendship: { points: bond.points, hearts: bond.hearts, maxHearts: bond.maxHearts } } : {}),
    };
  });
}

/** One Journal companion card, mapped to the host's live NPC and optional friendship row. */
export interface CompanionCardView {
  key: string;
  name: string;
  role: string;
  bio: string;
  /** Host-reported current activity phrase, or null when the host reports none (Biscuit has no schedule). */
  activity: string | null;
  /** Raw host activity id when present. */
  activityId: string | null;
  /** Host-reported friendship for this companion, when the world enables the feature. */
  friendship?: { points: number; hearts: number; maxHearts: number } | null;
}

/**
 * Join the companion cast to live NPC activity and optional friendship hearts. Like
 * `villagerCards`, every value comes from the host: no row means no `friendship` key
 * and therefore no heart row in the Journal, never an invented zero or progress.
 */
export function companionCards(npcs: NpcView[], friendship: FriendshipView[] = []): CompanionCardView[] {
  return COMPANIONS.map((companion) => {
    const npc = npcs.find((candidate) => companion.npcIds.includes(candidate.id)) ?? null;
    const bond = friendship.find((row) => companion.npcIds.includes(row.npcId)) ?? null;
    return {
      key: companion.key,
      name: companion.name,
      role: companion.role,
      bio: companion.bio,
      activity: activityPhrase(npc?.activity),
      activityId: npc?.activity ?? null,
      ...(bond ? { friendship: { points: bond.points, hearts: bond.hearts, maxHearts: bond.maxHearts } } : {}),
    };
  });
}
