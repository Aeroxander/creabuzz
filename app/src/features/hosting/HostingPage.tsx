import { parseGameManifest } from "@creaton/core/project/game-package.ts";
import { useEffect, useState } from "react";
import { BackHeader } from "../../app/BackHeader";
import { Card } from "../../ui/card";
import { gameContentBase } from "../games/upload-game";
import { roomServiceBase } from "../rooms/room-service";

interface HostRow {
  id: string;
  name: string;
  region: string;
  kind?: "first-party" | "community";
  packages: string[];
  capacity: number;
  online: boolean;
  activeMatches: number;
}

interface Opportunity {
  packageId: string;
  wanted: number;
  onlineHosts: number;
  activeMatches: number;
}

function shortDigest(value: string): string {
  return value.length > 18 ? `${value.slice(0, 10)}…${value.slice(-6)}` : value;
}

/**
 * Who is running match rooms for Play right now, and which games players are trying to play without a host. It reads
 * the game-rooms directory and demand board; it is a read-only view for people deciding whether to run a host.
 */
export function HostingPage() {
  const base = roomServiceBase();
  const [hosts, setHosts] = useState<HostRow[] | null>(null);
  const [opportunities, setOpportunities] = useState<Opportunity[] | null>(
    null,
  );
  const [problem, setProblem] = useState(false);
  const [gameNames, setGameNames] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );

  // Demand rows carry a package digest; the content host's manifest gives the name players know it by.
  useEffect(() => {
    if (!opportunities || opportunities.length === 0) return;
    const base = gameContentBase();
    if (!base) return;
    const abort = new AbortController();
    void (async () => {
      const names = new Map<string, string>();
      for (const row of opportunities.slice(0, 20)) {
        try {
          const response = await fetch(`${base}/g/${row.packageId}/game.json`, {
            signal: abort.signal,
          });
          if (!response.ok) continue;
          const manifest = parseGameManifest(await response.json());
          if (manifest) names.set(row.packageId, manifest.name);
        } catch {
          // The digest is still shown if a name cannot be read.
        }
      }
      if (!abort.signal.aborted && names.size > 0) setGameNames(names);
    })();
    return () => abort.abort();
  }, [opportunities]);

  useEffect(() => {
    if (!base) return;
    let cancelled = false;
    const load = async (): Promise<void> => {
      try {
        const [hostsReply, demandReply] = await Promise.all([
          fetch(`${base}/hosts`),
          fetch(`${base}/hosting/opportunities`),
        ]);
        if (!hostsReply.ok || !demandReply.ok) throw new Error("hosting");
        const hostBody = (await hostsReply.json()) as { hosts?: unknown };
        const demandBody = (await demandReply.json()) as {
          opportunities?: unknown;
        };
        if (
          !Array.isArray(hostBody.hosts) ||
          !Array.isArray(demandBody.opportunities)
        ) {
          throw new Error("hosting");
        }
        if (cancelled) return;
        setHosts(hostBody.hosts as HostRow[]);
        setOpportunities(demandBody.opportunities as Opportunity[]);
        setProblem(false);
      } catch {
        if (!cancelled) setProblem(true);
      }
    };
    void load();
    const timer = window.setInterval(load, 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [base]);

  const onlineHosts = (hosts ?? []).filter((host) => host.online);

  return (
    <main
      className="screen mx-auto flex max-w-lg flex-col gap-5"
      data-testid="hosting-page"
    >
      <BackHeader title="Hosting" />
      <div>
        <h1 className="headline text-3xl">Hosting on Play</h1>
        <p className="pt-1 text-sm text-muted">
          Hosts run match rooms for Play games. This is who is online and what
          players are waiting to play.
        </p>
      </div>

      {!base ? (
        <p className="text-sm text-muted" data-testid="hosting-off">
          Hosting is not switched on for this server.
        </p>
      ) : problem ? (
        <p className="text-sm text-danger" data-testid="hosting-error">
          Hosting information could not be read just now. It will try again.
        </p>
      ) : hosts === null || opportunities === null ? (
        <Card className="h-24 animate-pulse" />
      ) : (
        <>
          <section className="flex flex-col gap-2" data-testid="hosting-hosts">
            <h2 className="headline text-xl">Online hosts</h2>
            <p
              className="text-xs text-muted"
              data-testid="hosting-unofficial-note"
            >
              Official hosts are run by Creaton. Unofficial hosts are run by
              developers or the community and are not vetted — play at your own
              risk.
            </p>
            {onlineHosts.length === 0 ? (
              <p className="text-sm text-muted">No host is online right now.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {onlineHosts.map((host) => (
                  <li key={host.id}>
                    <Card className="flex flex-col gap-1 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-sm font-semibold">
                          {host.name}
                        </p>
                        <span
                          className={
                            host.kind === "first-party"
                              ? "shrink-0 rounded-full border border-mint-ink/40 bg-mint/10 px-2 py-0.5 text-2xs text-mint-ink"
                              : "shrink-0 rounded-full border border-warn/40 bg-warn/10 px-2 py-0.5 text-2xs text-warn"
                          }
                          data-testid="host-kind"
                        >
                          {host.kind === "first-party"
                            ? "Official"
                            : "Unofficial"}
                        </span>
                      </div>
                      <p className="text-xs text-muted">
                        {host.region} · {host.activeMatches}/{host.capacity}{" "}
                        rooms in use ·{" "}
                        {host.packages.includes("*")
                          ? "any game"
                          : `${host.packages.length} ${host.packages.length === 1 ? "game" : "games"}`}
                      </p>
                    </Card>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            className="flex flex-col gap-2"
            data-testid="hosting-opportunities"
          >
            <h2 className="headline text-xl">Games waiting for a host</h2>
            {opportunities.length === 0 ? (
              <p className="text-sm text-muted">
                No game is waiting for a host right now.
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {opportunities.map((row) => (
                  <li key={row.packageId}>
                    <Card className="flex items-center justify-between gap-3 p-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">
                          {gameNames.get(row.packageId) ??
                            shortDigest(row.packageId)}
                        </p>
                        <p className="truncate font-mono text-2xs text-muted">
                          {shortDigest(row.packageId)}
                        </p>
                        <p className="text-xs text-muted">
                          {row.wanted} {row.wanted === 1 ? "player" : "players"}{" "}
                          tried · {row.onlineHosts}{" "}
                          {row.onlineHosts === 1 ? "host" : "hosts"} online
                        </p>
                      </div>
                      <span className="shrink-0 text-sm font-semibold text-mint-ink">
                        {row.wanted} waiting
                      </span>
                    </Card>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-muted">
              A host can pick one of these games to serve. The host
              documentation in the repository explains how.
            </p>
          </section>
        </>
      )}
    </main>
  );
}
