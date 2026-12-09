/**
 * Project detail — the team map, the join and approval flows, and the handoff
 * to the launchpad.
 *
 * Paperclip stance: every section says what is happening (the map and the
 * request list), whether it needs the founder (Approve/Decline right on the
 * row, with the refusal reason inline instead of a disabled button), and what
 * to do about it (one CTA per open role, one bridge to the DAO flow).
 *
 * Honesty rules baked into this page:
 * - the stake disclaimer is always visible next to the map;
 * - a founder stake is labelled `declared`, a joiner stake `recorded` — the
 *   two provenance tiers never blur;
 * - approvals and declines publish one event each, so a relay refusal shows
 *   on the row that caused it, not as a generic toast;
 * - a missing org node (the thing grants point at) is called out instead of
 *   quietly rendering grants that a strict relay would refuse.
 */

import { Link } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useLaunches } from "@/features/launchpad/use-launches";
import { startOffers } from "@/features/start/lib/start-offers";
import { SignRecovery } from "@/features/identity/ui/SignRecovery";
import { useUserNames } from "@/features/profiles/use-profiles";
import { existingUserPubkey, userPubkey } from "@/shared/lib/identity";
import { relativeTime } from "@/shared/lib/relative-time";
import { relayWsUrl } from "@/shared/lib/relay-url";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { PageHeader } from "@/shared/ui/PageHeader";
import { errorMessage, QueryError } from "@/shared/ui/query-error";
import { buildDeclineTemplate } from "../lib/join-request";
import { buildOwnershipGrantTemplate } from "../lib/grant";
import { POOL_PCT, type RoleDeclaration } from "../lib/manifest";
import { requestAnswerError } from "../lib/request-answer-copy";
import { canApprove, type ProjectState, type RequestState } from "../lib/state";
import {
  PROJECT_EVENT_KINDS,
  useProject,
  usePublishProjectEvent,
} from "../use-projects";
import { JoinDialog, STAKE_DISCLAIMER } from "./JoinDialog";

function StatusPill({ status }: { status: RequestState["status"] }) {
  const copy: Record<
    RequestState["status"],
    { label: string; tone: string; testid: string }
  > = {
    approved: {
      label: "Recorded",
      tone: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
      testid: "request-status-approved",
    },
    declined: {
      label: "Declined",
      tone: "bg-black/10 text-muted-foreground dark:bg-white/15",
      testid: "request-status-declined",
    },
    "role-filled": {
      label: "Role filled",
      tone: "bg-black/10 text-muted-foreground dark:bg-white/15",
      testid: "request-status-role-filled",
    },
    "role-removed": {
      label: "Role removed",
      tone: "bg-black/10 text-muted-foreground dark:bg-white/15",
      testid: "request-status-role-removed",
    },
    pending: {
      label: "Waiting on the founder",
      tone: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
      testid: "request-status-pending",
    },
  };
  const entry = copy[status];
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-2xs font-medium ${entry.tone}`}
      data-testid={entry.testid}
    >
      {entry.label}
    </span>
  );
}

function PoolStrip({ project }: { project: ProjectState }) {
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-foreground/10 bg-black/[0.02] px-4 py-3 text-sm dark:bg-white/[0.03]"
      data-testid="pool-strip"
    >
      <span className="text-foreground/70">
        <span className="font-semibold text-foreground">
          {project.grantedPct}%
        </span>{" "}
        recorded ·{" "}
        <span className="font-semibold text-foreground">
          {project.declaredPct}%
        </span>{" "}
        declared ·{" "}
        <span className="font-semibold text-foreground">
          {project.remainingPct}%
        </span>{" "}
        of the {POOL_PCT}% pool still unrecorded
      </span>
      <span
        className="text-xs text-muted-foreground"
        data-testid="stake-disclaimer"
      >
        {STAKE_DISCLAIMER}
      </span>
    </div>
  );
}

function TeamMap({
  project,
  nameOf,
}: {
  project: ProjectState;
  nameOf: (pubkey: string) => string;
}) {
  return (
    <Card className="p-4" data-testid="team-map">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">Team map</h2>
        <span className="text-2xs text-muted-foreground">
          {project.team.length} of {project.roles.length} roles placed
        </span>
      </div>
      <ul className="mt-3 flex flex-col divide-y divide-black/5 dark:divide-white/5">
        {project.team.map((member) => (
          <li
            className="flex items-center justify-between gap-3 py-2"
            key={`${member.pubkey}-${member.role.slug}`}
          >
            <span className="min-w-0">
              <span
                className="block truncate text-sm font-medium"
                title={member.pubkey}
              >
                {nameOf(member.pubkey)}
              </span>
              <span className="block text-2xs text-muted-foreground">
                {member.role.label}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="text-sm font-semibold tabular-nums">
                {member.pct}%
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-2xs font-medium ${
                  member.source === "grant"
                    ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                    : "bg-black/5 text-muted-foreground dark:bg-white/10"
                }`}
                data-testid={`team-source-${member.source}`}
                title={
                  member.source === "grant"
                    ? "Recorded: the founder approved this person's stake in the project"
                    : "Declared in the founder's pitch. The founder has not approved it yet."
                }
              >
                {member.source === "grant" ? "recorded" : "declared"}
              </span>
            </span>
          </li>
        ))}
        {project.team.length === 0 ? (
          <li className="py-3 text-sm text-muted-foreground">
            Nothing recorded yet. The founder's stake appears once the pitch
            declares it.
          </li>
        ) : null}
      </ul>
      <p className="mt-3 text-2xs text-muted-foreground">
        <span className="font-medium">recorded</span> = a role the founder
        approved on this board · <span className="font-medium">declared</span> =
        a stake the pitch names. Both are records the founder can change, not
        Shares: if the project starts as a contributor project, each role
        becomes a work area whose Shares are awarded by vote for reviewed work.
      </p>
    </Card>
  );
}

function RequestRow({
  state,
  isFounder,
  busyKey,
  rowError,
  onApprove,
  onDecline,
  nameOf,
}: {
  state: RequestState;
  isFounder: boolean;
  busyKey: string | null;
  rowError: { key: string; message: string } | null;
  onApprove: (state: RequestState) => void;
  onDecline: (state: RequestState) => void;
  nameOf: (pubkey: string) => string;
}) {
  const busy = busyKey === state.request.key;
  const error = rowError?.key === state.request.key ? rowError.message : null;
  return (
    <li className="flex flex-col gap-2 py-3" data-testid="request-row">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <span className="min-w-0">
          <span
            className="block truncate text-sm font-medium"
            title={state.request.requester}
          >
            {nameOf(state.request.requester)}
          </span>
          <span className="text-2xs text-muted-foreground">
            {state.role?.label ?? state.request.role} · asks{" "}
            <span className="font-semibold">{state.request.pct}%</span>
          </span>
        </span>
        <StatusPill status={state.status} />
      </div>
      {state.request.note ? (
        <p className="text-sm text-muted-foreground">“{state.request.note}”</p>
      ) : null}
      {isFounder && state.status === "pending" ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={busy}
            onClick={() => onApprove(state)}
            size="sm"
            type="button"
          >
            <Check className="mr-1 h-3 w-3" aria-hidden />
            {busy ? "Recording…" : `Approve ${state.request.pct}%`}
          </Button>
          <Button
            disabled={busy}
            onClick={() => onDecline(state)}
            size="sm"
            type="button"
            variant="outline"
          >
            <X className="mr-1 h-3 w-3" aria-hidden /> Decline
          </Button>
        </div>
      ) : null}
      {error ? (
        <SignRecovery
          className="text-xs"
          message={error}
          messageTestId="request-error"
          testId="request-sign-recovery"
        />
      ) : null}
    </li>
  );
}

/**
 * The board's way to a project on a build that opens projects with a pot: the founder starts it from Start with this
 * project's name, sentence and id (so the board finds it), then opens it to backers from its page. Once it is made, the
 * card leads to its page.
 */
function PotBridge({
  className,
  isFounder,
  launch,
  project,
  projectId,
}: {
  className: string;
  isFounder: boolean;
  launch: { record: { author: string } } | undefined;
  project: ProjectState;
  projectId: string;
}) {
  if (!launch && !isFounder) return null;
  return (
    <Card className="flex flex-col gap-3 p-4" data-testid="pot-bridge">
      <div>
        <h2 className="text-base font-semibold">
          {launch ? "This project has its page" : "Start it as a project"}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {launch
            ? "Its page has its updates and, once it is open to backers, its money."
            : "Make its page from this project's name and sentence, then open it to backers from there."}
        </p>
      </div>
      {launch ? (
        <Link
          className={className}
          data-testid="pot-bridge-link"
          params={{ launchId: projectId }}
          search={{ action: undefined, author: launch.record.author }}
          to="/launchpad/$launchId"
        >
          Open its page
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      ) : (
        <Link
          className={className}
          data-testid="start-pot-project"
          search={{ project: projectId, author: project.founder }}
          to="/start"
        >
          Start it
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      )}
    </Card>
  );
}

/**
 * From the board to a project people can work on (D84): the founder starts it as a contributor project, where each role
 * becomes a project in its first work budget and the person in it earns that stake as their work is accepted. Nothing
 * is handed out up front, so a stake on this board stays a promise until the work behind it is done.
 */
function LaunchpadBridge({
  isFounder,
  project,
  projectId,
}: {
  isFounder: boolean;
  project: ProjectState;
  projectId: string;
}) {
  const launches = useLaunches();
  const launch = launches.data?.find(
    (record) =>
      record.record.id === projectId &&
      record.record.author === project.founder,
  );
  const linkClass =
    "inline-flex w-fit items-center gap-1 rounded-md bg-black px-3 py-1.5 text-sm font-medium text-white hover:opacity-90 dark:bg-white dark:text-black";
  // A build that names a pot network starts no contributor project (`startOffers`): its founder starts it from Start,
  // which keeps the board project's name, sentence and id, and opens it to backers from its page.
  if (!startOffers().contributorStart)
    return (
      <PotBridge
        className={linkClass}
        isFounder={isFounder}
        launch={launch}
        project={project}
        projectId={projectId}
      />
    );
  return (
    <Card className="flex flex-col gap-3 p-4" data-testid="dao-bridge">
      <div>
        <h2 className="text-base font-semibold">
          {launch
            ? "This project is running"
            : "Start it as a contributor project"}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Each role becomes a work area in its first work budget, able to award
          up to its stake. The person in it submits work, reviewers check it,
          and Shareholders then vote separately on each award: approval does not
          guarantee Shares, and nothing is handed out up front. The founder
          starts with their declared stake.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {launch ? (
          <Link
            className={linkClass}
            data-testid="dao-bridge-link"
            params={{ launchId: projectId }}
            search={{
              action: undefined,
              author: launch.record.author,
              tab: "work",
            }}
            to="/launchpad/$launchId"
          >
            Open its work
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        ) : isFounder ? (
          <Link
            className={linkClass}
            data-testid="start-contributor-project"
            search={{ project: projectId, author: project.founder }}
            to="/start/contributor"
          >
            Start as a contributor project
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        ) : (
          <p className="text-2xs text-muted-foreground">
            The founder starts it. Then each role&apos;s person can be awarded
            Shares for reviewed work, each award by a separate vote.
          </p>
        )}
      </div>
    </Card>
  );
}

export function ProjectDetailPage({
  projectId,
  author,
  action,
}: {
  projectId: string;
  author?: string;
  /** `?action=join` from the Discover directory: open the join dialog. */
  action?: "join";
}) {
  const { project, hasNode, isLoading, error, refetch } = useProject(
    projectId,
    author,
  );
  const publish = usePublishProjectEvent();
  const me = existingUserPubkey();
  const [joinRole, setJoinRole] = useState<RoleDeclaration | null>(null);

  // Directory handoff: `?action=join` opens the join dialog for the first
  // open role, exactly as clicking "Request to join" on a card would — the
  // dialog itself is not rebuilt here. Latched so closing it cannot re-open
  // it, and never for the founder, who has nothing to request.
  const joinDeepLinkTried = useRef(false);
  useEffect(() => {
    if (action !== "join" || !project || joinDeepLinkTried.current) return;
    joinDeepLinkTried.current = true;
    if (project.founder === me) return;
    const first = project.roles.find((roleState) => roleState.open);
    if (first) setJoinRole(first.role);
  }, [action, me, project]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{
    key: string;
    message: string;
  } | null>(null);

  const nameOf = useUserNames(
    project
      ? [
          project.founder,
          ...project.team.map((member) => member.pubkey),
          ...project.requests.map((state) => state.request.requester),
        ]
      : [],
  );

  function act(state: RequestState, action: "approve" | "decline") {
    if (!project) return;
    setRowError(null);
    if (action === "approve") {
      const check = canApprove(project, state.request);
      if (!check.ok) {
        setRowError({ key: state.request.key, message: check.reason });
        return;
      }
    }
    setBusyKey(state.request.key);
    const template =
      action === "approve"
        ? buildOwnershipGrantTemplate({
            nodeId: project.manifest.nodeId,
            role: state.request.role,
            pct: state.request.pct,
            grantee: state.request.requester,
            issuer: userPubkey(),
          })
        : buildDeclineTemplate(state.request);
    publish.mutate(template, {
      onError: (err) => {
        setBusyKey(null);
        setRowError({
          key: state.request.key,
          message: requestAnswerError(action, err),
        });
      },
      onSuccess: () => setBusyKey(null),
    });
  }

  if (isLoading) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-8">
        <p className="text-sm text-muted-foreground">Loading project…</p>
      </div>
    );
  }
  if (error) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-8">
        <QueryError
          description="The server did not answer, so this page cannot show the team. Try again."
          error={error}
          kinds={PROJECT_EVENT_KINDS}
          message={errorMessage(error)}
          onRetry={refetch}
          recovery={(onUnlocked) => (
            <SignRecovery
              autoResume
              onUnlocked={onUnlocked}
              showHeadline={false}
            />
          )}
          relayUrl={relayWsUrl()}
          testId="project-load-error"
          title="Couldn't load this project"
        />
      </div>
    );
  }
  if (!project) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-8">
        <Link
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"
          to="/projects"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> All projects
        </Link>
        <div
          className="mt-4 rounded-2xl border border-dashed border-foreground/15 px-5 py-10 text-center"
          data-testid="project-empty"
        >
          <p className="text-sm text-muted-foreground">
            No pitch on this server for <code>{projectId}</code>
            {author ? "" : " under any author"}. If it was just published, the
            query may not have it yet.
          </p>
          <Button className="mt-4" onClick={refetch} size="sm" type="button">
            Check again
          </Button>
        </div>
      </div>
    );
  }

  const isFounder = me !== null && me === project.founder;
  const openRoles = project.roles.filter((roleState) => roleState.open);
  const myRequests = project.requests.filter(
    (state) => state.request.requester === me,
  );
  const pendingRequests = project.requests.filter(
    (state) => state.status === "pending",
  );

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-8">
      <Link
        className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:underline"
        to="/projects"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> All projects
      </Link>

      <PageHeader
        description={project.manifest.summary}
        title={project.manifest.name}
      />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span title={project.founder}>{nameOf(project.founder)} · founder</span>
        <span>Updated {relativeTime(project.manifest.createdAt)}</span>
        <span>
          ID{" "}
          <code className="font-mono text-xs">{project.manifest.nodeId}</code>
        </span>
      </div>

      {!hasNode ? (
        <div
          className="flex items-start gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm"
          data-testid="missing-node"
          role="status"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span className="flex-1">
            This project&apos;s setup is not on this server yet; it may still be
            on its way. Until it arrives, approvals are recorded here, but a
            server that checks who may grant a role holds them back.
          </span>
          <Button
            className="shrink-0"
            data-testid="missing-node-retry"
            onClick={refetch}
            size="sm"
            type="button"
            variant="outline"
          >
            Check again
          </Button>
        </div>
      ) : null}

      <PoolStrip project={project} />

      <TeamMap nameOf={nameOf} project={project} />

      <Card className="p-4" data-testid="open-roles">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold">Open roles</h2>
          <span className="text-2xs text-muted-foreground">
            {openRoles.length} open
          </span>
        </div>
        {openRoles.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            Nothing to ask for: every declared role is taken by the founder or
            recorded to someone.
          </p>
        ) : (
          <ul className="mt-3 flex flex-col divide-y divide-black/5 dark:divide-white/5">
            {openRoles.map((roleState) => {
              const mine = myRequests.find(
                (state) => state.request.role === roleState.role.slug,
              );
              return (
                <li
                  className="flex flex-wrap items-center justify-between gap-2 py-2"
                  key={roleState.role.slug}
                  data-testid={`open-role-${roleState.role.slug}`}
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">
                      {roleState.role.label}
                    </span>
                    <span className="text-2xs text-muted-foreground">
                      targets {roleState.role.pct}% · id{" "}
                      <code className="font-mono">{roleState.role.slug}</code>
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    {mine ? <StatusPill status={mine.status} /> : null}
                    {isFounder ? (
                      <span className="text-2xs text-muted-foreground">
                        open · you're the founder
                      </span>
                    ) : (
                      <Button
                        onClick={() => setJoinRole(roleState.role)}
                        size="sm"
                        type="button"
                      >
                        {mine ? "Update your request" : "Request to join"}
                      </Button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {project.manifest.description ? (
          <p className="mt-4 whitespace-pre-wrap text-sm text-muted-foreground">
            {project.manifest.description}
          </p>
        ) : null}
      </Card>

      {myRequests.length > 0 ? (
        <Card className="p-4" data-testid="my-requests">
          <h2 className="text-base font-semibold">Your requests</h2>
          <ul className="mt-1 divide-y divide-black/5 dark:divide-white/5">
            {myRequests.map((state) => (
              <RequestRow
                busyKey={busyKey}
                isFounder={false}
                key={state.request.eventId}
                nameOf={nameOf}
                onApprove={() => undefined}
                onDecline={() => undefined}
                rowError={rowError}
                state={state}
              />
            ))}
          </ul>
        </Card>
      ) : null}

      {isFounder ? (
        <Card className="p-4" data-testid="founder-requests">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold">Requests needing you</h2>
            <span className="text-2xs text-muted-foreground">
              {pendingRequests.length} waiting
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Approving records this share on the board as a stake you can take
            back. Declining records your answer on the request. Nothing here is
            a contract.
          </p>
          {pendingRequests.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">
              No open requests. Roles stay open on the board until someone asks.
            </p>
          ) : (
            <ul className="mt-1 divide-y divide-black/5 dark:divide-white/5">
              {pendingRequests.map((state) => (
                <RequestRow
                  busyKey={busyKey}
                  isFounder
                  key={state.request.eventId}
                  nameOf={nameOf}
                  onApprove={(row) => act(row, "approve")}
                  onDecline={(row) => act(row, "decline")}
                  rowError={rowError}
                  state={state}
                />
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      <LaunchpadBridge
        isFounder={isFounder}
        project={project}
        projectId={projectId}
      />

      {joinRole ? (
        <JoinDialog
          onOpenChange={(next) => {
            if (!next) setJoinRole(null);
          }}
          open
          project={project}
          role={joinRole}
        />
      ) : null}
    </div>
  );
}
