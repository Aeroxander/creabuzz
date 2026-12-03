/**
 * A board's rules, shown above its posts so everyone reads the same ones the moderators go by. The board's owners and
 * admins (and the community's) can write or change them; the server keeps them and says who changed them in the board's
 * moderation log.
 */

import { Pencil, ScrollText } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { failureWords } from "@/shared/lib/readable-error";
import { Chip } from "@/shared/ui/chip";
import { MoreInfo } from "@/shared/ui/more-info";
import { Button } from "@/shared/ui/button";

import { BOARD_RULES_MAX_CHARS } from "../lib/board-moderation";
import { BoardMarkdown } from "./BoardMarkdown";

/** The number of rules a board wrote as a list (`-`, `*`, `+` or `1.` items); null when the rules are plain text. */
export function ruleCount(rules: string): number | null {
  const items = rules
    .split("\n")
    .filter((line) => /^\s*(?:[-*+]|\d+[.)])\s+\S/.test(line));
  return items.length > 0 ? items.length : null;
}

export function BoardRules({
  rules,
  canEdit,
  onSave,
}: {
  rules: string;
  canEdit: boolean;
  onSave: (rules: string) => Promise<unknown>;
}) {
  const count = ruleCount(rules);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(rules);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (rules === "" && !canEdit) return null;

  const save = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await onSave(draft);
      setEditing(false);
      toast.success(draft.trim() === "" ? "Rules cleared." : "Rules saved.");
    } catch (error) {
      setProblem(
        failureWords(error, "Couldn't save the rules. Try again.").text,
      );
    } finally {
      setBusy(false);
    }
  };

  if (editing) {
    return (
      <form
        className="flex flex-col gap-2 rounded-xl border bg-card p-3"
        data-testid="board-rules-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-sm font-semibold" htmlFor="board-rules-box">
            Board rules
          </label>
          <MoreInfo label="What goes here">
            What is welcome here and what is not. Moderators go by these, and
            everyone sees them above the posts.
          </MoreInfo>
        </div>
        <textarea
          className="min-h-28 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"
          data-testid="board-rules-box"
          disabled={busy}
          id="board-rules-box"
          maxLength={BOARD_RULES_MAX_CHARS}
          onChange={(event) => setDraft(event.target.value)}
          value={draft}
        />
        {problem ? (
          <p className="text-xs text-destructive" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="flex gap-2">
          <Button
            data-testid="board-rules-save"
            disabled={busy}
            size="sm"
            type="submit"
          >
            {busy ? "Saving…" : "Save rules"}
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              setDraft(rules);
              setEditing(false);
            }}
            size="sm"
            type="button"
            variant="ghost"
          >
            Cancel
          </Button>
        </div>
      </form>
    );
  }

  if (rules === "") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed p-3">
        <Chip>No rules</Chip>
        <Button
          data-testid="board-rules-write"
          onClick={() => {
            setDraft("");
            setEditing(true);
          }}
          size="sm"
          variant="ghost"
        >
          <Pencil aria-hidden className="h-3.5 w-3.5" />
          Write rules
        </Button>
      </div>
    );
  }

  return (
    <details
      className="rounded-xl border bg-card p-3 text-sm"
      data-testid="board-rules"
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
        <Chip icon={ScrollText}>
          {count === null ? "Rules" : `Rules (${count})`}
        </Chip>
      </summary>
      <div className="mt-2">
        <BoardMarkdown text={rules} />
      </div>
      {canEdit ? (
        <Button
          className="mt-2"
          data-testid="board-rules-edit"
          onClick={() => {
            setDraft(rules);
            setEditing(true);
          }}
          size="sm"
          type="button"
          variant="ghost"
        >
          <Pencil aria-hidden className="h-3.5 w-3.5" />
          Edit rules
        </Button>
      ) : null}
    </details>
  );
}
