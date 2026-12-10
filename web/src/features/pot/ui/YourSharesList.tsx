/**
 * Your Shares across projects, on the portfolio page: every project whose newest server record lists the wallet's account
 * as a holder, each row with what the account holds and what taking it all out gives now, read from the chain (not the
 * record), and Take out on the row. Copied from the phone app's list on You (`app/src/features/pot/YourSharesList.tsx`).
 *
 * Which projects are listed, and whether "none" may be said, is decided by `lib/held-projects.ts`; what a row says by
 * `lib/take-out-view.ts`. A read that failed is said with Try again, and a list that may be missing a project says where to
 * look; neither is ever "none". Shown on a build that names a pot network and a server that signs its records, whatever
 * the investing switch says: a holder always sees the way out.
 */

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PiggyBank } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { NOT_A_RETURN } from "@/features/launchpad/lib/pot-words";
import { launchCoordinate } from "@/features/launchpad/models";
import { useLaunches } from "@/features/launchpad/use-launches";
import { serverRelaySigner } from "@/shared/lib/server-settings";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";

import {
  CHECK_MORE,
  checkMore,
  coverageView,
  failedWords,
  type HeldList,
  type HeldProject,
  heldListOf,
  listNote,
  MOST_PROJECTS,
  type PotProject,
  RECORDS_FAILED,
} from "../lib/held-projects";
import { holderActionsOffered, potSwitches } from "../lib/pot-offered";
import { readHeld } from "../lib/passkey-pot-wallet";
import { potNetwork } from "../lib/pot-network";
import { potRead } from "../lib/pot-read";
import { focusLost } from "../lib/read-failure";
import { HOLD_NONE, holdingView, TEAM_WORDS } from "../lib/take-out-view";
import { targetOf } from "../lib/target-of";
import { usePotRecords } from "../use-pot-records";
import { useFocusAfterRetry, useReadRetry } from "../use-read-retry";
import { PotGate, type PotReady } from "./PotGate";
import { TakeOutDialog } from "./TakeOutDialog";

/** One project the account holds Shares in: its name, what the chain says is held and gives, and Take out. */
function Row({ held, ready }: { held: HeldProject; ready: PotReady }) {
  const { project, numbers } = held;
  const target = targetOf(numbers, potNetwork());
  const [open, setOpen] = useState(false);
  // Take out, or the sentence in its place once nothing is held: the dialog gives focus back to it.
  const place = useRef<HTMLElement | null>(null);
  const key = ["pot", "holding", target?.treasury ?? "", ready.address];
  const reading = useQuery({
    queryKey: key,
    enabled: target !== null,
    staleTime: 10_000,
    retry: false,
    queryFn: () =>
      target
        ? readHeld(potRead(), target, ready.address)
        : Promise.reject(new Error("no target")),
  });
  const retry = useReadRetry(reading, key);
  const view = holdingView({ read: reading.data, error: retry.error });
  useFocusAfterRetry(view.kind === "failed", retry, () => place.current);
  const offered = view.kind === "held" && view.takeOut;
  const before = useRef(offered);
  // Read after the dialog closed: the button focus went back to is gone, so focus goes to the sentence in its place.
  useEffect(() => {
    const was = before.current;
    before.current = offered;
    if (was && !offered && focusLost(document.activeElement, document.body))
      place.current?.focus();
  }, [offered]);
  const queue =
    typeof numbers.tasks === "object" && numbers.tasks ? numbers.tasks : null;
  return (
    <li>
      <Card className="flex flex-col gap-2 p-4" data-testid="your-shares-row">
        <Link
          className="text-base font-semibold hover:underline"
          params={{ launchId: project.id }}
          search={{ action: undefined, author: project.author }}
          to="/launchpad/$launchId"
        >
          {project.name}
        </Link>
        {target === null ? (
          <p className="text-sm" data-testid="your-shares-row-no-target">
            What you hold here can be seen on the project's page.
          </p>
        ) : view.kind === "reading" ? (
          <p className="text-sm text-muted-foreground" role="status">
            Reading what you hold…
          </p>
        ) : view.kind === "failed" ? (
          <div
            className="flex flex-col gap-2"
            data-testid="your-shares-row-failed"
          >
            <p className="text-sm">{view.text}</p>
            <Button
              aria-label={`Try again for ${project.name}`}
              className="self-start"
              onClick={retry.retry}
              size="sm"
              type="button"
              variant="outline"
            >
              Try again
            </Button>
          </div>
        ) : (
          <>
            <dl className="divide-y divide-border">
              <div className="flex items-baseline justify-between gap-3 py-1.5">
                <dt className="text-sm text-muted-foreground">You hold</dt>
                <dd
                  className="text-right text-sm font-semibold"
                  data-testid="your-shares-held"
                >
                  {view.held}
                </dd>
              </div>
              {view.cash !== null ? (
                <div className="flex items-baseline justify-between gap-3 py-1.5">
                  <dt className="text-sm text-muted-foreground">
                    What you would get if you took out now
                  </dt>
                  <dd
                    className="text-right text-sm"
                    data-testid="your-shares-cash"
                  >
                    {view.cash}
                  </dd>
                </div>
              ) : null}
              {view.team !== null ? (
                <div className="flex items-baseline justify-between gap-3 py-1.5">
                  <dt className="text-sm text-muted-foreground">
                    Team Shares you hold
                  </dt>
                  <dd
                    className="text-right text-sm"
                    data-testid="your-shares-team"
                  >
                    {view.team}
                  </dd>
                </div>
              ) : null}
            </dl>
            {view.team !== null ? (
              <p className="text-sm text-muted-foreground">{TEAM_WORDS}</p>
            ) : null}
            {view.takeOut ? (
              <Button
                aria-label={`Take out of ${project.name}`}
                className="self-start"
                data-testid="your-shares-take-out"
                onClick={() => setOpen(true)}
                ref={(node) => {
                  place.current = node;
                }}
                type="button"
              >
                Take out
              </Button>
            ) : (
              <p
                className="text-sm"
                data-testid="your-shares-none-here"
                ref={(node) => {
                  place.current = node;
                }}
                tabIndex={-1}
              >
                {HOLD_NONE}
              </p>
            )}
          </>
        )}
        {target ? (
          <TakeOutDialog
            // Where the record lists the project's tasks, its page has the "Money you can claim" list.
            claimsAt={queue ? "project" : "app"}
            project={{ id: project.id, author: project.author }}
            dueSecs={queue ? queue.limits.dueSecs : null}
            onClose={() => setOpen(false)}
            open={open}
            ready={ready}
            returnFocus={place}
            target={target}
          />
        ) : null}
      </Card>
    </li>
  );
}

/** The projects the account holds Shares in, from the server's records, with what could not be checked said. */
function Held({
  ready,
  signer,
  chainId,
  heading,
}: {
  ready: PotReady;
  signer: string;
  chainId: number;
  heading: () => HTMLElement | null;
}) {
  const launches = useLaunches();
  const projects = useMemo<PotProject[]>(
    () =>
      (launches.data ?? []).map(({ record }) => ({
        id: record.id,
        author: record.author,
        name: record.name,
        coordinate: launchCoordinate(record.author, record.id),
        chainKey: record.chainKey,
      })),
    [launches.data],
  );
  // How many of the projects that name a pot are checked: "Check more projects" raises it, a bounded step at a time.
  const [limit, setLimit] = useState(MOST_PROJECTS);
  // The records are asked for once the project list has answered: an empty list not yet read is not "none".
  const projectsRead = launches.data !== undefined;
  const records = usePotRecords(projects, signer, projectsRead, limit);
  const fresh = heldListOf({
    projectsRead,
    projects: records.projects,
    read: records.read,
    signer,
    account: ready.address,
    chainId,
    listCut: records.cut || launches.cut || launches.hasMore,
  });
  // While more projects are checked, the rows already found for this account stay, and the list says it is checking.
  const last = useRef<{ account: string; list: HeldList } | null>(null);
  if (fresh) last.current = { account: ready.address, list: fresh };
  const kept =
    last.current?.account === ready.address ? last.current.list : null;
  const list = fresh ?? kept;
  const coverage = coverageView({
    checked: records.projects.length,
    named: records.named,
    moreOnServer: launches.hasMore,
    checking: (fresh === null && kept !== null) || launches.loadingMore,
    moreFailed: launches.moreError !== null,
  });
  const pressed = useRef(false);
  const pressMore = () => {
    if (fresh === null || launches.loadingMore) return;
    pressed.current = true;
    const next = checkMore({
      limit,
      checked: records.projects.length,
      named: records.named,
    });
    setLimit(next.limit);
    if (next.readMoreProjects && launches.hasMore) launches.loadMore();
  };
  const listFailed = launches.data === undefined && launches.isError;
  const failed = list ? list.failed.length > 0 : false;
  // Try again found the records, or every project is checked: its button is gone, so focus goes to the section's heading.
  const anyFailed = listFailed || failed;
  const wasFailed = useRef(anyFailed);
  const wasPress = useRef(coverage.press);
  useEffect(() => {
    const was = wasFailed.current;
    const hadPress = wasPress.current;
    wasFailed.current = anyFailed;
    wasPress.current = coverage.press;
    const gone = (was && !anyFailed) || (hadPress && !coverage.press);
    if (gone && pressed.current) {
      pressed.current = false;
      if (focusLost(document.activeElement, document.body)) heading()?.focus();
    }
  }, [anyFailed, coverage.press, heading]);

  if (listFailed)
    return (
      <div className="flex flex-col gap-2" data-testid="your-shares-failed">
        <p className="text-sm">{RECORDS_FAILED}</p>
        <Button
          className="self-start"
          onClick={() => {
            pressed.current = true;
            void launches.refetch();
          }}
          size="sm"
          type="button"
          variant="outline"
        >
          Try again
        </Button>
      </div>
    );
  if (!list)
    return (
      <p className="text-sm text-muted-foreground" role="status">
        Looking for the projects you hold Shares in…
      </p>
    );
  // A list that stopped short says how far it got; otherwise "none" only when certain, or where to look.
  const note = coverage.words === null ? listNote(list) : null;
  return (
    <>
      {list.held.length > 0 ? (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {list.held.map((held) => (
            <Row held={held} key={held.project.coordinate} ready={ready} />
          ))}
        </ul>
      ) : null}
      {failed ? (
        <div
          className="flex flex-wrap items-center gap-2"
          data-testid="your-shares-failed"
        >
          <p className="text-sm">
            {failedWords(list.failed.map((p) => p.name))}
          </p>
          <Button
            onClick={() => {
              pressed.current = true;
              records.retry();
            }}
            size="sm"
            type="button"
            variant="outline"
          >
            Try again
          </Button>
        </div>
      ) : null}
      {note ? (
        <p className="text-sm" data-testid="your-shares-note">
          {note}
        </p>
      ) : null}
      <div
        className="flex flex-wrap items-center gap-2"
        data-testid="your-shares-coverage"
      >
        <p aria-live="polite" className="text-sm">
          {coverage.words}
        </p>
        {coverage.press ? (
          <Button onClick={pressMore} size="sm" type="button" variant="outline">
            {CHECK_MORE}
          </Button>
        ) : null}
      </div>
      {list.held.length > 0 ? (
        <p className="text-sm text-muted-foreground">{NOT_A_RETURN}</p>
      ) : null}
    </>
  );
}

/** Whether this build and server draw "Your Shares" on the portfolio page: a pot network, and a server that signs records. */
export function yourSharesListShown(): boolean {
  return (
    potNetwork() !== null &&
    serverRelaySigner() !== null &&
    holderActionsOffered(potSwitches())
  );
}

/**
 * "Your Shares" on the portfolio page; nothing on a build with no pot network or a server that signs no records.
 * `walletAskedElsewhere` when another card on the page already asks for the wallet: then the section is drawn only once the
 * wallet shows an account, so "Connect" is offered once.
 */
export function YourSharesList({
  walletAskedElsewhere = false,
}: {
  walletAskedElsewhere?: boolean;
}) {
  const network = potNetwork();
  const signer = serverRelaySigner();
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  if (!network || !signer || !yourSharesListShown()) return null;
  const section = (body: ReactNode) => (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3"
      data-testid="your-shares-list"
    >
      <h2
        className="flex items-center gap-2 text-lg font-semibold tracking-tight outline-none"
        id={headingId}
        ref={heading}
        tabIndex={-1}
      >
        <PiggyBank aria-hidden className="h-5 w-5" />
        Your Shares
      </h2>
      {body}
    </section>
  );
  const held = (ready: PotReady) => (
    <Held
      chainId={network.chainId}
      heading={() => heading.current}
      ready={ready}
      signer={signer}
    />
  );
  return walletAskedElsewhere ? (
    <PotGate chainId={network.chainId} quiet what="see your Shares">
      {(ready) => section(held(ready))}
    </PotGate>
  ) : (
    section(
      <PotGate chainId={network.chainId} what="see your Shares">
        {held}
      </PotGate>,
    )
  );
}
