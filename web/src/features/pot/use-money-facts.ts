/**
 * The server's records of the listed projects' pots, for the money a list shows on its rows (`lib/money-facts-view.ts`)
 * and the scoreboard's "Most backed". One bounded read through `usePotRecords` (at most `MOST_PROJECTS` projects): lists
 * given the same projects share it. Nothing is read on a build or server where a project's Money card would not be drawn
 * either (`potCardShown`), or before the server's own signing key is known.
 */

import { useMemo } from "react";

import { type Launch, launchCoordinate } from "@/features/launchpad/models";
import { serverRelaySigner } from "@/shared/lib/server-settings";

import type { PotProject } from "./lib/held-projects";
import { recordsByProject } from "./lib/money-facts-view";
import { potCardShown, potSwitches } from "./lib/pot-offered";
import { usePotRecords } from "./use-pot-records";

export function useMoneyFacts(launches: readonly Launch[]) {
  const known = serverRelaySigner();
  const on = potCardShown({
    namesPot: true,
    signerKnown: known !== null,
    ...potSwitches(),
  });
  const signer = on ? known : null;
  const projects = useMemo<PotProject[]>(
    () =>
      launches.map(({ record }) => ({
        id: record.id,
        author: record.author,
        name: record.name,
        coordinate: launchCoordinate(record.author, record.id),
        chainKey: record.chainKey,
      })),
    [launches],
  );
  const records = usePotRecords(projects, signer);
  const read = records.read;
  const byProject = useMemo(
    () =>
      read && signer ? recordsByProject(records.projects, read, signer) : null,
    [read, signer, records.projects],
  );
  return {
    /** Money is shown on this build and server, and some listed project names a pot. */
    shown: signer !== null && records.projects.length > 0,
    /** The projects asked about (at most `MOST_PROJECTS`). */
    projects: records.projects,
    /** Each project's record, by coordinate; null until the first read is back. */
    records: byProject,
    /** What was read, with the requests that failed or came back full. */
    read,
    /** Projects that name a pot were left out by the bound. */
    cut: records.cut,
    reading: records.reading,
    retry: records.retry,
  };
}
