import { lazy, Suspense, useState } from "react";
import { useRequireAccount } from "../../lib/use-require-account";
import { nameOf, pictureOf, useProfiles } from "../../lib/profiles";
import { Avatar } from "../../ui/avatar";
import { Button } from "../../ui/button";
import { Card } from "../../ui/card";
import { useToast } from "../../ui/toast";
import type { ReportTarget } from "../room/room-records";
import type { Project } from "../project/project-record";
import { useGameMoments, useShareMoment } from "./use-games";

const ReportSheet = lazy(() =>
  import("../room/RoomSheets").then((module) => ({
    default: module.ReportSheet,
  })),
);

/** A small social surface on a game page: short notes about the game, with a report path. */
export function GameMoments({ project }: { project: Project }) {
  const moments = useGameMoments(project.coordinate);
  const share = useShareMoment();
  const requireAccount = useRequireAccount();
  const toast = useToast();
  const [text, setText] = useState("");
  const [reporting, setReporting] = useState<ReportTarget | null>(null);
  const [reportStarted, setReportStarted] = useState(false);
  const list = moments.data ?? [];
  const profiles = useProfiles(list.map((moment) => moment.pubkey)).data;

  const submit = (): void => {
    requireAccount(() => {
      const content = text.trim();
      if (content === "" || share.isPending) return;
      void (async () => {
        try {
          await share.mutateAsync({
            coordinate: project.coordinate,
            founder: project.author,
            content,
            recordId: project.id,
          });
          setText("");
          toast("Moment shared.", "done");
        } catch (error) {
          toast(
            error instanceof Error
              ? error.message
              : "Your moment was not shared. Try again.",
            "problem",
          );
        }
      })();
    });
  };

  return (
    <Card className="flex flex-col gap-3" data-testid="game-moments">
      <div>
        <h2 className="headline text-xl">Moments</h2>
        <p className="text-xs text-muted">
          A short note about this game. Anyone can read it; anyone can report
          it.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <textarea
          aria-label="Share a moment"
          className="min-h-20 w-full resize-y rounded-xl border border-white/15 bg-white/5 p-3 text-sm text-ink outline-none placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint-ink"
          data-testid="game-moment-input"
          maxLength={280}
          onChange={(event) => setText(event.target.value)}
          placeholder="What happened in your last round?"
          value={text}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-2xs text-muted">{text.trim().length}/280</span>
          <Button
            data-testid="game-moment-share"
            disabled={text.trim() === "" || share.isPending}
            onClick={submit}
            size="sm"
            variant="secondary"
          >
            {share.isPending ? "Sharing…" : "Share a moment"}
          </Button>
        </div>
      </div>
      {moments.isPending ? (
        <p className="text-xs text-muted">Reading moments…</p>
      ) : moments.isError ? (
        <p className="text-xs text-danger">
          Moments could not be read just now.
        </p>
      ) : list.length === 0 ? (
        <p className="text-xs text-muted" data-testid="game-moments-empty">
          No moments yet. Share the first one.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((moment) => {
            const name = nameOf(profiles, moment.pubkey);
            return (
              <li
                className="rounded-xl border border-white/10 p-3"
                data-testid={`game-moment-${moment.id.slice(0, 8)}`}
                key={moment.id}
              >
                <div className="flex items-center gap-2">
                  <Avatar
                    name={name}
                    picture={pictureOf(profiles, moment.pubkey)}
                    pubkey={moment.pubkey}
                    size="sm"
                  />
                  <span className="truncate text-sm font-semibold">{name}</span>
                  <button
                    className="ml-auto shrink-0 text-2xs font-semibold text-muted underline-offset-2 hover:text-ink hover:underline"
                    onClick={() =>
                      requireAccount(() => {
                        setReportStarted(true);
                        setReporting({ id: moment.id, pubkey: moment.pubkey });
                      })
                    }
                    type="button"
                  >
                    Report
                  </button>
                </div>
                <p className="whitespace-pre-wrap pt-2 text-sm">
                  {moment.content}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {reportStarted ? (
        <Suspense fallback={null}>
          <ReportSheet
            onOpenChange={(open) => {
              if (!open) setReporting(null);
            }}
            post={reporting}
            title="Report this moment"
          />
        </Suspense>
      ) : null}
    </Card>
  );
}
