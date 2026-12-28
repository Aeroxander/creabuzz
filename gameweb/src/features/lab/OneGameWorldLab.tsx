import { Client, type Room as ColyseusRoom } from "@colyseus/sdk";
import { Link } from "one";
import { Scene, World } from "one/game";
import { useEffect, useRef, useState } from "react";
import { useAccount } from "../../lib/account";
import { nameOf, useProfiles } from "../../lib/profiles";

/**
 * Reference client for the Creaton world protocol. It is intentionally world-agnostic: the host advertises worlds,
 * this page fetches the directory, joins the selected Colyseus shard through the same message protocol, sends
 * commands and renders only the entities the server says are in interest range. It works identically for the
 * no-claims Plaza and the claim-enabled Garden sandbox.
 */

const DEFAULT_HOST = "http://localhost:4200";
const PROTOCOL_VERSION = "creaton-game-world/0.1";
const PLAYER_SPEED = 5;
const INTEREST_BOUNDS = 24;

interface WorldInfo {
  worldId: string;
  name: string;
  kind: string;
  roomType: string;
  shardId: string;
  roomId: string | null;
  url: string;
  players: number;
  capacity: number;
  rulesetHash: string;
  manifestHash: string;
}

interface PlayerView {
  pubkey: string;
  name: string;
  x: number;
  z: number;
  yaw?: number;
}

interface PlotView {
  plotId: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  owner: string | null;
  crop: { crop: string; plantedAt: number; watered: boolean; stage: number; readyAt: number } | null;
}

interface InterestPayload {
  tick: number;
  worldId: string;
  shardId: string;
  self: { pubkey: string; x: number; z: number };
  players: PlayerView[];
  plots: PlotView[];
}

interface ChatLine {
  id: string;
  kind: "chat" | "emote" | "event";
  who: string;
  text: string;
}

interface RoomMeta {
  worldId: string;
  shardId: string;
  rulesetHash: string;
  playerPubkey: string;
}

function shortKey(pubkey: string | undefined | null): string {
  return pubkey ? `${pubkey.slice(0, 6)}…${pubkey.slice(-4)}` : "someone";
}

function randomHex32(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function guestKey(): string {
  try {
    const storageKey = "creaton.world-lab.guest-pubkey";
    const saved = window.localStorage.getItem(storageKey);
    if (saved && /^[0-9a-f]{64}$/.test(saved)) return saved;
    const created = randomHex32();
    window.localStorage.setItem(storageKey, created);
    return created;
  } catch {
    return randomHex32();
  }
}

function newCommandId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `cmd-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

function describeEvent(event: any): ChatLine | null {
  const data = event?.data ?? {};
  const id = `${event?.type ?? "event"}-${data.at ?? Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  if (event?.type === "chat") return { id, kind: "chat", who: data.name || shortKey(data.from), text: String(data.text ?? "") };
  if (event?.type === "emote") return { id, kind: "emote", who: data.name || shortKey(data.from), text: `${data.emote ?? "waves"}` };
  if (event?.type === "garden:claimed") return { id, kind: "event", who: shortKey(data.owner), text: `claimed ${data.plotId}` };
  if (event?.type === "garden:unclaimed") return { id, kind: "event", who: shortKey(data.owner), text: `released ${data.plotId}` };
  if (event?.type === "garden:planted") return { id, kind: "event", who: "garden", text: `${data.crop} planted in ${data.plotId}` };
  if (event?.type === "garden:watered") return { id, kind: "event", who: "garden", text: `${data.plotId} watered` };
  if (event?.type === "garden:harvested") return { id, kind: "event", who: "garden", text: `${data.crop} harvested (x${data.count})` };
  return null;
}

export function OneGameWorldLab() {
  const { pubkey: accountPubkey } = useAccount();
  const [guestPubkey, setGuestPubkey] = useState("");
  const playerPubkey = accountPubkey ?? guestPubkey;
  const profiles = useProfiles(accountPubkey ? [accountPubkey] : []).data;
  const displayName = accountPubkey
    ? nameOf(profiles, accountPubkey) || `Player ${accountPubkey.slice(0, 6)}`
    : guestPubkey
      ? `Guest ${guestPubkey.slice(0, 6)}`
      : "Guest";

  const [hostUrl, setHostUrl] = useState(DEFAULT_HOST);
  const [hostInput, setHostInput] = useState(DEFAULT_HOST);
  const [refreshToken, setRefreshToken] = useState(0);
  const [queryReady, setQueryReady] = useState(false);
  const [loadingWorlds, setLoadingWorlds] = useState(false);
  const [worlds, setWorlds] = useState<WorldInfo[]>([]);
  const [selectedWorldId, setSelectedWorldId] = useState<string | null>(null);
  const [status, setStatus] = useState("Connecting to host…");
  const [viewError, setViewError] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [players, setPlayers] = useState<PlayerView[]>([]);
  const [plots, setPlots] = useState<PlotView[]>([]);
  const [hudSelf, setHudSelf] = useState<{ pubkey: string; x: number; z: number } | null>(null);
  const [chatLog, setChatLog] = useState<ChatLine[]>([]);
  const [chatText, setChatText] = useState("");
  const [selectedPlotId, setSelectedPlotId] = useState<string | null>(null);

  const roomRef = useRef<ColyseusRoom | null>(null);
  const roomMetaRef = useRef<RoomMeta | null>(null);
  const keysRef = useRef(new Set<string>());
  const localRef = useRef({ x: 0, z: 0 });
  const syncSelfRef = useRef<((x: number, z: number) => void) | null>(null);
  const queryWorldRef = useRef<string | null>(null);

  const activeWorld = worlds.find((world) => world.worldId === selectedWorldId) ?? null;
  const selectedPlot = plots.find((plot) => plot.plotId === selectedPlotId) ?? plots[0] ?? null;

  const [{ world, camera }] = useState(() => {
    const world = World.create();
    world.use(Scene.defaults());
    const camera = world.spawn(
      Scene.Transform(Scene.lookAt([22, 18, 26], [0, 0, 0])),
      Scene.PerspectiveCamera({ fov: 0.8 }),
    );
    world.use(Scene.orbitControls(camera, { target: [0, 0.5, 0] }));
    world.spawn(
      Scene.Transform({ rotation: Scene.aim([-0.6, -1, 0.4]) }),
      Scene.DirectionalLight({ illuminance: 70_000 }),
    );
    world.spawn(Scene.Volume(), Scene.Sky(), Scene.Ambient(), Scene.Tonemap());
    const ground = Scene.mesh(Scene.geometry.box({ size: [50, 0.3, 50] }));
    world.spawn(
      Scene.Transform({ position: [0, -0.15, 0] }),
      Scene.Model({ mesh: ground, material: Scene.standard, color: Scene.color("#15212b") }),
    );
    const pillar = Scene.mesh(Scene.geometry.box({ size: [0.5, 3, 0.5] }));
    for (const [x, z] of [
      [-12, -12],
      [12, -12],
      [-12, 12],
      [12, 12],
    ]) {
      world.spawn(
        Scene.Transform({ position: [x, 1.5, z] }),
        Scene.Model({ mesh: pillar, material: Scene.standard, color: Scene.color("#4b3a70") }),
      );
    }
    return { world, camera };
  });

  // Stable demo identity when no Creaton account is present. The host still treats playerPubkey as a claim, not auth.
  useEffect(() => {
    if (accountPubkey) return;
    setGuestPubkey(guestKey());
  }, [accountPubkey]);

  // Read optional ?host=...&world=... query parameters for automated and shared demos.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const host = params.get("host");
    const worldParam = params.get("world");
    queryWorldRef.current = worldParam;
    if (host) {
      const normalized = host.replace(/\/+$/, "");
      setHostUrl(normalized);
      setHostInput(normalized);
    }
    setQueryReady(true);
  }, []);

  // Discover the host's worlds. The directory is just an index; manifests/offers remain the signed records.
  useEffect(() => {
    if (!queryReady) return;
    let cancelled = false;
    setLoadingWorlds(true);
    setConnectionError(null);
    setCommandError(null);
    void (async () => {
      try {
        const response = await fetch(`${hostUrl}/worlds`, { cache: "no-store" });
        if (!response.ok) throw new Error(`host answered HTTP ${response.status}`);
        const payload = (await response.json()) as { worlds?: WorldInfo[] };
        if (cancelled) return;
        const list = Array.isArray(payload.worlds) ? payload.worlds : [];
        setWorlds(list);
        setSelectedWorldId((previous) => {
          if (previous && list.some((world) => world.worldId === previous)) return previous;
          const wanted = queryWorldRef.current;
          return (wanted && list.some((world) => world.worldId === wanted) ? wanted : list[0]?.worldId) ?? null;
        });
        queryWorldRef.current = null;
        if (list.length === 0) setStatus("This host advertises no worlds");
      } catch (error) {
        if (cancelled) return;
        setWorlds([]);
        setSelectedWorldId(null);
        setStatus("Host unreachable");
        setConnectionError(error instanceof Error ? error.message : "Could not reach the host.");
      } finally {
        if (!cancelled) setLoadingWorlds(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hostUrl, refreshToken, queryReady]);

  // Join the selected shard through Colyseus and translate interest messages into One Game entities.
  useEffect(() => {
    if (!activeWorld || !playerPubkey) return;
    let cancelled = false;
    let room: ColyseusRoom | null = null;
    const playerEntities = new Map<string, number>();
    const plotEntities = new Map<string, { signature: string; ids: number[] }>();
    let selfEntity: number | null = null;
    let hasSelf = false;

    setPlayers([]);
    setPlots([]);
    setChatLog([]);
    setHudSelf(null);
    setCommandError(null);
    setStatus(`Joining ${activeWorld.name}…`);
    keysRef.current.clear();

    const setSelfPosition = (x: number, z: number) => {
      if (selfEntity === null) return;
      const transform = world.entity(selfEntity).get(Scene.Transform);
      transform.position.x = x;
      transform.position.z = z;
    };
    syncSelfRef.current = setSelfPosition;

    const despawnAll = () => {
      for (const id of playerEntities.values()) world.despawn(id);
      for (const plot of plotEntities.values()) for (const id of plot.ids) world.despawn(id);
      if (selfEntity !== null) world.despawn(selfEntity);
      playerEntities.clear();
      plotEntities.clear();
      selfEntity = null;
    };

    const applyInterest = (payload: InterestPayload) => {
      if (cancelled) return;
      setPlayers(payload.players ?? []);
      setPlots(payload.plots ?? []);
      setHudSelf(payload.self);
      if (selfEntity === null) {
        const mesh = Scene.mesh(Scene.geometry.box({ size: [0.8, 1.8, 0.8] }));
        selfEntity = world.spawn(
          Scene.Transform({ position: [payload.self.x, 0.9, payload.self.z] }),
          Scene.Model({ mesh, material: Scene.standard, color: Scene.color("#63c88e") }),
        );
      }
      if (!hasSelf) {
        localRef.current = { x: payload.self.x, z: payload.self.z };
        hasSelf = true;
      } else if (Math.hypot(payload.self.x - localRef.current.x, payload.self.z - localRef.current.z) > 3) {
        // Reconcile only when prediction has drifted clearly; small differences are client prediction.
        localRef.current = { x: payload.self.x, z: payload.self.z };
      }
      setSelfPosition(localRef.current.x, localRef.current.z);

      const seenPlayers = new Set<string>();
      for (const player of payload.players ?? []) {
        if (player.pubkey === playerPubkey) continue;
        seenPlayers.add(player.pubkey);
        let entity = playerEntities.get(player.pubkey);
        if (entity === undefined) {
          const mesh = Scene.mesh(Scene.geometry.box({ size: [0.8, 1.8, 0.8] }));
          entity = world.spawn(
            Scene.Transform({ position: [player.x, 0.9, player.z] }),
            Scene.Model({ mesh, material: Scene.standard, color: Scene.color("#f0b6ff") }),
          );
          playerEntities.set(player.pubkey, entity);
        } else {
          const transform = world.entity(entity).get(Scene.Transform);
          transform.position.x = player.x;
          transform.position.z = player.z;
        }
      }
      for (const [pubkey, entity] of playerEntities) {
        if (seenPlayers.has(pubkey)) continue;
        world.despawn(entity);
        playerEntities.delete(pubkey);
      }

      const seenPlots = new Set<string>();
      for (const plot of payload.plots ?? []) {
        seenPlots.add(plot.plotId);
        const signature = `${plot.owner ?? ""}|${plot.crop ? `${plot.crop.crop}:${plot.crop.watered}:${plot.crop.stage}` : ""}`;
        const existing = plotEntities.get(plot.plotId);
        if (existing?.signature === signature) continue;
        if (existing) for (const id of existing.ids) world.despawn(id);
        const ids: number[] = [];
        const base = Scene.mesh(Scene.geometry.box({ size: [plot.width, 0.18, plot.depth] }));
        ids.push(
          world.spawn(
            Scene.Transform({ position: [plot.x, 0.09, plot.z] }),
            Scene.Model({ mesh: base, material: Scene.standard, color: Scene.color(plot.owner ? "#7b5a35" : "#3c4656") }),
          ),
        );
        if (plot.owner) {
          const marker = Scene.mesh(Scene.geometry.box({ size: [0.25, 0.7, 0.25] }));
          ids.push(
            world.spawn(
              Scene.Transform({ position: [plot.x - plot.width / 2 + 0.3, 0.53, plot.z - plot.depth / 2 + 0.3] }),
              Scene.Model({ mesh: marker, material: Scene.standard, color: Scene.color("#f4d35e") }),
            ),
          );
        }
        if (plot.crop) {
          const stage = Math.max(0, Math.min(3, plot.crop.stage));
          const height = 0.3 + stage * 0.24;
          const crop = Scene.mesh(Scene.geometry.box({ size: [0.4, height, 0.4] }));
          ids.push(
            world.spawn(
              Scene.Transform({ position: [plot.x, 0.18 + height / 2, plot.z] }),
              Scene.Model({ mesh: crop, material: Scene.standard, color: Scene.color(stage >= 3 ? "#f4d35e" : "#68c27c") }),
            ),
          );
        }
        plotEntities.set(plot.plotId, { signature, ids });
      }
      for (const [plotId, plot] of plotEntities) {
        if (seenPlots.has(plotId)) continue;
        for (const id of plot.ids) world.despawn(id);
        plotEntities.delete(plotId);
      }
    };

    void (async () => {
      try {
        const client = new Client(hostUrl);
        room = await client.joinOrCreate(activeWorld.roomType, { playerPubkey, name: displayName });
        if (cancelled) {
          void room.leave();
          return;
        }
        roomRef.current = room;
        roomMetaRef.current = {
          worldId: activeWorld.worldId,
          shardId: activeWorld.shardId,
          rulesetHash: activeWorld.rulesetHash,
          playerPubkey,
        };
        room.onMessage("world:interest", (payload: InterestPayload) => applyInterest(payload));
        room.onMessage("world:event", (event: any) => {
          if (cancelled) return;
          const line = describeEvent(event);
          if (line) setChatLog((previous) => [...previous.slice(-19), line]);
        });
        room.onMessage("world:command-result", (result: any) => {
          if (cancelled) return;
          if (!result.ok) setCommandError(result.error || "The host refused that command.");
          else setCommandError(null);
        });
        room.onLeave(() => {
          if (cancelled) return;
          roomRef.current = null;
          roomMetaRef.current = null;
          setStatus("Disconnected from world");
        });
        setStatus(`Connected · ${activeWorld.name}`);
      } catch (error) {
        if (cancelled) return;
        setStatus(`Could not join: ${error instanceof Error ? error.message : "unknown error"}`);
        setConnectionError(error instanceof Error ? error.message : "Could not join the world.");
      }
    })();

    return () => {
      cancelled = true;
      keysRef.current.clear();
      syncSelfRef.current = null;
      roomMetaRef.current = null;
      roomRef.current = null;
      const joined = room;
      room = null;
      if (joined) void joined.leave();
      despawnAll();
    };
  }, [activeWorld?.roomType, activeWorld?.worldId, activeWorld?.shardId, activeWorld?.rulesetHash, hostUrl, playerPubkey, world, displayName]);

  // Movement keys. Ignore typing in inputs so chat does not walk the avatar; clear on blur/hidden tab to avoid stuck keys.
  useEffect(() => {
    const isTyping = (target: EventTarget | null): boolean =>
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
    const down = (event: KeyboardEvent) => {
      if (!["KeyW", "KeyA", "KeyS", "KeyD"].includes(event.code) || isTyping(event.target)) return;
      event.preventDefault();
      keysRef.current.add(event.code);
    };
    const up = (event: KeyboardEvent) => keysRef.current.delete(event.code);
    const clear = () => keysRef.current.clear();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", clear);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
      document.removeEventListener("visibilitychange", clear);
    };
  }, []);

  // Send movement intentions at 10 Hz. The server clamps bounds and step speed and owns the accepted position.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const room = roomRef.current;
      const meta = roomMetaRef.current;
      if (!room || !meta || keysRef.current.size === 0) return;
      if (room.connection && room.connection.isOpen === false) return;
      const forward = (keysRef.current.has("KeyW") ? 1 : 0) - (keysRef.current.has("KeyS") ? 1 : 0);
      const right = (keysRef.current.has("KeyD") ? 1 : 0) - (keysRef.current.has("KeyA") ? 1 : 0);
      if (forward === 0 && right === 0) return;
      const length = Math.hypot(forward, right);
      const step = PLAYER_SPEED * 0.1;
      const x = Math.max(-INTEREST_BOUNDS, Math.min(INTEREST_BOUNDS, localRef.current.x + (right / length) * step));
      const z = Math.max(-INTEREST_BOUNDS, Math.min(INTEREST_BOUNDS, localRef.current.z + (forward / length) * step));
      localRef.current = { x, z };
      syncSelfRef.current?.(x, z);
      room.send("world:command", {
        protocolVersion: PROTOCOL_VERSION,
        commandId: newCommandId(),
        playerPubkey: meta.playerPubkey,
        worldId: meta.worldId,
        shardId: meta.shardId,
        rulesetHash: meta.rulesetHash,
        type: "move",
        payload: { x: Math.round(x * 1000) / 1000, z: Math.round(z * 1000) / 1000 },
        issuedAt: Math.floor(Date.now() / 1000),
      });
    }, 100);
    return () => window.clearInterval(timer);
  }, []);

  const sendAction = (type: string, payload: Record<string, unknown>) => {
    const room = roomRef.current;
    const meta = roomMetaRef.current;
    if (!room || !meta) {
      setCommandError("Join a world before sending commands.");
      return;
    }
    room.send("world:command", {
      protocolVersion: PROTOCOL_VERSION,
      commandId: newCommandId(),
      playerPubkey: meta.playerPubkey,
      worldId: meta.worldId,
      shardId: meta.shardId,
      rulesetHash: meta.rulesetHash,
      type,
      payload,
      issuedAt: Math.floor(Date.now() / 1000),
    });
  };

  const handleConnect = () => {
    const normalized = hostInput.trim().replace(/\/+$/, "") || DEFAULT_HOST;
    setHostInput(normalized);
    setHostUrl(normalized);
    setRefreshToken((value) => value + 1);
  };

  const handleChat = (event: { preventDefault(): void }) => {
    event.preventDefault();
    const text = chatText.trim();
    if (!text) return;
    sendAction("chat", { text });
    setChatText("");
  };

  return (
    <main className="relative min-h-dvh overflow-x-hidden bg-night" data-testid="one-game-world-lab">
      <Scene.View
        cameras={camera}
        onError={(error) => setViewError(error.message)}
        quality={Scene.quality.medium}
        style={{ position: "fixed", inset: 0 }}
        world={world}
      />
      <div className="pointer-events-none fixed inset-0 bg-gradient-to-b from-black/70 via-transparent to-black/70" />
      <div className="relative z-10 mx-auto flex min-h-dvh max-w-xl flex-col gap-3 p-4 pb-24">
        <div className="flex items-center justify-between gap-2">
          <Link className="btn btn-ghost btn-sm text-ink" href="/play">
            ← Play
          </Link>
          <div className="flex items-center gap-2">
            <Link className="btn btn-ghost btn-sm text-ink" href="/lab/one-game">
              FPS lab
            </Link>
            <span className="rounded-full bg-white/10 px-3 py-1 text-2xs font-semibold tracking-wide text-mint-ink uppercase">
              one/game × world-rooms
            </span>
          </div>
        </div>

        <section className="glass rounded-2xl p-4">
          <h1 className="headline text-3xl">One Game world lab</h1>
          <p className="mt-1 text-sm text-muted">
            A world-agnostic reference client for the Creaton game-framework protocol. The host owns players, claims and
            crops; this page only renders the entities in interest range and sends commands.
          </p>
          <p className="mt-2 font-mono text-xs text-mint-ink" data-testid="world-lab-status">
            {status}
          </p>
          {connectionError ? <p className="mt-1 text-xs text-danger">{connectionError}</p> : null}
          {viewError ? (
            <p className="mt-1 text-xs text-warn" data-testid="world-lab-view-error">
              WebGPU could not start: {viewError}. The HUD still works; try Chrome, Edge or Safari with WebGPU.
            </p>
          ) : null}
          {commandError ? (
            <p className="mt-1 text-xs text-warn" data-testid="world-lab-command-error">
              {commandError}
            </p>
          ) : null}
        </section>

        <section className="glass rounded-2xl p-4">
          <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); handleConnect(); }}>
            <label className="min-w-48 flex-1 text-xs font-semibold text-muted" htmlFor="world-lab-host">
              World host
              <input
                className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-xs text-ink"
                data-testid="world-lab-host-input"
                id="world-lab-host"
                onChange={(event) => setHostInput(event.target.value)}
                spellCheck={false}
                value={hostInput}
              />
            </label>
            <button className="btn btn-secondary btn-sm" data-testid="world-lab-connect" disabled={loadingWorlds} type="submit">
              {loadingWorlds ? "Connecting…" : "Connect"}
            </button>
          </form>
          <div className="mt-3 flex flex-wrap gap-2" data-testid="world-lab-worlds">
            {worlds.map((worldInfo) => (
              <button
                aria-pressed={worldInfo.worldId === selectedWorldId}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                  worldInfo.worldId === selectedWorldId ? "bg-mint-ink text-night" : "bg-white/10 text-ink"
                }`}
                data-testid={`world-tab-${worldInfo.worldId}`}
                key={worldInfo.worldId}
                onClick={() => setSelectedWorldId(worldInfo.worldId)}
                type="button"
              >
                {worldInfo.name} · {worldInfo.kind}
              </button>
            ))}
            {worlds.length === 0 ? <span className="text-xs text-muted">No worlds loaded.</span> : null}
          </div>
        </section>

        <div className="grid gap-3 sm:grid-cols-2">
          <section className="glass rounded-2xl p-4">
            <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">Players in range</h2>
            <ul className="mt-2 flex flex-col gap-1.5 text-xs" data-testid="world-lab-players">
              <li className="flex items-center justify-between gap-3" data-testid="world-lab-self-row">
                <span className="truncate font-semibold">{displayName} (you)</span>
                <span className="font-mono text-muted" data-testid="world-lab-self-pos">
                  {hudSelf ? `${hudSelf.x.toFixed(1)} / ${hudSelf.z.toFixed(1)}` : "—"}
                </span>
              </li>
              {players
                .filter((player) => player.pubkey !== playerPubkey)
                .map((player) => (
                  <li className="flex items-center justify-between gap-3" data-testid={`world-lab-player-${player.pubkey.slice(0, 8)}`} key={player.pubkey}>
                    <span className="truncate font-semibold">{player.name || shortKey(player.pubkey)}</span>
                    <span className="font-mono text-muted">
                      {player.x.toFixed(1)} / {player.z.toFixed(1)}
                    </span>
                  </li>
                ))}
            </ul>
            {players.length === 0 && activeWorld ? <p className="mt-2 text-xs text-muted">No one else in range.</p> : null}
          </section>

          <section className="glass rounded-2xl p-4">
            <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">
              {activeWorld?.kind === "garden" ? "Plots in range" : "World features"}
            </h2>
            {activeWorld?.kind === "garden" ? (
              <ul className="mt-2 flex flex-col gap-1.5 text-xs" data-testid="world-lab-plots">
                {plots.map((plot) => (
                  <li className="flex items-center justify-between gap-3" data-testid={`world-lab-plot-${plot.plotId}`} key={plot.plotId}>
                    <button
                      className={`flex w-full items-center justify-between gap-3 rounded-lg px-1 py-0.5 text-left ${
                        selectedPlot?.plotId === plot.plotId ? "bg-white/10" : ""
                      }`}
                      data-testid={`world-lab-plot-button-${plot.plotId}`}
                      onClick={() => setSelectedPlotId(plot.plotId)}
                      type="button"
                    >
                      <span className="font-semibold">{plot.plotId}</span>
                      <span className="text-right text-muted">
                        {plot.owner ? shortKey(plot.owner) : "unclaimed"}
                        {plot.crop ? ` · ${plot.crop.crop} stage ${plot.crop.stage}` : ""}
                      </span>
                    </button>
                  </li>
                ))}
                {plots.length === 0 ? <li className="text-muted">No plots in range.</li> : null}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-muted">
                This world has no claims module. Presence, chat, emotes and portals use the same protocol as the Garden
                sandbox.
              </p>
            )}
          </section>
        </div>

        {activeWorld?.kind === "garden" ? (
          <section className="glass rounded-2xl p-4" data-testid="world-lab-garden-actions">
            <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">Claims &amp; garden actions</h2>
            <p className="mt-1 text-xs text-muted">
              Target plot: <span className="font-mono text-ink">{selectedPlot?.plotId ?? "none in range"}</span>. Claims and
              crops are an optional Garden module; the Plaza has none of these commands.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                className="btn btn-secondary btn-sm"
                data-testid="world-lab-claim"
                disabled={!selectedPlot}
                onClick={() => selectedPlot && sendAction("claim", { plotId: selectedPlot.plotId })}
                type="button"
              >
                Claim plot
              </button>
              <button
                className="btn btn-ghost btn-sm text-ink"
                data-testid="world-lab-plant"
                disabled={!selectedPlot}
                onClick={() => selectedPlot && sendAction("plant", { plotId: selectedPlot.plotId, crop: "turnip" })}
                type="button"
              >
                Plant turnip
              </button>
              <button
                className="btn btn-ghost btn-sm text-ink"
                data-testid="world-lab-water"
                disabled={!selectedPlot}
                onClick={() => selectedPlot && sendAction("water", { plotId: selectedPlot.plotId })}
                type="button"
              >
                Water
              </button>
              <button
                className="btn btn-ghost btn-sm text-ink"
                data-testid="world-lab-harvest"
                disabled={!selectedPlot}
                onClick={() => selectedPlot && sendAction("harvest", { plotId: selectedPlot.plotId })}
                type="button"
              >
                Harvest
              </button>
            </div>
          </section>
        ) : null}

        <section className="glass rounded-2xl p-4">
          <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">Move, talk, emote</h2>
          <p className="mt-1 text-xs text-muted">
            WASD moves with server-authoritative step and bounds checks. Drag to orbit. Chat and emotes broadcast through
            Colyseus; the server never accepts final state from the client.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {["wave", "sparkle", "dance", "heart"].map((emote) => (
              <button className="btn btn-ghost btn-sm text-ink" disabled={!activeWorld} key={emote} onClick={() => sendAction("emote", { emote })} type="button">
                {emote}
              </button>
            ))}
          </div>
          <div className="mt-3 max-h-40 overflow-y-auto rounded-lg border border-white/10 bg-black/25 p-2 text-xs" data-testid="world-lab-chat-log">
            {chatLog.length === 0 ? <p className="text-muted">Chat and world events appear here.</p> : null}
            {chatLog.map((line) => (
              <p className="py-0.5" key={line.id}>
                <span className="font-semibold text-mint-ink">{line.who}</span>{" "}
                {line.kind === "emote" ? "sent " : ""}
                {line.text}
              </p>
            ))}
          </div>
          <form className="mt-2 flex gap-2" onSubmit={handleChat}>
            <label className="sr-only" htmlFor="world-lab-chat">
              Chat message
            </label>
            <input
              className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-ink"
              data-testid="world-lab-chat-input"
              id="world-lab-chat"
              maxLength={240}
              onChange={(event) => setChatText(event.target.value)}
              placeholder="Say something to the world"
              value={chatText}
            />
            <button className="btn btn-secondary btn-sm" data-testid="world-lab-chat-send" disabled={!activeWorld || !chatText.trim()} type="submit">
              Send
            </button>
          </form>
        </section>
      </div>
    </main>
  );
}
