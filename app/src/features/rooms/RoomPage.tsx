import { useAccount } from "../../lib/account";
import { nameOf, useProfiles } from "../../lib/profiles";
import { BackHeader } from "../../app/BackHeader";
import { Copy, Send, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Avatar } from "../../ui/avatar";
import { Button, ButtonLink } from "../../ui/button";
import { Card } from "../../ui/card";
import { EmptyState } from "../../ui/empty-state";
import { useProject } from "../project/use-project";
import { GameBanner } from "../games/GameBanner";
import { roomServiceBase } from "./room-service";
import { RoomGame } from "./RoomGame";
import { useGameRoom } from "./use-room";
import { useGameMatch } from "./use-game-match";

function playerName(name: string | null): string {
  return name && name.trim() !== "" ? name : "Someone";
}

/**
 * A lobby for playing a game with friends: the invite link, who is here, the host, and a short chat. The browser keeps
 * the Colyseus connection and bridges its state and messages to the game; messages are live only and are not stored.
 */
export function RoomPage({
  roomId,
  gameRef,
  hostId,
}: {
  roomId: string;
  gameRef?: string;
  hostId?: string;
}) {
  const { pubkey } = useAccount();
  const profiles = useProfiles(pubkey ? [pubkey] : []).data;
  const name = pubkey ? nameOf(profiles, pubkey) : "Guest";
  const projectRead = useProject(gameRef ?? "");
  const project = gameRef ? (projectRead.data ?? null) : null;
  const frameRef = useRef<HTMLIFrameElement>(null);
  const gameOrigin = useMemo(() => {
    if (!project?.game) return "";
    try {
      return new URL(project.game.url).origin;
    } catch {
      return "";
    }
  }, [project]);
  const forwardToGame = useCallback(
    (message: Record<string, unknown>) => {
      const frame = frameRef.current;
      if (!frame?.contentWindow || !gameOrigin || message.type !== "msg") {
        return;
      }
      frame.contentWindow.postMessage(
        {
          source: "creaton-room",
          type: "msg",
          from: message.from,
          data: message.data,
        },
        gameOrigin,
      );
    },
    [gameOrigin],
  );
  const room = useGameRoom(roomId, name, forwardToGame);
  const packageId = project?.game?.package;
  const match = useGameMatch(
    roomId,
    packageId,
    name,
    pubkey ?? undefined,
    room.status === "open" || room.status === "reconnecting",
    hostId,
  );
  const gameReady =
    !packageId || (match.resolved && (!match.needed || match.match !== null));
  const vouchHost = async () => {
    const current = match.match;
    const rooms = roomServiceBase();
    if (!current?.hostId || !current.ticket || !rooms || vouch === "sending") {
      return;
    }
    setVouch("sending");
    try {
      const reply = await fetch(
        `${rooms}/hosts/${encodeURIComponent(current.hostId)}/vouches`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ticket: current.ticket }),
        },
      );
      if (!reply.ok) throw new Error("vouch failed");
      const body = (await reply.json()) as {
        vouches?: number;
        trustedVouches?: number;
      };
      setVouchCount({
        vouches: body.vouches ?? 0,
        trustedVouches: body.trustedVouches ?? 0,
      });
      setVouch("done");
    } catch {
      setVouch("error");
    }
  };
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const [sendProblem, setSendProblem] = useState(false);
  const [vouch, setVouch] = useState<"idle" | "sending" | "done" | "error">(
    "idle",
  );
  const [vouchCount, setVouchCount] = useState<{
    vouches: number;
    trustedVouches: number;
  } | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const inviteUrl = useMemo(() => {
    if (typeof window === "undefined") return "";
    const url = new URL(window.location.href);
    url.hash = "";
    return url.toString();
  }, []);

  useEffect(() => {
    if (logRef.current && room.chat.length > 0) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [room.chat.length]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_000);
    } catch {
      setCopied(false);
    }
  };

  const send = () => {
    if (room.sendChat(text)) {
      setText("");
      setSendProblem(false);
    } else {
      setSendProblem(true);
    }
  };

  const title = project?.name ?? "Game room";
  return (
    <main
      className="screen mx-auto flex max-w-lg flex-col gap-5"
      data-testid="room-page"
    >
      <BackHeader heading={false} title="Room" />
      <div className="flex flex-col gap-1">
        <h1 className="headline text-4xl">{title}</h1>
        <p className="text-muted">
          {project?.game
            ? "Play it together. Send a friend the link below."
            : "A room for playing together."}
        </p>
      </div>

      {!roomServiceBase() ? (
        <EmptyState
          icon={<Users size={28} />}
          testId="room-off"
          title="Rooms are not switched on for this server yet"
        >
          There is nothing to join here right now.
        </EmptyState>
      ) : (
        <>
          <Card className="flex flex-col gap-2" data-testid="room-invite">
            <label className="text-sm font-semibold" htmlFor="room-invite-link">
              Invite a friend
            </label>
            <div className="flex gap-2">
              <input
                aria-label="Invite link"
                className="field glass min-w-0 flex-1"
                id="room-invite-link"
                onFocus={(event) => event.currentTarget.select()}
                readOnly
                value={inviteUrl}
              />
              <Button
                data-testid="room-copy"
                onClick={() => void copy()}
                size="sm"
                variant="secondary"
              >
                <Copy aria-hidden="true" size={16} />
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
            <p className="text-xs text-muted">
              {copied
                ? "The link is copied."
                : "Anyone with this link can join while the room is open."}
            </p>
          </Card>

          {room.status === "reconnecting" ? (
            <p
              className="text-sm text-muted"
              data-testid="room-reconnecting"
              role="status"
            >
              Connection lost. Reconnecting…
            </p>
          ) : null}

          {room.status === "open" || room.status === "reconnecting" ? (
            project?.game ? (
              gameReady ? (
                <RoomGame
                  frameRef={frameRef}
                  match={match.match ?? undefined}
                  project={project}
                  room={room}
                  roomId={roomId}
                />
              ) : match.error ? (
                <Card className="flex flex-col gap-2">
                  <p className="text-sm text-danger" role="alert">
                    {match.error}
                  </p>
                  <Button onClick={match.retry} size="sm" variant="secondary">
                    Try again
                  </Button>
                </Card>
              ) : (
                <Card className="flex flex-col gap-1 p-4">
                  <p className="text-sm font-semibold">Starting the match…</p>
                  <p className="text-xs text-muted">
                    Finding a match server for this game.
                  </p>
                </Card>
              )
            ) : null
          ) : null}

          {match.match?.hostId && room.status === "open" ? (
            <Card className="flex flex-col gap-2 p-3" data-testid="room-vouch">
              <p className="text-xs text-muted">
                Played here? Vouch for this host. One vouch per player per game;
                seeded or official-host players count as trusted.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  data-testid="room-vouch-host"
                  disabled={vouch === "sending" || vouch === "done"}
                  onClick={() => void vouchHost()}
                  size="sm"
                  variant="secondary"
                >
                  {vouch === "done"
                    ? "Vouched for this host"
                    : vouch === "sending"
                      ? "Sending…"
                      : "Vouch for this host"}
                </Button>
                {vouchCount ? (
                  <span className="text-xs text-muted">
                    {vouchCount.vouches}{" "}
                    {vouchCount.vouches === 1 ? "vouch" : "vouches"}
                    {vouchCount.trustedVouches > 0
                      ? ` · ${vouchCount.trustedVouches} trusted`
                      : ""}
                  </span>
                ) : null}
                {vouch === "error" ? (
                  <span className="text-xs text-danger">
                    Could not vouch just now. Try again.
                  </span>
                ) : null}
              </div>
            </Card>
          ) : null}

          {room.status === "connecting" ? (
            <Card className="h-24 animate-pulse" />
          ) : room.status === "off" ? (
            <EmptyState
              icon={<Users size={28} />}
              testId="room-off"
              title="Rooms are not switched on for this server yet"
            >
              There is nothing to join here right now.
            </EmptyState>
          ) : room.status === "closed" ? (
            <EmptyState
              icon={<Users size={28} />}
              testId="room-closed"
              title="This room has closed"
            >
              {room.problem ?? "Reload the page to try again."}
            </EmptyState>
          ) : (
            <>
              <section
                aria-labelledby="room-here"
                className="flex flex-col gap-2"
                data-testid="room-here"
              >
                <h2 className="headline text-xl" id="room-here">
                  Here now · {room.players.length}
                </h2>
                <ul className="flex flex-wrap gap-2">
                  {room.players.map((player) => (
                    <li
                      className="glass glass-text flex items-center gap-2 rounded-full py-1 pr-3 pl-1"
                      key={player.id}
                      data-testid="room-player"
                    >
                      <Avatar
                        name={playerName(player.name)}
                        pubkey={player.id}
                        size="sm"
                      />
                      <span className="text-sm font-semibold">
                        {playerName(player.name)}
                      </span>
                      {player.id === room.you ? (
                        <span className="text-xs text-mint-ink">You</span>
                      ) : null}
                      {player.id === room.host ? (
                        <span className="text-xs text-muted">Host</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>

              <section className="flex flex-col gap-2" data-testid="room-chat">
                <h2 className="headline text-xl">Talk in the room</h2>
                {room.chat.length === 0 ? (
                  <p className="text-sm text-muted">
                    Say hello. What is said here is not kept after the room
                    closes.
                  </p>
                ) : (
                  <div
                    aria-label="Room chat"
                    aria-live="polite"
                    className="plain flex max-h-64 flex-col gap-1.5 overflow-y-auto rounded-2xl p-3"
                    data-testid="room-chat-log"
                    ref={logRef}
                    role="log"
                  >
                    {room.chat.map((message) => {
                      const speaker =
                        message.from === room.you
                          ? "You"
                          : playerName(
                              room.players.find(
                                (player) => player.id === message.from,
                              )?.name ?? null,
                            );
                      return (
                        <p
                          className="break-words text-sm leading-relaxed"
                          key={message.key}
                        >
                          <span className="font-semibold">{speaker}</span>
                          <span className="text-muted"> · </span>
                          <span>{message.text}</span>
                        </p>
                      );
                    })}
                  </div>
                )}
                <form
                  className="flex gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    send();
                  }}
                >
                  <input
                    aria-label="Message"
                    autoComplete="off"
                    className="field glass min-w-0 flex-1"
                    disabled={room.status !== "open"}
                    maxLength={500}
                    onChange={(event) => setText(event.target.value)}
                    placeholder="Say something"
                    value={text}
                  />
                  <Button
                    aria-label="Send"
                    data-testid="room-send"
                    disabled={text.trim() === "" || room.status !== "open"}
                    type="submit"
                  >
                    <Send aria-hidden="true" size={18} />
                  </Button>
                </form>
                {sendProblem ? (
                  <p className="text-sm text-danger" role="alert">
                    The message was not sent. Try again.
                  </p>
                ) : null}
                <p className="text-xs text-muted">
                  Messages are only here while the room is open. They are not
                  saved.
                </p>
              </section>
            </>
          )}

          {project?.game ? <GameBanner project={project} /> : null}
          {project && !project.game ? (
            <ButtonLink
              to="/p/$ref"
              params={{ ref: `${project.id}-${project.author.slice(0, 16)}` }}
              variant="secondary"
            >
              Open the project
            </ButtonLink>
          ) : null}
        </>
      )}
    </main>
  );
}
