import {
  NO_GAME_HEART,
  NO_PLAY_STATS,
  type GameHeart,
  type GamePlayStats,
} from "../../core/project/game.ts";
import { Link } from "../../../compat/tanstack-router.tsx";
import {
  ExternalLink,
  Gamepad2,
  Globe2,
  Heart,
  Pencil,
  Plus,
  Radio,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { BackHeader } from "../../app/BackHeader";
import { useAccount } from "../../lib/account";
import { nameOf, useProfiles } from "../../lib/profiles";
import { ButtonLink } from "../../ui/button";
import { Card } from "../../ui/card";
import { EmptyState } from "../../ui/empty-state";
import { GameArt } from "../games/GameArt";
import { compactCount, playsWords } from "../games/game-words";
import { useGameBoard } from "../games/use-games";
import { projectRef, type Project } from "../project/project-record";
import { useProjectsBy } from "../profile/use-own-projects";
import { roomServiceBase } from "../rooms/room-service";

interface HostRow {
  id: string;
  name: string;
  kind?: "first-party" | "community";
  packages: string[];
  online: boolean;
}

const NO_STATS: ReadonlyMap<string, GamePlayStats> = new Map();
const NO_HEARTS: ReadonlyMap<string, GameHeart> = new Map();

function useHosts(): { hosts: HostRow[] | null; error: boolean } {
  const base = roomServiceBase();
  const [hosts, setHosts] = useState<HostRow[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!base) {
      setHosts([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const reply = await fetch(`${base}/hosts`);
        if (!reply.ok) throw new Error("hosts");
        const body = (await reply.json()) as { hosts?: unknown };
        if (!Array.isArray(body.hosts)) throw new Error("hosts");
        if (!cancelled) {
          setHosts(body.hosts as HostRow[]);
          setError(false);
        }
      } catch {
        if (!cancelled) setError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [base]);
  return { hosts, error };
}

function hostCoverage(
  hosts: HostRow[],
  project: Project,
): "official" | "unofficial" | "none" | "linked" {
  if (!project.game?.package) return "linked";
  const online = hosts.filter((host) => host.online);
  if (
    online.some(
      (host) =>
        host.kind === "first-party" &&
        (host.packages.includes(project.game?.package ?? "") ||
          host.packages.includes("*")),
    )
  )
    return "official";
  if (
    online.some(
      (host) =>
        host.packages.includes(project.game?.package ?? "") ||
        host.packages.includes("*"),
    )
  )
    return "unofficial";
  return "none";
}

function StudioGame({
  project,
  profiles,
  stats,
  hearts,
  coverage,
}: {
  project: Project;
  profiles: ReturnType<typeof useProfiles>["data"];
  stats: GamePlayStats;
  hearts: GameHeart;
  coverage: "official" | "unofficial" | "none" | "linked";
}) {
  if (!project.game) return null;
  const ref = projectRef(project);
  const hosted = coverage === "official" || coverage === "unofficial";
  const status =
    coverage === "official"
      ? "Official host online"
      : coverage === "unofficial"
        ? "Unofficial host online"
        : coverage === "linked"
          ? "Linked game — no package"
          : "No host online";
  return (
    <Card className="flex flex-col gap-3 p-3" data-testid="studio-game">
      <Link
        className="relative block overflow-hidden rounded-2xl"
        params={{ ref }}
        to="/g/$ref"
      >
        <GameArt className="aspect-[16/9] w-full" game={project.game} large>
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent"
          />
          <h3 className="headline absolute inset-x-3 bottom-2 text-xl text-white">
            {project.name}
          </h3>
        </GameArt>
      </Link>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        <span className="inline-flex items-center gap-1 font-semibold text-ink">
          <Radio aria-hidden="true" size={12} />
          {status}
        </span>
        {project.game.mode === "multi" ? (
          <span className="inline-flex items-center gap-1">
            <Users aria-hidden="true" size={12} />
            Multiplayer
          </span>
        ) : null}
        <span className="inline-flex items-center gap-1">
          <Gamepad2 aria-hidden="true" size={12} />
          {stats.plays > 0 ? playsWords(stats.plays) : "No plays yet"}
        </span>
        {hearts.hearts > 0 ? (
          <span className="inline-flex items-center gap-1">
            <Heart aria-hidden="true" fill="currentColor" size={12} />
            {compactCount(hearts.hearts)}
          </span>
        ) : null}
        <span className="truncate">by {nameOf(profiles, project.author)}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <ButtonLink
          data-testid="studio-open"
          size="sm"
          to="/g/$ref"
          params={{ ref }}
        >
          <ExternalLink aria-hidden="true" size={14} />
          Open game & store
        </ButtonLink>
        <ButtonLink
          params={{ ref }}
          search={{ ref }}
          size="sm"
          to="/make"
          variant="secondary"
        >
          <Pencil aria-hidden="true" size={14} />
          Edit
        </ButtonLink>
      </div>
      {!hosted && coverage === "linked" ? (
        <p className="text-xs text-muted">
          This is a linked game: it runs on its own address and does not need a
          Play host.
        </p>
      ) : null}
    </Card>
  );
}

/** Developer console: the games an account made, their host status and the next steps to ship. */
export function StudioPage() {
  const { pubkey } = useAccount();
  if (!pubkey) return <StudioSignedOut />;
  return <StudioSignedIn me={pubkey} />;
}

function StudioSignedOut() {
  return (
    <main
      className="screen mx-auto flex max-w-lg flex-col gap-5"
      data-testid="studio-page"
    >
      <BackHeader title="Developer console" />
      <EmptyState
        action={
          <ButtonLink data-testid="studio-sign-in" to="/welcome">
            Sign in
          </ButtonLink>
        }
        testId="studio-signed-out"
        title="Your developer console"
        icon={<Gamepad2 size={28} />}
      >
        Sign in to see your games, their host status and the store.
      </EmptyState>
    </main>
  );
}

function StudioSignedIn({ me }: { me: string }) {
  const projects = useProjectsBy(me);
  const board = useGameBoard();
  const { hosts, error: hostsError } = useHosts();
  const profiles = useProfiles([me]).data;
  const games = useMemo(
    () => (projects.data ?? []).filter((project) => project.game !== null),
    [projects.data],
  );
  const stats = board.stats.data ?? NO_STATS;
  const hearts = board.hearts.data ?? NO_HEARTS;
  const hostList = hosts ?? [];
  const anyOnline = hostList.some((host) => host.online);

  return (
    <main
      className="screen mx-auto flex max-w-lg flex-col gap-5"
      data-testid="studio-page"
    >
      <div className="flex items-center justify-between gap-3">
        <BackHeader title="Developer console" />
        <ButtonLink data-testid="studio-make" size="sm" to="/make">
          <Plus aria-hidden="true" size={15} />
          Make
        </ButtonLink>
      </div>
      <div>
        <h1 className="headline text-3xl">Your games</h1>
        <p className="pt-1 text-sm text-muted">
          Publish, host, sell items and watch your store from one place.
        </p>
      </div>

      {projects.isPending ? (
        <Card className="h-32 animate-pulse" />
      ) : projects.isError ? (
        <p className="text-sm text-danger">
          Your games could not be read just now. Try again in a moment.
        </p>
      ) : games.length === 0 ? (
        <EmptyState
          action={
            <ButtonLink data-testid="studio-empty-make" to="/make">
              Make a game
            </ButtonLink>
          }
          icon={<Gamepad2 size={28} />}
          testId="studio-empty"
          title="No games yet"
        >
          Start from the builder starter or publish a package with your agent.
        </EmptyState>
      ) : (
        <section className="flex flex-col gap-3" data-testid="studio-games">
          {games.map((project) => (
            <StudioGame
              coverage={hostCoverage(hostList, project)}
              hearts={hearts.get(project.coordinate) ?? NO_GAME_HEART}
              key={project.coordinate}
              profiles={profiles}
              project={project}
              stats={stats.get(project.coordinate) ?? NO_PLAY_STATS}
            />
          ))}
        </section>
      )}

      <Card className="flex flex-col gap-2 p-4" data-testid="studio-hosting">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Hosting</h2>
          <ButtonLink
            data-testid="studio-hosting-link"
            size="sm"
            to="/hosting"
            variant="secondary"
          >
            <Globe2 aria-hidden="true" size={14} />
            Hosting
          </ButtonLink>
        </div>
        {hostsError ? (
          <p className="text-xs text-muted">
            Host directory could not be read just now.
          </p>
        ) : hosts === null ? (
          <p className="text-xs text-muted">Reading hosts…</p>
        ) : anyOnline ? (
          <p className="text-xs text-muted">
            {hostList.filter((host) => host.online).length} host
            {hostList.filter((host) => host.online).length === 1 ? "" : "s"}{" "}
            online. Official hosts are run by Creaton; unofficial hosts are
            community-run and not vetted.
          </p>
        ) : (
          <p className="text-xs text-muted">
            No host is online right now. A packaged game needs a host to open a
            match; see Hosting for demand and host setup.
          </p>
        )}
        <p className="text-xs text-muted">
          Want to host? Run the game host agent on your machine or a server; the
          host directory shows what players are waiting for.
        </p>
      </Card>

      <Card className="flex flex-col gap-2 p-4" data-testid="studio-tools">
        <h2 className="text-sm font-semibold">Publish & earn</h2>
        <p className="text-xs text-muted">
          Publish a package from the app or with an agent. Add items from the
          manifest, register them on the game page, and see your creator
          earnings there.
        </p>
        <div className="flex flex-wrap gap-2">
          <ButtonLink data-testid="studio-make-bottom" size="sm" to="/make">
            <Plus aria-hidden="true" size={14} />
            Make a game
          </ButtonLink>
          <a
            className="link inline-flex min-h-10 items-center text-sm font-semibold"
            href="/llms.txt"
            rel="noreferrer"
            target="_blank"
          >
            Agent quickstart
          </a>
          <Link
            className="link inline-flex min-h-10 items-center text-sm font-semibold"
            to="/hosting"
          >
            Hosting guide
          </Link>
        </div>
      </Card>
    </main>
  );
}
