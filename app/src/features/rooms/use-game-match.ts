import { useCallback, useEffect, useRef, useState } from "react";
import { timedFetchBody } from "@creaton/core/client/timed-fetch.ts";
import { parseGameManifest } from "@creaton/core/project/game-package.ts";
import { roomServiceBase } from "./room-service";
import { gameContentBase } from "../games/upload-game";

export interface GameMatch {
  hostId?: string;
  endpoint: string;
  roomId: string;
  roomName: string;
  packageId: string;
  ticket: string;
  matchKey?: string;
  hostShareBps?: number;
  hostPayout?: string;
  attestation?: string;
}

interface State {
  /** True when the package has a server block and therefore needs a match host. */
  needed: boolean;
  waiting: boolean;
  match: GameMatch | null;
  error: string | null;
  /** The manifest and (when needed) the match request have settled. */
  resolved: boolean;
  /** The package these fields belong to; null when no package was asked about. */
  forPackage: string | null;
}

const IDLE: State = {
  needed: false,
  waiting: false,
  match: null,
  error: null,
  resolved: true,
  forPackage: null,
};

function pendingState(packageId: string): State {
  return {
    needed: true,
    waiting: true,
    match: null,
    error: null,
    resolved: false,
    forPackage: packageId,
  };
}
const TRIES = 5;
const RETRY_MS = 1_500;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function problemOf(value: unknown): string | null {
  if (!isRecord(value)) return null;
  if (value.error === "no_host") {
    return "The match server is not ready yet. Try again in a moment.";
  }
  if (value.error === "host_refused" || value.error === "host_unreachable") {
    return "The match server could not start the game. Try again.";
  }
  if (value.error === "preferred_host_unavailable") {
    return "That host is not available right now. Choose another host, or play with the best available host.";
  }
  return null;
}

/**
 * Ask the platform matchmaker to open (or find) the authoritative room for this lobby and get a signed ticket.
 * A package without a server block is an ordinary shared-document game: no match is needed and `needed` is false.
 */
export function useGameMatch(
  roomId: string,
  packageId: string | undefined,
  name: string | null,
  player: string | undefined,
  enabled: boolean,
  preferredHostId?: string,
) {
  const [state, setState] = useState<State>(IDLE);
  const nameRef = useRef(name);
  const playerRef = useRef(player);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    nameRef.current = name;
  }, [name]);
  useEffect(() => {
    playerRef.current = player;
  }, [player]);

  const retry = useCallback(() => setRetryTick((n) => n + 1), []);

  useEffect(() => {
    void retryTick; // the only purpose of this value is to start another attempt
    if (!packageId) {
      setState(IDLE);
      return;
    }
    if (!enabled) {
      setState(pendingState(packageId));
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    setState(pendingState(packageId));

    const run = async () => {
      try {
        const content = gameContentBase();
        const rooms = roomServiceBase();
        if (!content || !rooms) {
          throw new Error("this server has no match host configured");
        }
        const manifestUrl = `${content}/g/${packageId}/game.json`;
        const manifestReply = await timedFetchBody(manifestUrl, {
          timeoutMs: 10_000,
        }).catch(() => null);
        if (!manifestReply?.response.ok) {
          throw new Error("the game package could not be read");
        }
        const manifest = parseGameManifest(manifestReply.json);
        if (!manifest) throw new Error("the game manifest is not valid");
        if (!manifest.server) {
          if (!cancelled) setState({ ...IDLE, forPackage: packageId });
          return;
        }

        let lastProblem: string | null = null;
        for (let attempt = 0; attempt < TRIES; attempt += 1) {
          if (cancelled) return;
          const reply = await timedFetchBody(`${rooms}/matches`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              matchKey: roomId,
              packageId,
              name: nameRef.current ?? "Player",
              ...(playerRef.current ? { player: playerRef.current } : {}),
              ...(preferredHostId ? { preferredHostId } : {}),
            }),
            timeoutMs: 15_000,
          }).catch(() => null);
          if (reply?.response.ok) {
            const body: unknown = reply.json;
            if (
              isRecord(body) &&
              typeof body.endpoint === "string" &&
              typeof body.roomId === "string" &&
              typeof body.roomName === "string" &&
              typeof body.packageId === "string" &&
              typeof body.ticket === "string"
            ) {
              if (cancelled) return;
              setState({
                needed: true,
                waiting: false,
                match: {
                  ...(typeof body.hostId === "string"
                    ? { hostId: body.hostId }
                    : {}),
                  endpoint: body.endpoint,
                  roomId: body.roomId,
                  roomName: body.roomName,
                  packageId: body.packageId,
                  ticket: body.ticket,
                  ...(typeof body.matchKey === "string"
                    ? { matchKey: body.matchKey }
                    : {}),
                  ...(typeof body.hostShareBps === "number" &&
                  Number.isInteger(body.hostShareBps)
                    ? { hostShareBps: body.hostShareBps }
                    : {}),
                  ...(typeof body.hostPayout === "string"
                    ? { hostPayout: body.hostPayout }
                    : {}),
                  ...(typeof body.attestation === "string"
                    ? { attestation: body.attestation }
                    : {}),
                },
                error: null,
                resolved: true,
                forPackage: packageId,
              });
              return;
            }
            lastProblem =
              "The match server sent an unexpected answer. Try again.";
          } else {
            lastProblem =
              (reply ? problemOf(reply.json) : null) ??
              "The match could not be started. Try again.";
          }
          if (attempt < TRIES - 1) {
            await new Promise<void>((resolve) => {
              timer = window.setTimeout(resolve, RETRY_MS);
            });
          }
        }
        if (!cancelled) {
          setState({
            needed: true,
            waiting: false,
            match: null,
            error: lastProblem ?? "The match could not be started. Try again.",
            resolved: true,
            forPackage: packageId,
          });
        }
      } catch (error) {
        if (cancelled) return;
        setState({
          needed: true,
          waiting: false,
          match: null,
          error:
            error instanceof Error && error.message
              ? error.message === "the game package could not be read"
                ? "This game's package could not be found."
                : "The match could not be started. Try again."
              : "The match could not be started. Try again.",
          resolved: true,
          forPackage: packageId,
        });
      }
    };
    void run();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [enabled, packageId, roomId, retryTick, preferredHostId]);

  const current =
    packageId && state.forPackage !== packageId
      ? pendingState(packageId)
      : state;
  return { ...current, retry };
}
