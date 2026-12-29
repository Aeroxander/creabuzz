import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  WorldConnection,
  discoverWorlds,
  type BaseWorldInfo,
} from "@creaton/game-client";
import "./world/hm-theme.css";
import { ensureLabPubkey, worldSigner } from "./world-auth";

/**
 * Framework v1 second-client proof.
 *
 * This page deliberately has none of the farm HUD: it uses only the browser
 * world SDK and the gallery genre's public interest/command shapes. It is a
 * small tag wall, not a game screen, and exists to show that a second genre
 * and a second client can share the persistent-world protocol.
 */

interface GalleryLimits {
  maxTags: number;
  maxTagLength: number;
  maxTagsPerPlayer: number;
}

interface GalleryWorld extends BaseWorldInfo {
  gallery?: GalleryLimits;
}

interface GalleryPlayer {
  pubkey: string;
  name: string;
}

interface GalleryTag {
  id: string;
  text: string;
  authorPubkey: string;
  authorName: string;
  createdAt: number;
}

interface GalleryInterest {
  tick: number;
  worldTimeSeconds: number;
  serverTime: number;
  worldId: string;
  shardId: string;
  self: GalleryPlayer;
  /** Other connected players. The receiver is in `self`, not here. */
  players: GalleryPlayer[];
  tags: GalleryTag[];
  tagCount: number;
  limits: GalleryLimits;
}

/** The tag-wall proof has its own demo host; `?host=` overrides it for any other deployment. */
const DEFAULT_HOST = "http://127.0.0.1:4210";
const DEFAULT_LIMITS: GalleryLimits = { maxTags: 24, maxTagLength: 80, maxTagsPerPlayer: 3 };
const NOTE_COLORS = ["#fff2c2", "#f8dfc4", "#dfeccb", "#f5d6ca", "#e4dff2"];
const NOTE_TILTS = ["-1.1deg", "0.8deg", "-0.4deg", "1.2deg", "-0.8deg"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeHost(value: string): string {
  return value.trim().replace(/\/+$/, "") || DEFAULT_HOST;
}

function initialQueryHost(): string {
  if (typeof window === "undefined") return DEFAULT_HOST;
  const host = new URLSearchParams(window.location.search).get("host");
  return host && host.trim() !== "" ? normalizeHost(host) : DEFAULT_HOST;
}

function initialQueryWorld(): string | null {
  if (typeof window === "undefined") return null;
  const world = new URLSearchParams(window.location.search).get("world");
  return world && world.trim() !== "" ? world.trim() : null;
}

/** Read the gallery genre's interest payload defensively; a malformed host message never crashes the page. */
function asGalleryInterest(value: unknown): GalleryInterest | null {
  if (!isRecord(value) || !isRecord(value.self)) return null;
  if (
    typeof value.self.pubkey !== "string" ||
    typeof value.self.name !== "string" ||
    !Array.isArray(value.players) ||
    !Array.isArray(value.tags) ||
    !isRecord(value.limits)
  ) {
    return null;
  }
  const limits = value.limits;
  if (
    typeof limits.maxTags !== "number" ||
    typeof limits.maxTagLength !== "number" ||
    typeof limits.maxTagsPerPlayer !== "number"
  ) {
    return null;
  }
  const players = value.players.filter(
    (player): player is GalleryPlayer =>
      isRecord(player) && typeof player.pubkey === "string" && typeof player.name === "string",
  );
  const tags = value.tags.filter(
    (tag): tag is GalleryTag =>
      isRecord(tag) &&
      typeof tag.id === "string" &&
      typeof tag.text === "string" &&
      typeof tag.authorPubkey === "string" &&
      typeof tag.authorName === "string" &&
      typeof tag.createdAt === "number",
  );
  return {
    tick: typeof value.tick === "number" ? value.tick : 0,
    worldTimeSeconds: typeof value.worldTimeSeconds === "number" ? value.worldTimeSeconds : 0,
    serverTime: typeof value.serverTime === "number" ? value.serverTime : 0,
    worldId: typeof value.worldId === "string" ? value.worldId : "",
    shardId: typeof value.shardId === "string" ? value.shardId : "",
    self: { pubkey: value.self.pubkey, name: value.self.name },
    players,
    tags,
    tagCount: typeof value.tagCount === "number" ? value.tagCount : tags.length,
    limits: {
      maxTags: limits.maxTags,
      maxTagLength: limits.maxTagLength,
      maxTagsPerPlayer: limits.maxTagsPerPlayer,
    },
  };
}

function serverIdOf(world: GalleryWorld | null): string | null {
  if (!world || !isRecord(world.manifest)) return null;
  return typeof world.manifest.serverId === "string" ? world.manifest.serverId : null;
}

function commandFailure(result: unknown): string | null {
  if (isRecord(result) && result.ok === true) return null;
  if (isRecord(result) && typeof result.error === "string" && result.error.length > 0) return result.error;
  if (isRecord(result) && typeof result.reason === "string" && result.reason.length > 0) return result.reason;
  return "The wall refused that command.";
}

export function GalleryLab() {
  const [hostInput, setHostInput] = useState(initialQueryHost);
  const [hostUrl, setHostUrl] = useState(initialQueryHost);
  const [serverId, setServerId] = useState<string | null>(null);
  const [worlds, setWorlds] = useState<GalleryWorld[]>([]);
  const [selectedWorldId, setSelectedWorldId] = useState<string | null>(initialQueryWorld);
  const [playerPubkey, setPlayerPubkey] = useState<string | null>(null);
  const [identityError, setIdentityError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [entering, setEntering] = useState(false);
  const [connected, setConnected] = useState(false);
  const [interest, setInterest] = useState<GalleryInterest | null>(null);
  const [status, setStatus] = useState("Looking for a tag wall…");
  const [error, setError] = useState<string | null>(null);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [commandBusy, setCommandBusy] = useState(false);
  const [tagText, setTagText] = useState("");

  const connectionRef = useRef<WorldConnection | null>(null);
  const closingConnectionsRef = useRef(new Set<WorldConnection>());
  const pendingCommandRef = useRef<"post" | "remove" | null>(null);
  const mountedRef = useRef(true);
  const requestedWorldRef = useRef(initialQueryWorld());

  const selectedWorld = worlds.find((world) => world.worldId === selectedWorldId) ?? null;
  const limits = interest?.limits ?? selectedWorld?.gallery ?? DEFAULT_LIMITS;
  const tagLength = [...tagText].length;
  const canPost =
    connected &&
    !commandBusy &&
    tagText.trim().length > 0 &&
    tagLength <= limits.maxTagLength;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const connection = connectionRef.current;
      connectionRef.current = null;
      if (connection) {
        closingConnectionsRef.current.add(connection);
        void connection.leave();
      }
    };
  }, []);

  useEffect(() => {
    try {
      setPlayerPubkey(ensureLabPubkey());
      setIdentityError(null);
    } catch (cause) {
      setIdentityError(cause instanceof Error ? cause.message : "Could not create a player identity.");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setStatus("Looking for a tag wall…");
    void (async () => {
      try {
        const discovered = await discoverWorlds<GalleryWorld>(hostUrl);
        if (cancelled) return;
        const galleryWorlds = discovered.worlds.filter(
          (world) => world.kind === "gallery" || world.gallery !== undefined,
        );
        setWorlds(galleryWorlds);
        setServerId(discovered.serverId ?? serverIdOf(galleryWorlds[0] ?? null));
        setSelectedWorldId((previous) => {
          const wanted = requestedWorldRef.current ?? previous;
          if (wanted && galleryWorlds.some((world) => world.worldId === wanted)) return wanted;
          return galleryWorlds[0]?.worldId ?? null;
        });
        if (galleryWorlds.length === 0) {
          setStatus("This host has no tag wall. Start the gallery adapter or enter a host that serves one.");
          if (discovered.invalid.length > 0) {
            setError(
              `Ignored ${discovered.invalid.length} world(s) whose signed manifest failed verification (${discovered.invalid
                .map((entry) => `${entry.worldId}: ${entry.reason}`)
                .join(", ")}).`,
            );
          }
        } else {
          setStatus("The wall is ready when you are.");
        }
        if (requestedWorldRef.current !== null) requestedWorldRef.current = null;
      } catch (cause) {
        if (cancelled) return;
        setWorlds([]);
        setSelectedWorldId(null);
        setServerId(null);
        setStatus("Host unreachable.");
        setError(cause instanceof Error ? cause.message : "Could not reach the host.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hostUrl, refreshToken]);

  const handleFind = () => {
    const normalized = normalizeHost(hostInput);
    setHostInput(normalized);
    setHostUrl(normalized);
    setRefreshToken((token) => token + 1);
  };

  const resetConnectionState = () => {
    setConnected(false);
    setInterest(null);
    setCommandBusy(false);
    setCommandError(null);
    pendingCommandRef.current = null;
  };

  const handleEnter = async () => {
    if (entering || connected || !selectedWorld || !playerPubkey) return;
    const hostServerId = serverId ?? serverIdOf(selectedWorld);
    if (!hostServerId) {
      setError("The host did not identify itself in its verified manifest.");
      return;
    }
    if (!selectedWorld.roomType) {
      setError("That world did not advertise a room to join.");
      return;
    }
    setEntering(true);
    setError(null);
    setCommandError(null);
    setInterest(null);
    setStatus("Opening the wall…");
    const connection = new WorldConnection({
      hostUrl,
      serverId: hostServerId,
      worldId: selectedWorld.worldId,
      shardId: selectedWorld.shardId,
      rulesetHash: selectedWorld.rulesetHash,
      roomType: selectedWorld.roomType,
      playerPubkey,
      // An empty name lets the genre apply its stable "Traveler <prefix>" fallback.
      playerName: "",
      signer: worldSigner,
    });
    connectionRef.current = connection;
    connection.onInterest((payload) => {
      if (!mountedRef.current) return;
      const parsed = asGalleryInterest(payload);
      if (parsed) setInterest(parsed);
    });
    connection.onCommandResult((result) => {
      if (!mountedRef.current) return;
      const failure = commandFailure(result);
      if (failure) {
        setCommandError(failure);
      } else {
        setCommandError(null);
        if (pendingCommandRef.current === "post") setTagText("");
      }
      pendingCommandRef.current = null;
      setCommandBusy(false);
    });
    connection.onLeave(() => {
      if (!mountedRef.current) return;
      const intentional = closingConnectionsRef.current.delete(connection);
      if (connectionRef.current === connection) connectionRef.current = null;
      resetConnectionState();
      if (!intentional) setStatus("Connection lost. Step back in when the host is ready.");
    });
    try {
      await connection.connect();
      if (!mountedRef.current) {
        closingConnectionsRef.current.add(connection);
        await connection.leave();
        return;
      }
      setConnected(true);
      setStatus(`Inside ${selectedWorld.name}.`);
    } catch (cause) {
      if (connectionRef.current === connection) connectionRef.current = null;
      closingConnectionsRef.current.add(connection);
      await connection.leave().catch(() => undefined);
      closingConnectionsRef.current.delete(connection);
      if (mountedRef.current) {
        resetConnectionState();
        setError(cause instanceof Error ? cause.message : "Could not enter the tag wall.");
        setStatus("Could not enter the wall.");
      }
    } finally {
      if (mountedRef.current) setEntering(false);
    }
  };

  const handleLeave = async () => {
    const connection = connectionRef.current;
    connectionRef.current = null;
    resetConnectionState();
    setStatus("Stepped out. The tags stay on the wall.");
    if (connection) {
      closingConnectionsRef.current.add(connection);
      await connection.leave().catch(() => undefined);
      closingConnectionsRef.current.delete(connection);
    }
  };

  const send = (type: "postTag" | "removeTag", payload: Record<string, string>) => {
    const connection = connectionRef.current;
    if (!connection || !connected) {
      setCommandError("Step into the wall before posting.");
      return;
    }
    pendingCommandRef.current = type === "postTag" ? "post" : "remove";
    setCommandBusy(true);
    setCommandError(null);
    try {
      connection.sendCommand(type, payload);
    } catch (cause) {
      pendingCommandRef.current = null;
      setCommandBusy(false);
      setCommandError(cause instanceof Error ? cause.message : "The command could not be sent.");
    }
  };

  const handlePost = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canPost) return;
    send("postTag", { text: tagText });
  };

  const roster = interest ? [interest.self, ...interest.players] : [];

  useEffect(() => {
    const host = window as unknown as {
      __galleryLab?: { snapshot: () => Record<string, unknown> };
    };
    host.__galleryLab = {
      snapshot: () => ({
        connected,
        hostUrl,
        serverId,
        worldId: selectedWorld?.worldId ?? null,
        playerPubkey,
        tags: interest?.tags ?? [],
        players: roster,
        limits,
        status,
        error,
        commandError,
      }),
    };
    return () => {
      if (host.__galleryLab) delete host.__galleryLab;
    };
  }, [connected, hostUrl, serverId, selectedWorld, playerPubkey, interest, limits, roster, status, error, commandError]);

  return (
    <main
      className="hm-world min-h-dvh px-4 py-10 text-ink sm:px-6"
      data-testid="gallery-lab"
      style={{
        background:
          "radial-gradient(110% 80% at 12% 0%, #3f5a34 0%, #263a24 42%, #182617 100%)",
      }}
    >
      <div className="mx-auto w-full max-w-3xl">
        <header className="mb-6 text-center">
          <p className="text-2xs font-semibold tracking-[0.22em] text-[#f6d58a] uppercase">
            Creaton Game Framework · second genre
          </p>
          <h1
            className="mt-2 text-4xl font-semibold tracking-tight text-[#fff6dc] sm:text-5xl"
            style={{ fontFamily: "var(--hm-font-display)" }}
          >
            The Tag Wall
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-[#e9dbc0]">
            A small, persistent room with no farm, no crops and no HUD. Leave a line for whoever comes next;
            the wall keeps it after you go.
          </p>
        </header>

        {!connected ? (
          <section className="hm-card p-5 sm:p-7" aria-label="Enter the tag wall">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">Find the wall</h2>
              <span className="rounded-full border border-[#b18a5d] bg-[#fff9ea]/70 px-3 py-1 font-mono text-2xs text-[#6a5236]">
                {hostUrl.replace(/^https?:\/\//, "")}
              </span>
            </div>
            <p className="mt-2 text-sm leading-6 text-[#6a5236]">
              Verified through the host&apos;s signed manifest. Nothing is posted until you step in.
            </p>

            <form
              className="mt-4 flex flex-col gap-2 sm:flex-row"
              onSubmit={(event) => {
                event.preventDefault();
                handleFind();
              }}
            >
              <label className="sr-only" htmlFor="gallery-host">
                World host URL
              </label>
              <input
                id="gallery-host"
                className="h-11 min-w-0 flex-1 rounded-lg border border-[#b18a5d] bg-[#fffaf0] px-3 text-sm text-[#3a2817] outline-none placeholder:text-[#9b8367] focus:border-[#7a4f28]"
                data-testid="gallery-host-input"
                onChange={(event) => setHostInput(event.target.value)}
                placeholder={DEFAULT_HOST}
                spellCheck={false}
                type="url"
                value={hostInput}
              />
              <button className="btn btn-secondary h-11 px-4" data-testid="gallery-find" disabled={loading} type="submit">
                {loading ? "Looking…" : "Find worlds"}
              </button>
            </form>

            {worlds.length > 1 ? (
              <label className="mt-4 block text-sm text-[#6a5236]">
                Wall
                <select
                  className="mt-1 block h-11 w-full rounded-lg border border-[#b18a5d] bg-[#fffaf0] px-3 text-sm text-[#3a2817] outline-none focus:border-[#7a4f28]"
                  data-testid="gallery-world-select"
                  onChange={(event) => setSelectedWorldId(event.target.value)}
                  value={selectedWorldId ?? ""}
                >
                  {worlds.map((world) => (
                    <option key={world.worldId} value={world.worldId}>
                      {world.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                className="btn btn-primary h-11 px-5"
                data-testid="gallery-enter"
                disabled={!selectedWorld || !playerPubkey || loading || entering}
                onClick={() => void handleEnter()}
                type="button"
              >
                {entering ? "Stepping in…" : selectedWorld ? `Enter ${selectedWorld.name}` : "Enter"}
              </button>
              <span className="text-xs text-[#6a5236]" data-testid="gallery-status" role="status">
                {identityError ? "A local player identity is needed first." : status}
              </span>
            </div>
            {identityError ? (
              <p className="mt-3 text-sm text-[#8d3c1b]" data-testid="gallery-identity-error" role="alert">
                {identityError}
              </p>
            ) : null}
            {error ? (
              <p className="mt-3 text-sm text-[#8d3c1b]" data-testid="gallery-error" role="alert">
                {error}
              </p>
            ) : null}
          </section>
        ) : (
          <>
            <section className="hm-card mb-5 p-5 sm:p-6" aria-label="The tag wall">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">Leave a tag</h2>
                  <p className="mt-1 text-sm leading-6 text-[#6a5236]">
                    One line, kept for the next visitor. You can remove your own.
                  </p>
                </div>
                <button
                  className="btn btn-ghost h-11 px-3 text-xs text-ink"
                  data-testid="gallery-leave"
                  onClick={() => void handleLeave()}
                  type="button"
                >
                  Step out
                </button>
              </div>

              <form className="mt-4 flex flex-col gap-2 sm:flex-row" data-testid="gallery-tag-form" onSubmit={handlePost}>
                <label className="sr-only" htmlFor="gallery-tag">
                  Your tag
                </label>
                <input
                  id="gallery-tag"
                  autoComplete="off"
                  className="h-11 min-w-0 flex-1 rounded-lg border border-[#b18a5d] bg-[#fffaf0] px-3 text-sm text-[#3a2817] outline-none placeholder:text-[#9b8367] focus:border-[#7a4f28]"
                  data-testid="gallery-tag-input"
                  onChange={(event) => setTagText(event.target.value)}
                  placeholder="A line for the wall"
                  value={tagText}
                />
                <button
                  className="btn btn-primary h-11 px-5"
                  data-testid="gallery-post"
                  disabled={!canPost}
                  type="submit"
                >
                  {commandBusy && pendingCommandRef.current === "post" ? "Leaving it…" : "Leave tag"}
                </button>
              </form>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#6a5236]">
                <span>
                  {tagLength}/{limits.maxTagLength} characters
                </span>
                <span data-testid="gallery-tag-count">
                  {interest ? `${interest.tags.length} of ${limits.maxTags} tags on the wall` : "Opening the wall…"}
                </span>
              </div>
              {commandError ? (
                <p className="mt-3 text-sm text-[#8d3c1b]" data-testid="gallery-command-error" role="alert">
                  {commandError}
                </p>
              ) : null}
            </section>

            <section className="hm-card p-5 sm:p-7" aria-label="Tags on the wall">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">On the wall</h2>
                <p className="text-xs text-[#6a5236]" data-testid="gallery-players">
                  {interest
                    ? `${roster.length} ${roster.length === 1 ? "person" : "people"} here`
                    : "Connecting…"}
                </p>
              </div>
              {!interest ? (
                <p className="mt-6 text-center text-sm text-[#6a5236]">Opening the wall…</p>
              ) : interest.tags.length === 0 ? (
                <p className="mt-6 rounded-xl border border-dashed border-[#b18a5d] bg-[#fff9ea]/60 px-4 py-8 text-center text-sm leading-6 text-[#6a5236]" data-testid="gallery-empty">
                  The wall is empty. Leave the first line.
                </p>
              ) : (
                <ul className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2" data-testid="gallery-tags">
                  {interest.tags.map((tag, index) => (
                    <li
                      className="rounded-[14px] border border-[#b18a5d]/70 p-4 shadow-[0_8px_16px_-12px_rgba(40,25,10,0.45)]"
                      data-testid={`gallery-tag-${tag.id}`}
                      key={tag.id}
                      style={{
                        backgroundColor: NOTE_COLORS[index % NOTE_COLORS.length],
                        transform: `rotate(${NOTE_TILTS[index % NOTE_TILTS.length]})`,
                      }}
                    >
                      <p className="break-words text-base leading-7 text-[#3a2817]">{tag.text}</p>
                      <div className="mt-3 flex items-center justify-between gap-2">
                        <span className="text-xs text-[#6a5236]">
                          {tag.authorName}
                          {tag.authorPubkey === playerPubkey ? " (you)" : ""}
                          {" · "}
                          {new Date(tag.createdAt * 1000).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                        {tag.authorPubkey === playerPubkey ? (
                          <button
                            aria-label={`Remove your tag: ${tag.text}`}
                            className="btn btn-ghost h-11 px-3 text-xs text-ink"
                            data-testid={`gallery-remove-${tag.id}`}
                            disabled={commandBusy}
                            onClick={() => send("removeTag", { id: tag.id })}
                            type="button"
                          >
                            Remove
                          </button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-5 text-xs leading-5 text-[#7d6345]">
                Signed in locally as {playerPubkey ? `Traveler ${playerPubkey.slice(0, 6)}` : "a new traveler"}.
                The wall is host-authoritative and persists across restarts.
              </p>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
