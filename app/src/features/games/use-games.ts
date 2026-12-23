/**
 * The games layer's reads and writes. A game is a project whose record carries a `game` block; plays and hearts are
 * small Nostr events that name that project's `a` coordinate (so they survive the founder editing the record).
 */
import {
  KIND_GAME_CLIP,
  KIND_GAME_PLAY,
  KIND_LAUNCH_RECORD,
  KIND_REACTION,
  KIND_TEXT_NOTE,
} from "@creaton/core/kinds.ts";
import {
  gameHeartTemplate,
  gameHearts,
  gameClipTemplate,
  gamePlayStats,
  type GameHeart,
  type GamePlayStats,
} from "@creaton/core/project/game.ts";
import type { PostPicture } from "@creaton/core/social/pictures.ts";
import { inAnyRoom, parseNote } from "@creaton/core/social/feed/feed-events.ts";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useMemo } from "react";
import { useAccount } from "../../lib/account";
import { track } from "../../lib/analytics";
import { type NostrEvent, publishAsUser, read } from "../../lib/relay";
import { latestProjects, type Project } from "../project/project-record";

/** How many project records one Play page reads. A cursor (the oldest updatedAt) asks for the next page. */
const GAME_LIST_READ = 200;
/** One read for plays across the games on screen (the relay's largest page). The count is a display count. */
const GAME_STAT_READ = 1_000;

/** Every listed project that is playable, newest record first. Unlisted projects stay out, as everywhere. */
function useGameList() {
  return useInfiniteQuery({
    queryKey: ["games", "list"],
    staleTime: 30_000,
    initialPageParam: null as number | null,
    queryFn: async ({ pageParam }) => {
      const events = await read({
        kinds: [KIND_LAUNCH_RECORD],
        limit: GAME_LIST_READ,
        ...(pageParam !== null ? { until: pageParam } : {}),
      });
      const projects = latestProjects(events).filter(
        (project) => project.game !== null && !project.unlisted,
      );
      const oldest = projects[projects.length - 1]?.updatedAt;
      return {
        projects,
        next:
          projects.length === GAME_LIST_READ && oldest !== undefined
            ? Math.max(0, oldest - 1)
            : null,
      };
    },
    getNextPageParam: (last) => last.next ?? undefined,
  });
}

/**
 * Plays and people playing now for the given project coordinates, from the play records. One read for every game
 * on screen; a record past the page has no count beyond the newest thousand.
 */
function useGameStats(coordinates: readonly string[]) {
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
function useGameHearts(coordinates: readonly string[]) {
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
  const games = useMemo(() => {
    const seen = new Set<string>();
    const projects: Project[] = [];
    for (const page of list.data?.pages ?? []) {
      for (const project of page.projects) {
        if (seen.has(project.coordinate)) continue;
        seen.add(project.coordinate);
        projects.push(project);
      }
    }
    return projects;
  }, [list.data]);
  const coordinates = useMemo(
    () => games.map((project) => project.coordinate),
    [games],
  );
  const stats = useGameStats(coordinates);
  const hearts = useGameHearts(coordinates);
  return {
    list,
    games,
    stats,
    hearts,
    coordinates,
    hasMore: list.hasNextPage,
    loadingMore: list.isFetchingNextPage,
    loadMore: () => void list.fetchNextPage(),
  };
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

/** The newest clips shared about a game. Game-page only for this first slice; the main feed is a later surface. */
export function useGameClips(coordinate: string) {
  return useQuery({
    queryKey: ["games", "clips", coordinate],
    staleTime: 15_000,
    queryFn: async (): Promise<NostrEvent[]> =>
      (
        await read({
          kinds: [KIND_GAME_CLIP],
          "#a": [coordinate],
          limit: 20,
        })
      ).sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? 1 : -1)),
  });
}

/** Share a short clip about a game. The event names the game coordinate and founder; the relay persists it. */
export function useShareClip() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      coordinate: string;
      founder: string;
      content: string;
      recordId?: string;
      pictures?: readonly PostPicture[];
    }) => {
      const event = await publishAsUser(
        gameClipTemplate(input),
        "Your clip was not shared. Try again.",
      );
      track("clip_share", { game: input.coordinate });
      return event;
    },
    onSettled: (_data, _error, variables) =>
      queryClient.invalidateQueries({
        queryKey: ["games", "clips", variables.coordinate],
      }),
  });
}

/** Search playable games across the relay's full-text index (NIP-50), not just the pages already loaded. */
export function useGameSearch(query: string) {
  const text = query.trim();
  return useQuery({
    queryKey: ["games", "search", text],
    enabled: text.length > 0,
    staleTime: 15_000,
    queryFn: async () => {
      const events = await read({
        kinds: [KIND_LAUNCH_RECORD],
        search: text,
        limit: GAME_LIST_READ,
      });
      return latestProjects(events).filter(
        (project) => project.game !== null && !project.unlisted,
      );
    },
  });
}

/** Recent clips across all games, for the Home surface. A failed read leaves the rest of Home untouched. */
export function useRecentGameClips() {
  return useQuery({
    queryKey: ["games", "clips", "recent"],
    staleTime: 15_000,
    queryFn: async (): Promise<NostrEvent[]> =>
      (
        await read({
          kinds: [KIND_GAME_CLIP],
          limit: 12,
        })
      ).sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? 1 : -1)),
  });
}
