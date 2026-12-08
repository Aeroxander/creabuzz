/**
 * Reading the Projects scoreboard (`lib/leaderboard.ts`): one bounded read of what the listed projects' own people
 * signed about them, and one of how many people follow each. Only the teams' accounts are asked for, so nobody
 * else's records can fill the read. When the read was full, or there are more projects or accounts than it names,
 * `cut` says so and the page says the scores are from the newest records only.
 *
 * The numbers behind "Growing" come from a read of their own (`lib/board-numbers.ts`), so the other records in the
 * main read cannot push an earlier number out of it and change a rate.
 */

import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";

import { isGoalRecordTags } from "@/features/launchpad/lib/goals";
import {
  isHelpSignalTags,
  parseHelpSignal,
  teamOf,
} from "@/features/launchpad/lib/help-request";
import { isTaskRecordTags } from "@/features/launchpad/lib/tasks";
import { isTeamAnswerTags } from "@/features/launchpad/lib/team";
import {
  type Launch,
  launchCoordinate,
  parseLaunchUpdate,
} from "@/features/launchpad/models";
import { oneLineOf } from "@/features/launchpad/lib/weekly-update";
import { useSupporters } from "@/features/launchpad/use-supporters";
import { KIND_LAUNCH_UPDATE } from "@/shared/constants/kinds";
import { queryEvents } from "@/shared/lib/nostr-client";
import { relayWsUrl } from "@/shared/lib/relay-url";

import { readBoardNumbers } from "./lib/board-numbers";
import {
  type BoardProject,
  type BoardUpdate,
  type ProjectScore,
  projectScore,
} from "./lib/leaderboard";

/** How many projects, team accounts and records one scoreboard read covers. */
const BOARD_PROJECTS = 60;
const BOARD_AUTHORS = 200;
const BOARD_READ = 500;

export function useLeaderboard(launches: readonly Launch[]) {
  const relay = relayWsUrl();
  const projects = useMemo(
    () =>
      launches.slice(0, BOARD_PROJECTS).map(
        (launch): BoardProject => ({
          coordinate: launchCoordinate(launch.record.author, launch.record.id),
          founder: launch.record.author,
          team: teamOf(launch.record),
          startedAt: launch.record.startedAt,
          live: launch.record.phase === "live",
        }),
      ),
    [launches],
  );
  const coordinates = useMemo(
    () => projects.map((p) => p.coordinate).sort(),
    [projects],
  );
  const everyone = useMemo(
    () => [...new Set(projects.flatMap((p) => [...p.team]))].sort(),
    [projects],
  );
  const read = useQuery({
    queryKey: ["launchpad", "help", "board", relay, coordinates, everyone],
    enabled: coordinates.length > 0,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const authors = everyone.slice(0, BOARD_AUTHORS);
      const events = await queryEvents(relay, {
        kinds: [KIND_LAUNCH_UPDATE],
        authors,
        "#a": coordinates,
        limit: BOARD_READ,
      });
      return {
        // Checked again: only what one of those accounts signed.
        events: events.filter((event) => authors.includes(event.pubkey)),
        cut: events.length >= BOARD_READ,
      };
    },
  });
  const live = useMemo(() => projects.filter((p) => p.live), [projects]);
  const liveCoordinates = useMemo(
    () => live.map((p) => p.coordinate).sort(),
    [live],
  );
  const liveTeams = useMemo(
    () => [...new Set(live.flatMap((p) => [...p.team]))].sort(),
    [live],
  );
  const numbersRead = useQuery({
    queryKey: [
      "launchpad",
      "help",
      "board-numbers",
      relay,
      liveCoordinates,
      liveTeams,
    ],
    enabled: liveCoordinates.length > 0,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    queryFn: () =>
      readBoardNumbers((filter) => queryEvents(relay, filter), {
        kind: KIND_LAUNCH_UPDATE,
        authors: liveTeams.slice(0, BOARD_AUTHORS),
        coordinates: liveCoordinates,
        now: Math.floor(Date.now() / 1000),
      }),
  });
  const followers = useSupporters(coordinates);
  const numbers = useMemo(() => {
    const byProject = new Map<string, BoardUpdate[]>();
    const known = new Set(liveCoordinates);
    for (const event of numbersRead.data?.events ?? []) {
      const coordinate = event.tags.find(
        (tag) => tag[0] === "a" && known.has(tag[1]),
      )?.[1];
      const update = coordinate ? parseLaunchUpdate(event) : null;
      if (!coordinate || !update?.growth) continue;
      const list = byProject.get(coordinate) ?? [];
      list.push({
        id: update.id,
        author: update.author,
        createdAt: update.createdAt,
        promises: update.promises,
        marks: update.marks,
        growth: update.growth,
      });
      byProject.set(coordinate, list);
    }
    return byProject;
  }, [numbersRead.data, liveCoordinates]);
  // No rate until the numbers' own read is in, and none when it could not hold everything.
  const numbersWhole =
    Boolean(numbersRead.data?.whole) && liveTeams.length <= BOARD_AUTHORS;
  const scores = useMemo(() => {
    if (!read.data) return null;
    const now = Math.floor(Date.now() / 1000);
    const updates = new Map<string, BoardUpdate[]>();
    const found = new Set<string>();
    const teams = new Map(projects.map((p) => [p.coordinate, p.team]));
    for (const event of read.data.events) {
      const coordinate = event.tags.find(
        (tag) => tag[0] === "a" && teams.has(tag[1]),
      )?.[1];
      if (!coordinate) continue;
      if (isHelpSignalTags(event.tags)) {
        const signal = parseHelpSignal(event);
        // "Help found" counts from the project's own team.
        if (
          signal?.kind === "found" &&
          teams.get(coordinate)?.has(event.pubkey)
        )
          found.add(signal.target);
        continue;
      }
      if (
        isGoalRecordTags(event.tags) ||
        isTaskRecordTags(event.tags) ||
        isTeamAnswerTags(event.tags)
      )
        continue;
      const update = parseLaunchUpdate(event);
      if (!update || update.claim || update.checkNote) continue;
      const list = updates.get(coordinate) ?? [];
      list.push({
        id: update.id,
        author: update.author,
        createdAt: update.createdAt,
        weekly: update.weekly,
        promises: update.promises,
        marks: update.marks,
        asks: Boolean(update.help),
        // The stored line, never one made up here; only a weekly update has one to show.
        line: update.weekly
          ? oneLineOf({ parts: update.parts ?? null, body: update.body })
          : "",
      });
      updates.set(coordinate, list);
    }
    return projects.map((project) =>
      projectScore(project, updates.get(project.coordinate) ?? [], found, now, {
        updates: numbers.get(project.coordinate) ?? [],
        whole: numbersWhole,
      }),
    );
  }, [read.data, projects, numbers, numbersWhole]);
  const byCoordinate = useMemo(
    () => new Map((scores ?? []).map((s) => [s.coordinate, s])),
    [scores],
  );
  const scoreOf = useCallback(
    (launch: Launch): ProjectScore | undefined =>
      byCoordinate.get(
        launchCoordinate(launch.record.author, launch.record.id),
      ),
    [byCoordinate],
  );
  return {
    /** The projects the scores cover, each with its team. */
    projects,
    scores,
    /** One project's score, for a card, or undefined while the read is out or when the project was not read. */
    scoreOf,
    followers: followers.data ?? null,
    /**
     * The numbers behind "Growing": "reading" while their read is out, "partial" when it failed or could not hold
     * everything (numbers may be missing and no rate is given), "whole" otherwise.
     */
    numbers: (liveCoordinates.length === 0 || numbersWhole
      ? "whole"
      : numbersRead.isPending
        ? "reading"
        : "partial") as "whole" | "reading" | "partial",
    failed: read.isError && !read.data,
    retry: () => void read.refetch(),
    /** The scores rest on the newest records only: an older week or promise may be missing from them. */
    cut:
      Boolean(read.data?.cut) ||
      launches.length > BOARD_PROJECTS ||
      everyone.length > BOARD_AUTHORS,
  };
}
