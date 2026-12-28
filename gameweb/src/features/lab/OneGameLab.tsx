import { Client } from "@colyseus/sdk";
import { Scene, World } from "one/game";
import { Link } from "one";
import { useEffect, useRef, useState } from "react";
import { nameOf, useProfiles } from "../../lib/profiles";
import { useAccount } from "../../lib/account";
import { useGameMatch } from "../rooms/use-game-match";
import { createGameRoom } from "../rooms/room-service";

/** Published Creaton FPS package. Its Colyseus room is the same one the Godot client joins. */
const PACKAGE_ID = "39698120881fe9fd5307c27f525aa8e7ac1ac3997dcb69117709d6aab06c887b";

interface PlayerView {
  name: string;
  x: number;
  y: number;
  z: number;
  alive: boolean;
}

function LabHud({ state }: { state: Record<string, PlayerView> }) {
  return (
    <>
      {Object.entries(state).map(([id, player]) => (
        <li key={id} className="flex items-center justify-between gap-4 text-xs">
          <span className="truncate font-semibold">{player.name || id.slice(0, 6)}</span>
          <span className="font-mono text-muted">
            {player.x.toFixed(1)} / {player.y.toFixed(1)} / {player.z.toFixed(1)}
          </span>
        </li>
      ))}
    </>
  );
}

/**
 * one/game lab: an ECS 3D scene fed by the same authoritative Colyseus FPS room the Godot client uses.
 * The server still owns movement and combat; this client only reads the schema and sends the input message.
 */
export function OneGameLab() {
  const { pubkey } = useAccount();
  const profiles = useProfiles(pubkey ? [pubkey] : []).data;
  const name = pubkey ? nameOf(profiles, pubkey) : "One Game Lab";
  const [roomKey, setRoomKey] = useState<string | null>(null);
  const match = useGameMatch(
    roomKey ?? "",
    PACKAGE_ID,
    name,
    pubkey ?? undefined,
    roomKey !== null,
  );
  const [status, setStatus] = useState("Preparing room…");
  const [viewError, setViewError] = useState<string | null>(null);
  const [players, setPlayers] = useState<Record<string, PlayerView>>({});
  const roomRef = useRef<any>(null);
  const seq = useRef(0);
  const keys = useRef(new Set<string>());
  const jumpQueued = useRef(false);

  // A match must attach to a live lobby room; /rooms creates it, then /matches attaches the game host.
  useEffect(() => {
    let cancelled = false;
    void createGameRoom(PACKAGE_ID)
      .then((id) => {
        if (!cancelled) setRoomKey(id);
      })
      .catch((error) => {
        if (!cancelled) {
          setStatus(error instanceof Error ? error.message : "The room could not be opened.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const [{ world, camera }] = useState(() => {
    const world = World.create();
    world.use(Scene.defaults());
    const camera = world.spawn(
      Scene.Transform(Scene.lookAt([10, 8, 12], [0, 1, 0])),
      Scene.PerspectiveCamera({ fov: 0.8 }),
    );
    world.use(Scene.orbitControls(camera, { target: [0, 1, 0] }));
    world.spawn(
      Scene.Transform({ rotation: Scene.aim([-0.6, -1, 0.4]) }),
      Scene.DirectionalLight({ illuminance: 70_000 }),
    );
    world.spawn(Scene.Volume(), Scene.Sky(), Scene.Ambient(), Scene.Tonemap());
    const ground = Scene.mesh(Scene.geometry.box({ size: [28, 0.3, 28] }));
    world.spawn(
      Scene.Transform({ position: [0, -0.15, 0] }),
      Scene.Model({ mesh: ground, material: Scene.standard, color: Scene.color("#1d1233") }),
    );
    const block = Scene.mesh(Scene.geometry.box({ size: [2.5, 2.2, 0.9] }));
    for (const [x, z] of [
      [-1.92, -6.9],
      [6.08, 6.6],
      [-5.5, 4],
      [11.5, -5.5],
    ]) {
      world.spawn(
        Scene.Transform({ position: [x, 1.1, z] }),
        Scene.Model({ mesh: block, material: Scene.standard, color: Scene.color("#4d2d75") }),
      );
    }
    return { world, camera };
  });

  // Join the authoritative Colyseus room after the matchmaker returns a signed ticket.
  useEffect(() => {
    const current = match.match;
    if (!current) return;
    let cancelled = false;
    let room: any = null;
    const entities = new Map<string, number>();
    setStatus("Joining Colyseus room…");
    void (async () => {
      try {
        const client = new Client(current.endpoint);
        client.http.authToken = current.ticket;
        room = await client.joinById(current.roomId);
        if (cancelled) {
          void room.leave();
          return;
        }
        roomRef.current = room;
        setStatus(`Connected · room ${current.roomId}`);
        const sync = (state: any) => {
          const snapshot: Record<string, PlayerView> = {};
          for (const [sessionId, player] of state.players ?? []) {
            snapshot[sessionId] = {
              name: player.name ?? "Player",
              x: player.x ?? 0,
              y: player.y ?? 0,
              z: player.z ?? 0,
              alive: player.alive !== false,
            };
            let entity = entities.get(sessionId);
            if (entity === undefined) {
              const box = Scene.mesh(Scene.geometry.box({ size: [0.8, 1.8, 0.8] }));
              entity = world.spawn(
                Scene.Transform({ position: [player.x ?? 0, (player.y ?? 0) + 0.9, player.z ?? 0] }),
                Scene.Model({
                  mesh: box,
                  material: Scene.standard,
                  color: Scene.color(sessionId === room.sessionId ? "#63c88e" : "#f0b6ff"),
                }),
              );
              entities.set(sessionId, entity);
            } else {
              const transform = world.entity(entity).get(Scene.Transform);
              transform.position.x = player.x ?? 0;
              transform.position.y = (player.y ?? 0) + 0.9;
              transform.position.z = player.z ?? 0;
            }
          }
          for (const [sessionId, entity] of entities) {
            if (snapshot[sessionId]) continue;
            world.despawn(entity);
            entities.delete(sessionId);
          }
          setPlayers(snapshot);
        };
        sync(room.state);
        room.onStateChange(sync);
        room.onLeave(() => {
          if (!cancelled) {
            setStatus("Left the room");
            roomRef.current = null;
          }
        });
      } catch (error) {
        if (!cancelled) {
          setStatus(`Could not join: ${error instanceof Error ? error.message : "unknown error"}`);
        }
      }
    })();
    return () => {
      cancelled = true;
      for (const entity of entities.values()) world.despawn(entity);
      entities.clear();
      const joined = room;
      room = null;
      roomRef.current = null;
      if (joined) void joined.leave();
    };
  }, [match.match?.endpoint, match.match?.roomId, match.match?.ticket, world]);

  // Keyboard state + a 60 Hz input sender, matching the Godot client's `input` message.
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (["KeyW", "KeyA", "KeyS", "KeyD", "Space"].includes(event.code)) {
        if (event.target instanceof HTMLElement && /INPUT|TEXTAREA/.test(event.target.tagName)) return;
        event.preventDefault();
        keys.current.add(event.code);
        if (event.code === "Space" && !event.repeat) jumpQueued.current = true;
      }
    };
    const up = (event: KeyboardEvent) => keys.current.delete(event.code);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    const timer = window.setInterval(() => {
      const room = roomRef.current;
      if (!room || room.connection?.isOpen === false) return;
      const forward = (keys.current.has("KeyW") ? 1 : 0) - (keys.current.has("KeyS") ? 1 : 0);
      const right = (keys.current.has("KeyD") ? 1 : 0) - (keys.current.has("KeyA") ? 1 : 0);
      seq.current += 1;
      room.send("input", {
        seq: seq.current,
        moveX: right,
        moveZ: forward,
        yaw: 0,
        jump: jumpQueued.current,
      });
      jumpQueued.current = false;
    }, 1000 / 60);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.clearInterval(timer);
    };
  }, []);

  return (
    <main className="relative min-h-dvh overflow-hidden bg-night" data-testid="one-game-lab">
      <Scene.View
        cameras={camera}
        onError={(error) => setViewError(error.message)}
        quality={Scene.quality.medium}
        style={{ position: "absolute", inset: 0 }}
        world={world}
      />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/70 via-transparent to-black/65" />
      <div className="relative z-10 mx-auto flex min-h-dvh max-w-lg flex-col gap-3 p-4 pb-24">
        <div className="flex items-center justify-between gap-2">
          <Link className="btn btn-ghost btn-sm text-ink" href="/play">
            ← Play
          </Link>
          <span className="rounded-full bg-white/10 px-3 py-1 text-2xs font-semibold tracking-wide text-mint-ink uppercase">
            one/game × Colyseus
          </span>
        </div>
        <section className="glass rounded-2xl p-4">
          <h1 className="headline text-3xl">One Game lab</h1>
          <p className="mt-1 text-sm text-muted">
            A one/game WebGPU scene reading the same authoritative room as the Godot FPS. The server owns movement,
            health and scoring; this is only the new client.
          </p>
          <p className="mt-2 font-mono text-xs text-mint-ink" data-testid="one-game-status">
            {status}
          </p>
          {match.error ? <p className="mt-1 text-xs text-danger">{match.error}</p> : null}
          {viewError ? (
            <p className="mt-1 text-xs text-warn" data-testid="one-game-view-error">
              WebGPU could not start: {viewError}. Try Chrome, Edge or Safari with WebGPU.
            </p>
          ) : null}
        </section>
        <section className="glass rounded-2xl p-4">
          <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">Players in this room</h2>
          <ul className="mt-2 flex flex-col gap-1.5">
            <LabHud state={players} />
          </ul>
          {Object.keys(players).length === 0 ? <p className="mt-2 text-xs text-muted">Waiting for state…</p> : null}
        </section>
        <section className="glass rounded-2xl p-4 text-sm">
          <p className="font-semibold">Move in the shared room</p>
          <p className="mt-1 text-xs text-muted">WASD moves your server-authoritative player. Space jumps. Drag to orbit the camera.</p>
        </section>
      </div>
    </main>
  );
}
