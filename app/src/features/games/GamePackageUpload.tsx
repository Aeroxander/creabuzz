import { uploadGamePackage, type UploadedGame } from "./upload-game";
import { useRef, useState } from "react";
import { useRequireAccount } from "../../lib/use-require-account";
import { Button } from "../../ui/button";

/**
 * The zip upload control on Make a game. It sits beside the Play link: a successful upload fills both the link and
 * the content package id, so the record points at the hosted client and the matchmaker knows where its server lives.
 */
export function GamePackageUpload({
  packageId,
  onUploaded,
}: {
  packageId?: string;
  onUploaded: (upload: UploadedGame) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const requireAccount = useRequireAccount();
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const choose = (file: File | undefined) => {
    if (!file || uploading) return;
    if (!requireAccount(() => {})) return;
    setProblem(null);
    setDone(null);
    setUploading(true);
    void (async () => {
      try {
        const upload = await uploadGamePackage(file);
        setDone(upload.manifest.name);
        onUploaded(upload);
      } catch (error) {
        setProblem(
          error instanceof Error
            ? error.message
            : "The game package did not upload. Try again.",
        );
      } finally {
        setUploading(false);
        if (inputRef.current) inputRef.current.value = "";
      }
    })();
  };

  return (
    <fieldset className="flex flex-col gap-2" data-testid="game-upload-field">
      <legend className="text-sm font-semibold text-ink">Upload a game</legend>
      <p className="text-xs text-muted">
        A zip with game.json and its client files. A multiplayer game also
        includes its server room.
      </p>
      <input
        accept=".zip,application/zip"
        className="sr-only"
        data-testid="game-upload"
        id="game-upload"
        onChange={(event) => choose(event.target.files?.[0])}
        ref={inputRef}
        type="file"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          size="sm"
          type="button"
          variant="secondary"
        >
          {uploading
            ? "Uploading…"
            : packageId
              ? "Replace game package"
              : "Choose game zip"}
        </Button>
        {packageId && !done ? (
          <span className="text-xs text-muted">
            A package is uploaded for this game.
          </span>
        ) : null}
        {done ? (
          <span className="text-xs text-muted" data-testid="game-upload-done">
            Uploaded {done}.
          </span>
        ) : null}
      </div>
      {problem ? (
        <p className="text-sm text-danger" role="alert">
          {problem}
        </p>
      ) : null}
    </fieldset>
  );
}
