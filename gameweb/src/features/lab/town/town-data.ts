/**
 * Copy and demo data for the Alderwick social-town visual foundation.
 *
 * These residents, plots and projects are illustrative. Nothing here reads a
 * host, a save or a real town. The point is to give the visual/UI direction a
 * coherent place, cast and set of social surfaces before the town/residency
 * protocol is built.
 */

export type TownRoleId = "farmer" | "architect" | "planner";

export interface TownRole {
  id: TownRoleId;
  name: string;
  kicker: string;
  description: string;
  /** A soft accent for the role's icon tile. */
  accent: string;
  accentSoft: string;
}

export const TOWN_ROLES: Readonly<Record<TownRoleId, TownRole>> = {
  farmer: {
    id: "farmer",
    name: "Farmer",
    kicker: "Keeps the pantry full",
    description:
      "Grows food, raises a few animals and cooks for the town. Farmers feed residents and our NPC neighbours, so nobody works through supper.",
    accent: "#56734e",
    accentSoft: "#dfe8d4",
  },
  architect: {
    id: "architect",
    name: "Architect",
    kicker: "Turns plans into places",
    description:
      "Designs, repairs and builds homes and shared spaces. Take a blueprint from a first sketch to a finished room the town can use.",
    accent: "#a45f41",
    accentSoft: "#f0dccf",
  },
  planner: {
    id: "planner",
    name: "Planner",
    kicker: "Shapes how the town grows",
    description:
      "Lays out plots, lanes and commons and keeps room for the next neighbour. Planners help a town grow without losing its soul.",
    accent: "#586d79",
    accentSoft: "#dbe4e5",
  },
};

export const TOWN_ROLE_ORDER: readonly TownRoleId[] = ["farmer", "architect", "planner"];

export const DEFAULT_TOWN_ROLE: TownRoleId = "farmer";

export interface TownResident {
  id: string;
  name: string;
  /** Null for residents whose place in town is not one of the three working roles. */
  roleId: TownRoleId | null;
  /** Used when there is no roleId, and to introduce a founder's role. */
  roleLabel: string;
  initial: string;
  color: string;
  online: boolean;
  isYou?: boolean;
  note: string;
}

export const TOWN_RESIDENTS: readonly TownResident[] = [
  {
    id: "rowan",
    name: "Rowan",
    roleId: "farmer",
    roleLabel: "Farmer",
    initial: "R",
    color: "#b9864f",
    online: true,
    isYou: true,
    note: "You",
  },
  {
    id: "wren",
    name: "Wren",
    roleId: "planner",
    roleLabel: "Founder & planner",
    initial: "W",
    color: "#9d773e",
    online: true,
    note: "Town steward",
  },
  {
    id: "pip",
    name: "Pip",
    roleId: "architect",
    roleLabel: "Architect",
    initial: "P",
    color: "#a65c45",
    online: true,
    note: "Drawing the east lane",
  },
  {
    id: "tilly",
    name: "Tilly",
    roleId: "farmer",
    roleLabel: "Farmer",
    initial: "T",
    color: "#6e8a5c",
    online: true,
    note: "Warming the bakehouse",
  },
  {
    id: "bram",
    name: "Bram",
    roleId: null,
    roleLabel: "Elder",
    initial: "B",
    color: "#817a6e",
    online: false,
    note: "Away in the hills",
  },
];

export interface TownProfile {
  name: string;
  tagline: string;
  founder: string;
  inviteCode: string;
  openPlots: number;
}

export const TOWN: TownProfile = {
  name: "Alderwick",
  tagline: "A resident-built town on the ridge",
  founder: "Wren",
  inviteCode: "MEADOW-7K2P",
  openPlots: 2,
};

export interface TownProject {
  id: string;
  title: string;
  text: string;
  tag: string;
  tone: "open" | "working" | "warm";
}

export const TOWN_PROJECTS: readonly TownProject[] = [
  {
    id: "east-lane",
    title: "The east lane",
    text: "Two home plots are staked out by the old oak. A planner is sketching the path between them.",
    tag: "Plots open",
    tone: "open",
  },
  {
    id: "bridge",
    title: "The footbridge",
    text: "Six of ten beams are sound. Pip has the next drawings on the notice board.",
    tag: "In progress",
    tone: "working",
  },
  {
    id: "bakehouse",
    title: "The bakehouse",
    text: "Tilly is keeping the oven warm this week. The pantry is nearly ready for its first shared supper.",
    tag: "This week",
    tone: "warm",
  },
];

/**
 * Rowan's role is the one the visitor chooses; everyone else keeps their place.
 * Keeping this pure makes the UI's local role-preview behaviour easy to test
 * without inventing a town simulation.
 */
export function townResidentsWithRole(activeRole: TownRoleId): TownResident[] {
  const role = TOWN_ROLES[activeRole];
  return TOWN_RESIDENTS.map((resident) => {
    if (!resident.isYou) return resident;
    return {
      ...resident,
      roleId: role.id,
      roleLabel: role.name,
      note: "You",
    };
  });
}

export function onlineResidents(residents: readonly TownResident[]): TownResident[] {
  return residents.filter((resident) => resident.online);
}

export function roleName(roleId: TownRoleId): string {
  return TOWN_ROLES[roleId].name;
}
