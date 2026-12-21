/**
 * The games layer's reads and writes. A game is a project whose record carries a `game` block; plays and hearts are
 * small Nostr events that name that project's `a` coordinate (so they survive the founder editing the record).
 */
import {
  KIND_GAME_PLAY,
  KIND_LAUNCH_RECORD,
  KIND_REACTION,
  KIND_TEXT_NOTE,
} from "@creaton/core/kinds.ts";
import {
  gameHeartTemplate,
  gameHearts,
  gamePlayStats,
  type GameHeart,
  type GamePlayStats,
} from "@creaton/core/project/game.ts";
import { inAnyRoom, parseNote } from "@creaton/core/social/feed/feed-events.ts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { useAccount } from "../../lib/account";
import { type NostrEvent, publishAsUser, read } from "../../lib/relay";
import { latestProjects, type Project } from "../project/project-record";

/** How many project records Play reads. A bounded first screen; paging comes when there are more games than this. */
const GAME_LIST_READ = 200;
/** One read for plays across the games on screen (the relay's largest page). The count is a display count. */
const GAME_STAT_READ = 1_000;

/** Every listed project that is playable, newest record first. Unlisted projects stay out, as everywhere. */
export function useGameList() {
  return useQuery({
    queryKey: ["games", "list"],
    staleTime: 30_000,
    queryFn: async () => {
      const events = await read({
        kinds: [KIND_LAUNCH_RECORD],
        limit: GAME_LIST_READ,
      });
      return latestProjects(events).filter(
        (project) => project.game !== null && !project.unlisted,
      );
    },
  });
}

/**
 * Plays and people playing now for the given project coordinates, from the play records. One read for every game
 * on screen; a record past the page has no count beyond the newest thousand.
 */
export function useGameStats(coordinates: readonly string[]) {
  const sorted = useMemo(() => [...new Set(coordinates)].sort(), [coordinates]);
  return useQuery({
    queryKey: ["games", "plays", sorted.join("|")],
    enabled: sorted.length > 0,
    staleTime: 20_000,
    refetchInterval: 30_000,
    queryFn: async (): Promise<Map<string, GamePlayStats>> => {
      const events = await read({
        kinds: [KIND_GAME_PLAY],
        "#a": sorted,
        limit: GAME_STAT_READ,
      });
      return gamePlayStats(events, Math.floor(Date.now() / 1000));
    },
  });
}

/** Hearts for the given coordinates, each person's newest vote on the project's address. */
export function useGameHearts(coordinates: readonly string[]) {
  const { pubkey } = useAccount();
  const sorted = useMemo(() => [...new Set(coordinates)].sort(), [coordinates]);
  return useQuery({
    queryKey: ["games", "hearts", pubkey, sorted.join("|")],
    enabled: sorted.length > 0,
    staleTime: 30_000,
    queryFn: async (): Promise<Map<string, GameHeart>> => {
      const events = await read({
        kinds: [KIND_REACTION],
        "#a": sorted,
        limit: GAME_STAT_READ,
      });
      return gameHearts(events, pubkey);
    },
  });
}

/** The list and both counts, for a screen that shows more than one game (Play, and More to play). */
export function useGameBoard() {
  const list = useGameList();
  const coordinates = useMemo(
    () => (list.data ?? []).map((project) => project.coordinate),
    [list.data],
  );
  const stats = useGameStats(coordinates);
  const hearts = useGameHearts(coordinates);
  return { list, stats, hearts, coordinates };
}

/** Heart a game once. The heart is a `+` reaction on the project's address and the current record's id. */
export function useHeartGame() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (project: Project) =>
      publishAsUser(
        gameHeartTemplate({
          coordinate: project.coordinate,
          founder: project.author,
          recordId: project.event.id,
        }),
        "Your heart was not sent. Try again.",
      ),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["games", "hearts"] }),
  });
}

/**
 * The posts about a game (the same kind 1 notes the project's page collects), newest first. Replies and holder-room
 * posts are not here: this is the game's Talk list, not a thread.
 */
export function useGameTalk(coordinate: string) {
  return useQuery({
    // Under "posts", so the existing composer's invalidation of that key refreshes Talk.
    queryKey: ["posts", "game-talk", coordinate],
    staleTime: 15_000,
    queryFn: async (): Promise<NostrEvent[]> => {
      const events = await read({
        kinds: [KIND_TEXT_NOTE],
        "#a": [coordinate],
        limit: 50,
      });
      return events
        .filter(
          (event) =>
            event.tags.every((tag) => tag[0] !== "e") &&
            parseNote(event)?.rootId === null &&
            !inAnyRoom(event),
        )
        .sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? 1 : -1));
    },
  });
}
