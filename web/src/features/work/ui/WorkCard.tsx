/**
 * One card on the board: a request for help or a task, small enough to scan. The title is the one link (the whole card
 * is its click target); the project and the age sit above it, the size and why it is where it is below, and at most one
 * button at the bottom. Nothing is only on hover, and nothing is a drag: a task moves only by signed steps from the
 * right person, each on its own button or on the project's page.
 */

import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { dueWords, whenWords } from "@/features/launchpad/lib/record-date";
import { HELP_SIZE_LABEL } from "@/features/launchpad/lib/weekly-update";
import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";
import { UserAvatar } from "@/shared/ui/UserAvatar";

import type { CardAction, WorkCard as Card } from "../lib/work-board";
import { AcceptButton } from "./AcceptButton";
import { OfferInline } from "./OfferInline";
import { useWork } from "./work-context";

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

const ACTION_WORDS: Record<
  Exclude<CardAction, "offer" | "accept">,
  { label: string; name: (title: string) => string }
> = {
  open: { label: "Open", name: (title) => `Open: ${title}` },
  "hand-in": { label: "Hand in", name: (title) => `Hand in: ${title}` },
  "hand-in-again": {
    label: "Hand in again",
    name: (title) => `Hand in again: ${title}`,
  },
  check: { label: "Check", name: (title) => `Check task: ${title}` },
};

function WhenLine({ card }: { card: Card }) {
  const { now } = useWork();
  if (card.kind === "request")
    return <span>asked {whenWords(card.at, now)}</span>;
  if (card.late)
    return (
      <Chip tone="danger">
        {card.lateDays
          ? `Late ${card.lateDays} ${card.lateDays === 1 ? "day" : "days"}`
          : "Late"}
      </Chip>
    );
  if (card.due && card.closedAt === null)
    return <span>Due {dueWords(card.due, now)}</span>;
  if (card.closedAt !== null)
    return <span>{whenWords(card.closedAt, now)}</span>;
  return null;
}

function Chips({ card, offered }: { card: Card; offered: boolean }) {
  const work = useWork();
  const helperName = card.helper ? work.nameOf(card.helper) : "";
  const waiting = card.flags.includes("waiting-helper");
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
      <Chip data-testid="work-card-size">{HELP_SIZE_LABEL[card.size]}</Chip>
      {card.time ? <span>{card.time}</span> : null}
      {card.flags.includes("sent-back") ? (
        <Chip tone="warning">{card.stateLabel}</Chip>
      ) : null}
      {card.flags.includes("check-details") ? (
        <Chip tone="warning">Check details</Chip>
      ) : null}
      {card.flags.some(
        (flag) =>
          flag === "self-checked" ||
          flag === "given-up" ||
          flag === "cancelled",
      ) ? (
        <Chip>{card.stateLabel}</Chip>
      ) : null}
      {waiting ? <Chip>Waiting for {firstName(helperName)}</Chip> : null}
      {work.scope === "projects" && card.helper && !waiting ? (
        <span className="inline-flex items-center gap-1">
          <span aria-hidden>
            <UserAvatar avatarUrl={null} displayName={helperName} size="xs" />
          </span>
          {firstName(helperName)}
        </span>
      ) : null}
      {card.kind === "request" && offered ? (
        <Chip data-testid="work-card-offered" tone="success">
          You offered
        </Chip>
      ) : card.offers && card.offers.count > 0 ? (
        <span>
          {card.offers.count} {card.offers.count === 1 ? "offer" : "offers"}
        </span>
      ) : null}
    </div>
  );
}

function Action({
  card,
  offered,
  onSent,
}: {
  card: Card;
  offered: boolean;
  onSent: () => void;
}) {
  const work = useWork();
  const action = card.action;
  if (!action || (action === "offer" && offered)) return null;
  if (action === "offer") return <OfferInline card={card} onSent={onSent} />;
  const record = work.recordOf(card.project);
  if (action === "accept" && record)
    return <AcceptButton card={card} record={record} />;
  // A yes needs the project's record; without it the task's own page is the way.
  const words = ACTION_WORDS[action === "accept" ? "open" : action];
  return (
    <Button
      asChild
      size="sm"
      variant={action === "check" ? "default" : "outline"}
    >
      <Link
        aria-label={words.name(card.title)}
        data-testid={`work-card-${action === "accept" ? "open" : action}`}
        hash={card.hash}
        params={{ launchId: card.project.id }}
        search={{ author: card.project.author }}
        to="/launchpad/$launchId"
      >
        {words.label}
      </Link>
    </Button>
  );
}

export function WorkCard({ card }: { card: Card }) {
  const work = useWork();
  const [sent, setSent] = useState(false);
  const cardEl = useRef<HTMLDivElement | null>(null);
  const offered = sent || card.offers?.mine === true;
  const closed =
    card.flags.includes("given-up") || card.flags.includes("cancelled");
  const link = {
    hash: card.hash,
    params: { launchId: card.project.id },
    to: "/launchpad/$launchId",
  } as const;
  const titleClass =
    "line-clamp-2 break-words text-sm font-medium after:absolute after:inset-0 after:rounded-lg focus-visible:outline-hidden focus-visible:after:ring-2 focus-visible:after:ring-ring";
  return (
    <li
      data-card-id={card.key}
      data-state={card.state ?? undefined}
      data-task-id={card.taskId ?? undefined}
      data-testid={
        card.kind === "request" ? "work-open-item" : "work-yours-item"
      }
    >
      <div
        className={cn(
          "relative flex h-full flex-col gap-2 rounded-lg border border-border bg-card p-3 shadow-xs transition-colors hover:border-primary/40 motion-reduce:transition-none",
          card.needsYou && "ring-2 ring-primary/50",
          closed && "opacity-75",
        )}
        data-needs-you={card.needsYou ? "true" : undefined}
        data-testid="work-card"
        ref={cardEl}
      >
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 truncate" data-testid="work-card-project">
            {card.project.name}
          </span>
          <span className="shrink-0">
            <WhenLine card={card} />
          </span>
        </div>
        {card.kind === "request" ? (
          <Link
            {...link}
            className={titleClass}
            data-card-title
            search={{ author: card.project.author, tab: "updates" }}
          >
            {card.title}
          </Link>
        ) : (
          <Link
            {...link}
            className={titleClass}
            data-card-title
            search={{ author: card.project.author }}
          >
            {card.title}
          </Link>
        )}
        <Chips card={card} offered={offered} />
        {card.action && !(card.action === "offer" && offered) ? (
          <div className="relative z-10 flex flex-col items-start gap-1">
            <Action
              card={card}
              offered={offered}
              onSent={() => {
                setSent(true);
                work.announce("Offer sent");
                cardEl.current
                  ?.querySelector<HTMLElement>("[data-card-title]")
                  ?.focus();
              }}
            />
          </div>
        ) : null}
      </div>
    </li>
  );
}
