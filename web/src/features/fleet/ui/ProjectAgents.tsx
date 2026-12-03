import {
  useBudgets,
  describeBudgetLimits,
} from "@/features/budgets/use-budgets";
import { ENFORCEMENT_LABEL } from "@/features/budgets/lib/budgetForm";
import { Link } from "@tanstack/react-router";
import type { Launch } from "@/features/launchpad/models";
import { useUserNames } from "@/features/profiles/use-profiles";
import { relayWsUrl } from "@/shared/lib/relay-url";
import { useAgentRoster } from "../use-agent-roster";
import { useOrgChart } from "../use-org-chart";
import { useProjectWork } from "../use-project-work";
import { Bot, ShieldCheck, SlidersHorizontal, Plus } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { Chip } from "@/shared/ui/chip";
import { MoreInfo } from "@/shared/ui/more-info";

/** One total as a tile: the number large, its word under it. */
function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-secondary/60 px-4 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-xl font-bold tabular-nums">{value}</p>
    </div>
  );
}

/** Project-scoped supervision; an agent's announcement is not evidence of spending authority. */
export function ProjectAgents({ launch }: { launch: Launch }) {
  const budgets = useBudgets();
  const roster = useAgentRoster();
  const org = useOrgChart();
  const work = useProjectWork(launch.record);
  // A stranger's seat naming this project does not become its org. Use the project's own author for role provenance.
  const seats = Object.values(org.byKey).filter(
    (n) => n.pubkey === launch.record.author && n.kind === "agent_seat",
  );
  const known = new Set([
    ...seats.flatMap((n) => n.agentSeats),
    ...(launch.record.agent ? [launch.record.agent] : []),
    ...(work.data?.tasks.flatMap((t) => (t.assignee ? [t.assignee] : [])) ??
      []),
  ]);
  const agents = roster.agents.filter((a) => known.has(a.pubkey));
  const people = [
    ...new Set([
      ...seats.flatMap((s) => [s.pubkey, ...s.holders]),
      ...agents.map((a) => a.pubkey),
    ]),
  ];
  const nameOf = useUserNames(people);
  const host = new URL(relayWsUrl()).host;
  const reading = roster.loading || org.loading || work.isPending;
  const openTasks =
    work.data?.tasks.filter(
      (t) => !["done", "closed", "cancelled"].includes(t.status),
    ).length ?? 0;
  return (
    <section
      className="space-y-3"
      aria-label="Project agents"
      data-testid="project-agents"
    >
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold">People & agents</h2>
          <MoreInfo label="What counts here">
            Only tasks the team created count as project work here. Other
            people's updates stay on the project's board.
          </MoreInfo>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <Tile label="Helpers" value={reading ? "…" : String(agents.length)} />
          <Tile label="Seats" value={reading ? "…" : String(seats.length)} />
          <Tile
            label="Open tasks"
            value={work.isPending ? "…" : String(openTasks)}
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button asChild size="sm" variant="outline">
            <Link
              title="Manage roles and budgets, or pause an agent"
              to="/c/$host"
              params={{ host }}
              search={{ view: "org" }}
            >
              <SlidersHorizontal aria-hidden className="h-4 w-4" />
              Roles & budgets
            </Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link
              title="Run or stop the helper in this tab"
              to="/c/$host"
              params={{ host }}
              search={{ view: "fleet" }}
            >
              <Bot aria-hidden className="h-4 w-4" />
              Helper
            </Link>
          </Button>
          <MoreInfo label="What these buttons do">
            <p>Roles & budgets: manage roles and budgets, or pause an agent.</p>
            <p className="mt-1">Helper: run or stop the helper in this tab.</p>
          </MoreInfo>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Chip icon={ShieldCheck} tone="success">
            Helpers can't move money
          </Chip>
          <MoreInfo label="Limits and helpers">
            A seat or a task does not let a helper move any money. Each limit
            says whether it is only written down or actually enforced. Usage in
            AI helpers covers this browser's helper, not all project agents.
          </MoreInfo>
        </div>
      </Card>
      {roster.loadError ||
      org.loadError ||
      work.isError ||
      work.data?.incomplete ? (
        <Card className="p-3 text-sm" role="status">
          Some helper, role or work records could not be loaded. Treat anything
          missing here as unconfirmed.{" "}
          <Button
            size="sm"
            variant="outline"
            disabled={roster.loading || org.loading || work.isFetching}
            onClick={() => {
              roster.reload();
              org.reload();
              void work.refetch();
            }}
          >
            Reload the records
          </Button>
        </Card>
      ) : null}
      {roster.loading || org.loading || work.isPending ? (
        <p className="text-sm">Loading helpers and their work…</p>
      ) : null}
      {!roster.loading &&
      !org.loading &&
      !roster.loadError &&
      !org.loadError &&
      work.isSuccess &&
      !work.data.incomplete &&
      !agents.length ? (
        <Card className="flex flex-col items-start gap-2 p-4">
          <p className="text-sm font-medium">No helpers linked yet</p>
          <Button asChild size="sm" variant="outline">
            <Link to="/c/$host" params={{ host }} search={{ view: "org" }}>
              <Plus aria-hidden className="h-4 w-4" />
              Add a seat
            </Link>
          </Button>
        </Card>
      ) : null}
      {agents.map((agent) => {
        const roles = seats.filter((s) => s.agentSeats.includes(agent.pubkey));
        const tasks =
          work.data?.tasks.filter(
            (t) =>
              t.assignee === agent.pubkey &&
              !["done", "closed", "cancelled"].includes(t.status),
          ) ?? [];
        const waiting = tasks.filter((t) => t.status === "needs_approval");
        const recordedBudgets = budgets.budgets.filter(
          (b) => b.author === launch.record.author,
        );
        const ownBudgets = recordedBudgets.filter(
          (b) => b.subject === agent.pubkey,
        );
        const applicable = ownBudgets.length
          ? ownBudgets
          : recordedBudgets.filter((b) => b.subject === "*");
        return (
          <Card
            key={`${agent.pubkey}:${agent.id}`}
            className="p-4"
            data-testid="project-agent-card"
          >
            <div className="flex items-start justify-between gap-2">
              <h3 className="min-w-0 flex-1 break-words font-semibold">
                {agent.name}
              </h3>
              <span className="text-xs text-muted-foreground">
                {agent.alive ? agent.status : "Not seen recently"}
              </span>
            </div>
            <p className="mt-1 text-sm">
              {roles.length
                ? roles
                    .map((r) => `${r.name} · managed by ${nameOf(r.pubkey)}`)
                    .join("; ")
                : "Has work here; no seat from this project was found."}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Last announcement {new Date(agent.updatedAt).toLocaleString()} ·{" "}
              {waiting.length} awaiting review · {tasks.length} active tasks
            </p>
            <ul className="mt-3 space-y-2">
              {tasks.slice(0, 5).map((task) => (
                <li key={task.key} className="text-sm">
                  <Link
                    className="underline"
                    to="/c/$host"
                    params={{ host }}
                    search={{ view: "work", work: task.key }}
                  >
                    {task.title}
                  </Link>
                  <span className="ml-2 text-xs text-muted-foreground">
                    {task.status.replace(/_/g, " ")}
                  </span>
                  {task.delivery?.output ? (
                    <a
                      className="ml-2 underline"
                      href={task.delivery.output}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Output
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
            {tasks.length > 5 ? (
              <p className="mt-2 text-xs">
                More assigned work is available in the workspace.
              </p>
            ) : null}
            <div className="mt-3 text-xs" data-testid="agent-budget-context">
              <h4 className="font-semibold">
                Founder-recorded budget & approval limits
              </h4>
              {budgets.loading ? (
                <p>Loading limits…</p>
              ) : budgets.error ? (
                <p role="status">
                  Could not load the limits.{" "}
                  <Button size="sm" variant="outline" onClick={budgets.reload}>
                    Reload the limits
                  </Button>
                </p>
              ) : applicable.length ? (
                <ul className="mt-1 space-y-1">
                  {applicable.flatMap((b) =>
                    describeBudgetLimits({
                      limits: b.limits,
                      window: b.window,
                      onchain: b.onchain,
                    }).map((row) => (
                      <li key={`${b.id}:${row.key}`}>
                        {row.text} ·{" "}
                        {row.enforcement === "onchain"
                          ? "A limit on the network is recorded; not checked here"
                          : ENFORCEMENT_LABEL[row.enforcement]}
                        {b.subject === "*" ? " · Community default" : ""}
                      </li>
                    )),
                  )}
                </ul>
              ) : (
                <p>
                  No limit found in the latest budget records. That does not
                  mean there is no limit.
                </p>
              )}
              <p className="mt-1 text-muted-foreground">
                These are the limits that were recorded, not what has been spent
                or what is left.
              </p>
            </div>
            <details className="mt-3 text-xs">
              <summary className="cursor-pointer">
                Tools it announced and what its seat covers
              </summary>
              <p className="mt-2 break-words">
                Tools: {agent.tools.join(", ") || "Not announced"}. These
                announcements do not prove permission.
              </p>
              <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words">
                {roles.length
                  ? JSON.stringify(
                      roles.map((r) => ({ seat: r.name, scope: r.scope })),
                      null,
                      2,
                    )
                  : "The project has not recorded what this seat covers."}
              </pre>
            </details>
          </Card>
        );
      })}
    </section>
  );
}
