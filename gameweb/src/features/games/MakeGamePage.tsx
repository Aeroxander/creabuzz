import { readFailureWords } from "../../core/client/readable-error.ts";
import { userPubkey } from "../../core/client/identity.ts";
import { KIND_LAUNCH_RECORD } from "../../core/kinds.ts";
import {
  GAME_COLORS,
  GAME_LIMITS,
  GAME_MODES,
  type GameColor,
} from "../../core/project/game.ts";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "../../../compat/tanstack-router.tsx";
import { LogIn } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { BackHeader } from "../../app/BackHeader";
import { useAccount } from "../../lib/account";
import { track } from "../../lib/analytics";
import { publishAsUser, read } from "../../lib/relay";
import { uploadPicture } from "../../lib/upload";
import { useRequireAccount } from "../../lib/use-require-account";
import { Button, ButtonLink } from "../../ui/button";
import { Card } from "../../ui/card";
import { cn } from "../../ui/cn";
import { EmptyState } from "../../ui/empty-state";
import { Field } from "../../ui/field";
import { RetryAction } from "../account/RetryAction";
import { projectRef, type Project } from "../project/project-record";
import { useProject } from "../project/use-project";
import { projectId } from "../start/start-record";
import { GAME_PALETTES } from "./GameArt";
import { GamePackageUpload } from "./GamePackageUpload";
import { cleanPicture } from "../pictures/clean-picture";
import { gameContentBase } from "./upload-game";
import { GAME_COLOR_LABEL, GAME_MODE_LABEL } from "./game-words";
import {
  EMPTY_GAME_DRAFT,
  editGameTemplate,
  gameDraftFromProject,
  gameDraftProblems,
  newGameTemplate,
  type GameDraft,
} from "./make-record";

const MAX_NAME = 80;
const MAX_PITCH = 140;

/** Make a game (no `editRef`) or edit a game the founder already made (`editRef`). */
export function MakeGamePage({ editRef }: { editRef?: string }) {
  if (!editRef) return <GameForm project={null} />;
  return <EditLoader editRef={editRef} />;
}

function EditLoader({ editRef }: { editRef: string }) {
  const read = useProject(editRef);
  const { pubkey } = useAccount();
  if (read.isPending) {
    return (
      <main className="screen mx-auto flex max-w-lg flex-col gap-4">
        <BackHeader title="Edit game" />
        <Card className="h-64 animate-pulse" />
      </main>
    );
  }
  if (read.isError || !read.data) {
    return (
      <main className="screen mx-auto flex max-w-lg flex-col gap-4">
        <BackHeader title="Edit game" />
        <EmptyState
          action={
            read.isError ? (
              <RetryAction
                error={read.error}
                onRetry={() => void read.refetch()}
              />
            ) : null
          }
          title="This game is not here"
        >
          {read.isError
            ? readFailureWords(read.error).text
            : "The link may be wrong, or its maker took the project down."}
        </EmptyState>
      </main>
    );
  }
  const project = read.data;
  if (!project.game) {
    return (
      <main className="screen mx-auto flex max-w-lg flex-col gap-4">
        <BackHeader title="Edit game" />
        <EmptyState
          action={
            <ButtonLink
              params={{ ref: projectRef(project) }}
              to="/p/$ref"
              variant="secondary"
            >
              Open the project
            </ButtonLink>
          }
          title="This project is not a game yet"
        >
          It has no play link to change.
        </EmptyState>
      </main>
    );
  }
  if (!pubkey) {
    return (
      <main className="screen mx-auto flex max-w-lg flex-col gap-4">
        <BackHeader title="Edit game" />
        <EmptyState
          action={
            <ButtonLink
              search={{ next: `/make?ref=${projectRef(project)}` }}
              to="/welcome"
            >
              Sign in
            </ButtonLink>
          }
          icon={<LogIn size={26} />}
          title="Sign in to change this game"
        >
          A game can only be changed by its maker.
        </EmptyState>
      </main>
    );
  }
  if (pubkey !== project.author) {
    return (
      <main className="screen mx-auto flex max-w-lg flex-col gap-4">
        <BackHeader title="Edit game" />
        <EmptyState
          action={
            <ButtonLink
              params={{ ref: projectRef(project) }}
              to="/g/$ref"
              variant="secondary"
            >
              Open the game
            </ButtonLink>
          }
          title="This is not your game"
        >
          Only its maker can change it.
        </EmptyState>
      </main>
    );
  }
  return <GameForm key={project.coordinate} project={project} />;
}

function Option({
  active,
  children,
  onClick,
  label,
}: {
  active: boolean;
  children: ReactNode;
  onClick: () => void;
  label?: string;
}) {
  return (
    <button
      aria-label={label}
      aria-pressed={active}
      className={cn(
        "min-h-10 rounded-xl border px-3 text-sm font-semibold transition-colors",
        active
          ? "border-mint-ink bg-mint/20 text-ink"
          : "border-white/20 bg-white/5 text-muted hover:text-ink",
      )}
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  );
}

function GameForm({ project }: { project: Project | null }) {
  const editing = project !== null;
  const [draft, setDraft] = useState<GameDraft>(() =>
    project ? gameDraftFromProject(project) : EMPTY_GAME_DRAFT,
  );
  const [tried, setTried] = useState(0);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [coverBusy, setCoverBusy] = useState(false);
  const [coverProblem, setCoverProblem] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const requireAccount = useRequireAccount();
  const problems: Partial<Record<keyof GameDraft, string>> =
    tried > 0 ? gameDraftProblems(draft) : {};
  useEffect(() => {
    if (tried > 0) {
      const first = formRef.current?.querySelector('[aria-invalid="true"]') as
        | { focus?: () => void }
        | null;
      first?.focus?.();
    }
  }, [tried]);
  const set = <K extends keyof GameDraft>(field: K, value: GameDraft[K]) =>
    setDraft((current) => ({ ...current, [field]: value }));
  const setUrl = (url: string) =>
    setDraft((current) => ({ ...current, url, package: undefined }));
  const pickCover = async (file: File): Promise<void> => {
    setCoverBusy(true);
    setCoverProblem(null);
    try {
      const clean = await cleanPicture(file);
      const uploaded = await uploadPicture(clean.bytes, clean.mime);
      set("cover", uploaded.url);
    } catch (error) {
      setCoverProblem(
        error instanceof Error
          ? error.message
          : "That cover could not be uploaded. Try another image.",
      );
    } finally {
      setCoverBusy(false);
    }
  };

  const save = async () => {
    setSending(true);
    setProblem(null);
    try {
      const now = Math.floor(Date.now() / 1000);
      if (project) {
        await publishAsUser(
          editGameTemplate(project, draft, now),
          "Your changes were not saved. Try again.",
        );
        track("publish_succeeded", { game: project.coordinate });
        await queryClient.invalidateQueries();
        void navigate({
          to: "/g/$ref",
          params: { ref: projectRef(project) },
        });
        return;
      }
      const me = userPubkey();
      const mine = await read({
        kinds: [KIND_LAUNCH_RECORD],
        authors: [me],
        limit: 200,
      });
      const taken = new Set(
        mine.flatMap((event) =>
          event.tags.filter((tag) => tag[0] === "d").map((tag) => tag[1]),
        ),
      );
      const id = projectId(draft.name, (candidate) => taken.has(candidate));
      await publishAsUser(
        newGameTemplate(id, draft, now),
        "Your game was not saved. Try again.",
      );
      track("publish_succeeded", { game: id });
      await queryClient.invalidateQueries();
      void navigate({
        to: "/g/$ref",
        params: { ref: projectRef({ id, author: me }) },
      });
    } catch (error) {
      setProblem(
        error instanceof Error
          ? error.message
          : "Your game was not saved. Try again.",
      );
      setSending(false);
    }
  };

  return (
    <main
      className="screen mx-auto flex max-w-lg flex-col gap-5"
      data-testid="make-game-page"
    >
      <BackHeader title={editing ? "Edit game" : "Make a game"} />
      <p className="-mt-2 text-muted">
        {editing
          ? "Change what Play shows for this game."
          : "A game is a project with somewhere to play it. It shows on Play as soon as you save. Play links are not reviewed first."}
      </p>
      <form
        className="flex flex-col gap-5"
        data-testid="make-game-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (sending) return;
          if (Object.keys(gameDraftProblems(draft)).length > 0) {
            setTried((n) => n + 1);
            return;
          }
          requireAccount(() => void save());
        }}
        ref={formRef}
      >
        <Field
          autoComplete="off"
          count={{ used: draft.name.length, max: MAX_NAME }}
          label="Name"
          onChange={(event) => set("name", event.target.value)}
          problem={problems.name}
          value={draft.name}
        />
        <Field
          autoComplete="off"
          count={{ used: draft.pitch.length, max: MAX_PITCH }}
          hint="One line under the name."
          label="What is it?"
          onChange={(event) => set("pitch", event.target.value)}
          problem={problems.pitch}
          value={draft.pitch}
        />
        <Field
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          hint="The https link where the game runs. It opens in a frame on the game page; the site needs to allow that."
          label="Play link"
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://"
          problem={problems.url}
          spellCheck={false}
          type="url"
          value={draft.url}
        />
        {gameContentBase() ? (
          <GamePackageUpload
            onUploaded={(upload) =>
              setDraft((current) => ({
                ...current,
                url: upload.url,
                package: upload.id,
                mode: upload.manifest.server ? "multi" : current.mode,
              }))
            }
            packageId={draft.package}
          />
        ) : null}
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-semibold text-ink">
            Cover image
          </legend>
          {draft.cover ? (
            <img
              alt=""
              className="aspect-[16/10] w-full rounded-2xl object-cover"
              src={draft.cover}
            />
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <label className="button-secondary inline-flex min-h-10 cursor-pointer items-center rounded-xl border border-white/20 bg-white/5 px-3 text-sm font-semibold text-ink hover:bg-white/10">
              <input
                accept="image/*"
                className="sr-only"
                data-testid="game-cover-input"
                disabled={coverBusy || sending}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void pickCover(file);
                }}
                type="file"
              />
              {coverBusy
                ? "Uploading…"
                : draft.cover
                  ? "Change cover"
                  : "Choose cover"}
            </label>
            {draft.cover ? (
              <button
                className="text-xs font-semibold text-muted underline-offset-2 hover:text-ink hover:underline"
                onClick={() => set("cover", "")}
                type="button"
              >
                Remove cover
              </button>
            ) : null}
          </div>
          {coverProblem ? (
            <p className="text-xs text-danger">{coverProblem}</p>
          ) : null}
          <p className="text-xs text-muted">
            Optional. A wide image for Play cards; without one, your colour and
            mark draw the card.
          </p>
        </fieldset>
        <Field
          autoComplete="off"
          hint="Up to five, separated by commas."
          label="Topics"
          onChange={(event) => set("topics", event.target.value)}
          placeholder="puzzle, co-op"
          value={draft.topics}
        />
        <Field
          autoComplete="off"
          count={{
            used: draft.controls.trim().length,
            max: GAME_LIMITS.controls,
          }}
          hint="Optional: keys, mouse or touch."
          label="How to play"
          onChange={(event) => set("controls", event.target.value)}
          problem={problems.controls}
          value={draft.controls}
        />

        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-semibold text-ink">Players</legend>
          <div className="flex gap-2">
            {GAME_MODES.map((mode) => (
              <Option
                active={draft.mode === mode}
                key={mode}
                onClick={() => set("mode", mode)}
              >
                {GAME_MODE_LABEL[mode]}
              </Option>
            ))}
          </div>
        </fieldset>

        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-semibold text-ink">
            Colour and mark
          </legend>
          <div className="flex flex-wrap gap-2">
            {GAME_COLORS.map((color: GameColor) => {
              const palette = GAME_PALETTES[color];
              return (
                <button
                  aria-label={GAME_COLOR_LABEL[color]}
                  aria-pressed={draft.color === color}
                  className={cn(
                    "h-11 w-11 rounded-2xl border-2 transition-transform",
                    draft.color === color
                      ? "scale-110 border-white"
                      : "border-transparent opacity-80 hover:opacity-100",
                  )}
                  key={color}
                  onClick={() => set("color", color)}
                  style={{
                    background: `linear-gradient(135deg, ${palette.from}, ${palette.to})`,
                  }}
                  type="button"
                />
              );
            })}
            <span className="self-center text-xs text-muted">
              {GAME_COLOR_LABEL[draft.color]} draws the card. No picture to
              load.
            </span>
          </div>
          <Field
            autoComplete="off"
            hint="One or two characters drawn on the card."
            label="Mark"
            maxLength={8}
            onChange={(event) => set("mark", event.target.value)}
            placeholder="🎮"
            value={draft.mark}
          />
        </fieldset>

        {problem ? (
          <p className="text-sm text-danger" role="alert">
            {problem}
          </p>
        ) : null}
        <Button block data-testid="game-save" disabled={sending} type="submit">
          {sending ? "Saving…" : editing ? "Save changes" : "Put it on Play"}
        </Button>
      </form>
    </main>
  );
}
