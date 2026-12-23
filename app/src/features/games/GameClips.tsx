import { relayHttpBaseUrl } from "@creaton/core/client/relay-url.ts";
import { type PostPicture, picturesOf } from "@creaton/core/social/pictures.ts";
import { lazy, Suspense, useEffect, useState } from "react";
import { uploadPicture } from "../../lib/upload";
import { useRequireAccount } from "../../lib/use-require-account";
import { type CleanPicture, cleanPicture } from "../pictures/clean-picture";
import { nameOf, pictureOf, useProfiles } from "../../lib/profiles";
import { Avatar } from "../../ui/avatar";
import { Button } from "../../ui/button";
import { Card } from "../../ui/card";
import { useToast } from "../../ui/toast";
import type { ReportTarget } from "../room/room-records";
import type { Project } from "../project/project-record";
import { useGameClips, useShareClip } from "./use-games";

const ReportSheet = lazy(() =>
  import("../room/RoomSheets").then((module) => ({
    default: module.ReportSheet,
  })),
);

/** A small social surface on a game page: short notes about the game, with a report path. */
export function GameClips({ project }: { project: Project }) {
  const clips = useGameClips(project.coordinate);
  const share = useShareClip();
  const requireAccount = useRequireAccount();
  const toast = useToast();
  const [text, setText] = useState("");
  const [reporting, setReporting] = useState<ReportTarget | null>(null);
  const [reportStarted, setReportStarted] = useState(false);
  const [picture, setPicture] = useState<{
    clean: CleanPicture;
    preview: string;
  } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [pictureProblem, setPictureProblem] = useState<string | null>(null);
  const list = clips.data ?? [];
  const profiles = useProfiles(list.map((clip) => clip.pubkey)).data;

  useEffect(() => {
    return () => {
      if (picture) URL.revokeObjectURL(picture.preview);
    };
  }, [picture]);

  const choosePicture = async (file: File): Promise<void> => {
    setPreparing(true);
    setPictureProblem(null);
    try {
      const clean = await cleanPicture(file);
      const preview = URL.createObjectURL(
        new Blob([clean.bytes as BlobPart], { type: clean.mime }),
      );
      setPicture((previous) => {
        if (previous) URL.revokeObjectURL(previous.preview);
        return { clean, preview };
      });
    } catch (error) {
      setPictureProblem(
        error instanceof Error
          ? error.message
          : "That picture could not be used. Try another one.",
      );
    } finally {
      setPreparing(false);
    }
  };

  const submit = (): void => {
    requireAccount(() => {
      const content = text.trim();
      if (content === "" || share.isPending) return;
      void (async () => {
        try {
          let pictures: PostPicture[] | undefined;
          if (picture) {
            const uploaded = await uploadPicture(
              picture.clean.bytes,
              picture.clean.mime,
            );
            pictures = [
              {
                url: uploaded.url,
                alt: "",
                mime: uploaded.type,
                sha256: uploaded.sha256,
                width: picture.clean.width,
                height: picture.clean.height,
              },
            ];
          }
          await share.mutateAsync({
            coordinate: project.coordinate,
            founder: project.author,
            content,
            recordId: project.id,
            ...(pictures ? { pictures } : {}),
          });
          setText("");
          setPicture((previous) => {
            if (previous) URL.revokeObjectURL(previous.preview);
            return null;
          });
          toast("Clip shared.", "done");
        } catch (error) {
          toast(
            error instanceof Error
              ? error.message
              : "Your clip was not shared. Try again.",
            "problem",
          );
        }
      })();
    });
  };

  return (
    <Card className="flex flex-col gap-3" data-testid="game-clips">
      <div>
        <h2 className="headline text-xl">Clips</h2>
        <p className="text-xs text-muted">
          A clip from this game: a short note and an optional picture. Anyone
          can read it; anyone can report it.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <textarea
          aria-label="Share a clip"
          className="min-h-20 w-full resize-y rounded-xl border border-white/15 bg-white/5 p-3 text-sm text-ink outline-none placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint-ink"
          data-testid="game-clip-input"
          maxLength={280}
          onChange={(event) => setText(event.target.value)}
          placeholder="What happened in your last round?"
          value={text}
        />
        {picture ? (
          <div className="flex items-start gap-2">
            <img
              alt=""
              className="h-24 w-24 rounded-xl object-cover"
              src={picture.preview}
            />
            <button
              className="text-xs font-semibold text-muted underline-offset-2 hover:text-ink hover:underline"
              onClick={() =>
                setPicture((previous) => {
                  if (previous) URL.revokeObjectURL(previous.preview);
                  return null;
                })
              }
              type="button"
            >
              Remove picture
            </button>
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs font-semibold text-muted underline-offset-2 hover:text-ink hover:underline">
            <input
              accept="image/*"
              className="sr-only"
              data-testid="game-clip-picture"
              disabled={preparing || share.isPending}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void choosePicture(file);
              }}
              type="file"
            />
            {preparing ? "Preparing picture…" : "Add a picture"}
          </label>
          <span className="text-2xs text-muted">{text.trim().length}/280</span>
          <Button
            data-testid="game-clip-share"
            disabled={text.trim() === "" || share.isPending}
            onClick={submit}
            size="sm"
            variant="secondary"
          >
            {share.isPending ? "Sharing…" : "Share a clip"}
          </Button>
        </div>
        {pictureProblem ? (
          <p className="text-xs text-danger">{pictureProblem}</p>
        ) : null}
      </div>
      {clips.isPending ? (
        <p className="text-xs text-muted">Reading clips…</p>
      ) : clips.isError ? (
        <p className="text-xs text-danger">Clips could not be read just now.</p>
      ) : list.length === 0 ? (
        <p className="text-xs text-muted" data-testid="game-clips-empty">
          No clips yet. Share the first one.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((clip) => {
            const name = nameOf(profiles, clip.pubkey);
            return (
              <li
                className="rounded-xl border border-white/10 p-3"
                data-testid={`game-clip-${clip.id.slice(0, 8)}`}
                key={clip.id}
              >
                <div className="flex items-center gap-2">
                  <Avatar
                    name={name}
                    picture={pictureOf(profiles, clip.pubkey)}
                    pubkey={clip.pubkey}
                    size="sm"
                  />
                  <span className="truncate text-sm font-semibold">{name}</span>
                  <button
                    className="ml-auto shrink-0 text-2xs font-semibold text-muted underline-offset-2 hover:text-ink hover:underline"
                    onClick={() =>
                      requireAccount(() => {
                        setReportStarted(true);
                        setReporting({ id: clip.id, pubkey: clip.pubkey });
                      })
                    }
                    type="button"
                  >
                    Report
                  </button>
                </div>
                <p className="whitespace-pre-wrap pt-2 text-sm">
                  {clip.content}
                </p>
                {picturesOf(clip, (url) =>
                  url.startsWith(relayHttpBaseUrl()),
                ).map((shown) => (
                  <img
                    alt={shown.alt}
                    className="mt-2 max-h-64 w-full rounded-xl object-cover"
                    key={shown.url}
                    src={shown.url}
                  />
                ))}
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
            title="Report this clip"
          />
        </Suspense>
      ) : null}
    </Card>
  );
}
