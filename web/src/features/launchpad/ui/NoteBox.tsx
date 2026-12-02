import { useId, useState } from "react";

import { Button } from "@/shared/ui/button";

import { HELP_NOTE_MAX } from "../lib/help-request";
import { SendFailed } from "./TaskParts";

const NOTE_CLASS =
  "mt-1 w-full rounded-lg border border-black/15 bg-transparent px-2 py-1.5 text-sm text-black dark:border-white/15 dark:text-white";

/**
 * A short optional note with Send and Cancel: the offer box, and the team's reply box. Escape puts it away, as Cancel
 * does, except while a send is on its way.
 */
export function NoteBox({
  label,
  hint,
  placeholder,
  send,
  sending,
  busy,
  failed,
  onSend,
  onCancel,
  testId,
}: {
  label: string;
  /** Said under the label, before Send: what the person should know first. */
  hint?: string;
  placeholder: string;
  send: string;
  sending: string;
  busy: boolean;
  /** What to say when the last send failed, or null. */
  failed: string | null;
  onSend: (note: string) => void;
  onCancel: () => void;
  testId: string;
}) {
  const id = useId();
  const [note, setNote] = useState("");
  return (
    <form
      className="mt-2"
      data-testid={testId}
      onKeyDown={(e) => {
        // Escape puts the box away, as Cancel does. Not while a send is on its way: its result needs somewhere to land.
        if (e.key !== "Escape" || busy) return;
        e.stopPropagation();
        onCancel();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) onSend(note);
      }}
    >
      <label className="text-sm font-medium" htmlFor={id}>
        {label}
      </label>
      {hint ? (
        <p
          className="text-xs text-muted-foreground"
          data-testid={`${testId}-hint`}
          id={`${id}-hint`}
        >
          {hint}
        </p>
      ) : null}
      <textarea
        aria-describedby={hint ? `${id}-hint` : undefined}
        // biome-ignore lint/a11y/noAutofocus: the box opens because the person asked for it; typing starts in it
        autoFocus
        className={NOTE_CLASS}
        id={id}
        maxLength={HELP_NOTE_MAX}
        onChange={(e) => setNote(e.target.value)}
        placeholder={placeholder}
        rows={2}
        value={note}
      />
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <Button disabled={busy} size="sm" type="submit">
          {busy ? sending : send}
        </Button>
        <Button
          disabled={busy}
          onClick={onCancel}
          size="sm"
          type="button"
          variant="outline"
        >
          Cancel
        </Button>
      </div>
      {failed ? (
        <SendFailed onRetry={() => onSend(note)} testId={`${testId}-failed`}>
          {failed}
        </SendFailed>
      ) : null}
    </form>
  );
}
