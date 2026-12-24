import { readFailureWords } from "@creaton/core/client/readable-error.ts";
import { NO_GAME_HEART, NO_PLAY_STATS } from "@creaton/core/project/game.ts";
import { Link, useNavigate } from "@tanstack/react-router";
import { Users } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { BackHeader } from "../../app/BackHeader";
import { useAccount } from "../../lib/account";
import { useFollowPerson, useFollows } from "../../lib/follows";
import { nameOf, pictureOf, useProfiles } from "../../lib/profiles";
import { useRequireAccount } from "../../lib/use-require-account";
import { Avatar } from "../../ui/avatar";
import { Button, ButtonLink } from "../../ui/button";
import { Card } from "../../ui/card";
import { EmptyState } from "../../ui/empty-state";
import { useToast } from "../../ui/toast";
import { track } from "../../lib/analytics";
import { RetryAction } from "../account/RetryAction";
import { useGameHosts } from "../hosting/use-game-hosts";
import { createGameRoom, roomServiceBase } from "../rooms/room-service";
import { projectRef, type Project } from "../project/project-record";
import { useProject } from "../project/use-project";
import { GameCard } from "./GameCard";
import { GamePlayer } from "./GamePlayer";
import { GameItemShelf } from "./GameItemShelf";
import { GameTokenSale } from "./GameTokenSale";
import { GameItemRegistration } from "./GameItemRegistration";
import { CreatorEarnings } from "./CreatorEarnings";
import { GameClips } from "./GameClips";
import { GameTalk } from "./GameTalk";
import { HeartGame } from "./HeartGame";
import { playsWords } from "./game-words";
import { ReportGame } from "./ReportGame";
import { useGameBoard } from "./use-games";

function GameSkeleton({ title }: { title: string }) {
  return (
    <main className="screen mx-auto flex max-w-lg flex-col gap-4">
      <BackHeader title={title} />
      <Card className="aspect-[4/3] animate-pulse" />
      <Card className="h-24 animate-pulse" />
    </main>
  );
}

/** One game: the player, what it is, who made it, the heart and the talk. */
export function GamePage({ gameRef }: { gameRef: string }) {
  const read = useProject(gameRef);
  if (read.isPending) return <GameSkeleton title="Game" />;
  if (read.isError || !read.data) {
    return (
      <main
        className="screen mx-auto flex max-w-lg flex-col gap-4"
        data-testid="game-page"
      >
        <BackHeader title="Game" />
        <EmptyState
          action={
            read.isError ? (
              <RetryAction
                error={read.error}
                onRetry={() => void read.refetch()}
              />
            ) : null
          }
          testId="game-missing"
          title={
            read.isError
              ? "This game could not be read"
              : "This game is not here"
          }
        >
          {read.isError
            ? readFailureWords(read.error).text
            : "The link may be wrong, or its maker took the project down."}
        </EmptyState>
      </main>
    );
  }
  if (!read.data.game) {
    return (
      <main
        className="screen mx-auto flex max-w-lg flex-col gap-4"
        data-testid="game-page"
      >
        <BackHeader title="Game" />
        <EmptyState
          action={
            <ButtonLink
              params={{ ref: projectRef(read.data) }}
              to="/p/$ref"
              variant="secondary"
            >
              Open the project
            </ButtonLink>
          }
          icon={<span aria-hidden="true">🎮</span>}
          testId="game-not-playable"
          title="Nothing to play yet"
        >
          This project has no play link. Its page has everything it has said so
          far.
        </EmptyState>
      </main>
    );
  }
  return <GameView key={read.data.coordinate} project={read.data} />;
}

function GameView({ project }: { project: Project }) {
  const game = project.game;
  useEffect(() => {
    track("game_open", { game: project.coordinate });
  }, [project.coordinate]);
  const { pubkey } = useAccount();
  const board = useGameBoard();
  const follows = useFollows().data;
  const follow = useFollowPerson();
  const requireAccount = useRequireAccount();
  const toast = useToast();
  const navigate = useNavigate();
  const roomsOn = roomServiceBase() !== null;
  const hostChoices = useGameHosts(game?.package).data ?? [];
  const [openingRoom, setOpeningRoom] = useState(false);
  const stats = board.stats.data?.get(project.coordinate) ?? NO_PLAY_STATS;
  const heart = board.hearts.data?.get(project.coordinate) ?? NO_GAME_HEART;
  const more = useMemo(() => {
    const others = board.games.filter(
      (other) => other.coordinate !== project.coordinate,
    );
    const related = others.filter(
      (other) =>
        other.author === project.author ||
        other.topics.some((topic) => project.topics.includes(topic)),
    );
    const rest = others.filter((other) => !related.includes(other));
    return [...related, ...rest].slice(0, 4);
  }, [board.games, project]);
  const profiles = useProfiles([
    project.author,
    ...more.map((other) => other.author),
  ]).data;
  if (!game) return null;
  const openRoom = (hostId?: string) =>
    requireAccount(() => {
      setOpeningRoom(true);
      void (async () => {
        try {
          const id = await createGameRoom(project.coordinate);
          void navigate({
            to: "/room/$id",
            params: { id },
            search: hostId
              ? { g: projectRef(project), host: hostId }
              : { g: projectRef(project) },
          });
        } catch (error) {
          setOpeningRoom(false);
          toast(
            error instanceof Error
              ? error.message
              : "The room could not be opened. Try again.",
            "problem",
          );
        }
      })();
    });
  const following = follows?.people.has(project.author) ?? false;
  const self = pubkey === project.author;
  const founderName = nameOf(profiles, project.author);
  const host = (() => {
    try {
      return new URL(game.url).host;
    } catch {
      return "";
    }
  })();

  return (
    <main
      className="screen mx-auto flex max-w-lg flex-col gap-5"
      data-testid="game-page"
    >
      <BackHeader heading={false} title="Game" />
      <GamePlayer playingNow={stats.playing} project={project} />

      <section className="flex flex-col gap-2">
        <h1 className="headline text-4xl" data-testid="game-name">
          {project.name}
        </h1>
        {project.pitch ? <p className="text-muted">{project.pitch}</p> : null}
        <div className="flex items-center justify-between gap-3 pt-1">
          <Link
            className="flex min-w-0 items-center gap-2 rounded-full text-sm font-semibold hover:underline"
            params={{ pubkey: project.author }}
            to="/u/$pubkey"
          >
            <Avatar
              name={founderName}
              picture={pictureOf(profiles, project.author)}
              pubkey={project.author}
              size="sm"
            />
            <span className="truncate">{founderName}</span>
          </Link>
          {self ? null : (
            <Button
              aria-pressed={following}
              data-testid="game-follow"
              disabled={follow.isPending}
              onClick={() =>
                requireAccount(() =>
                  follow.mutate(
                    { pubkey: project.author, follow: !following },
                    {
                      onError: (error) => toast(error.message, "problem"),
                    },
                  ),
                )
              }
              size="sm"
              variant={following ? "secondary" : "primary"}
            >
              {following ? "Following" : "Follow"}
            </Button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1 text-sm text-muted">
          <p>{stats.plays > 0 ? playsWords(stats.plays) : "No plays yet"}</p>
          <span aria-hidden="true">·</span>
          <HeartGame heart={heart} project={project} />
        </div>
        <p className="text-xs text-muted">
          {game.mode === "multi" ? "Multiplayer" : "Solo"}
          {host ? ` · played on ${host}` : ""}
        </p>
        <p className="text-xs text-muted">
          Linked by its maker. It is not reviewed before it is shown.
        </p>
        {roomsOn ? (
          <Button
            block
            data-testid="game-room-open"
            disabled={openingRoom}
            onClick={() => openRoom()}
            variant="secondary"
          >
            <Users aria-hidden="true" size={18} />
            {openingRoom ? "Opening a room…" : "Play with a friend"}
          </Button>
        ) : null}
        {roomsOn && hostChoices.length > 0 ? (
          <Card className="flex flex-col gap-2 p-3" data-testid="game-hosts">
            <div>
              <h2 className="text-sm font-semibold">Hosts</h2>
              <p className="text-xs text-muted">
                Pick who runs your match. Official hosts are run by Creaton;
                unofficial hosts are community-run and not vetted.
              </p>
            </div>
            <ul className="flex flex-col gap-2">
              {hostChoices.map((choice) => (
                <li
                  className="flex items-center justify-between gap-2"
                  key={choice.id}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">
                      {choice.name}{" "}
                      <span
                        className={
                          choice.kind === "first-party"
                            ? "text-xs font-normal text-mint-ink"
                            : "text-xs font-normal text-warn"
                        }
                      >
                        {choice.kind === "first-party"
                          ? "Official"
                          : "Unofficial"}
                      </span>
                    </p>
                    <p className="text-2xs text-muted">
                      {choice.region || "region unknown"} ·{" "}
                      {choice.activeMatches}/{choice.capacity} rooms in use
                      {choice.offerSigned ? " · signed offer" : ""}
                      {choice.vouches
                        ? ` · ${choice.vouches} ${choice.vouches === 1 ? "vouch" : "vouches"}${choice.trustedVouches ? ` (${choice.trustedVouches} trusted)` : ""}`
                        : ""}
                    </p>
                  </div>
                  <Button
                    data-testid={`game-host-${choice.id}`}
                    disabled={openingRoom || !choice.online}
                    onClick={() => openRoom(choice.id)}
                    size="sm"
                    variant="secondary"
                  >
                    {choice.online ? "Play here" : "Offline"}
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
        {project.topics.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5" aria-label="Topics">
            {project.topics.slice(0, 5).map((topic) => (
              <li key={topic}>
                <Link
                  className="inline-block rounded-full border border-white/15 px-2.5 py-0.5 text-xs text-muted hover:text-ink"
                  params={{ tag: topic }}
                  to="/tag/$tag"
                >
                  #{topic}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        <ReportGame project={project} />
      </section>

      {game.controls ? (
        <Card className="flex flex-col gap-1" data-testid="game-controls">
          <h2 className="text-sm font-semibold">How to play</h2>
          <p className="text-sm text-muted">{game.controls}</p>
        </Card>
      ) : null}

      <GameTokenSale packageId={game.package} />

      <GameItemRegistration packageId={game.package} />

      <CreatorEarnings packageId={game.package} />

      <GameItemShelf packageId={game.package} />

      <GameClips project={project} />

      <GameTalk project={project} />

      {more.length > 0 ? (
        <section className="flex flex-col gap-3" data-testid="game-more">
          <h2 className="headline text-xl">More to play</h2>
          <ul className="grid grid-cols-2 gap-3">
            {more.map((other) => (
              <li key={other.coordinate}>
                <GameCard
                  hearts={board.hearts.data?.get(other.coordinate)}
                  profiles={profiles}
                  project={other}
                  stats={board.stats.data?.get(other.coordinate)}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
