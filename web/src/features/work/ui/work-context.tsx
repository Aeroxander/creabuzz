/**
 * What the board's cards need from the page around them, so it is not passed down through the board, its lanes and
 * its tabs: who is looking, the clock, how a person is named, where a card's project record is, and how a card tells the
 * page what the person just did.
 */

import { createContext, useContext } from "react";

import type { LaunchRecord } from "@/features/launchpad/models";

import type { Scope } from "../lib/work-board";

export interface WorkContextValue {
  me: string | null;
  /** Now, in seconds. */
  now: number;
  scope: Scope;
  nameOf: (pubkey: string) => string;
  recordOf: (project: { id: string; author: string }) => LaunchRecord | null;
  /** Said to a screen reader once, for what the person just did: "Offer sent". */
  announce: (text: string) => void;
  /** A task was just said yes to: the page follows its card to the lane it moves to. */
  accepted: (taskId: string) => void;
  /** A filter is on, and the way back. */
  filtersOn: boolean;
  clearFilters: () => void;
}

const WorkContext = createContext<WorkContextValue | null>(null);

export const WorkProvider = WorkContext.Provider;

export function useWork(): WorkContextValue {
  const value = useContext(WorkContext);
  if (!value) throw new Error("useWork needs the Work page around it");
  return value;
}
