/**
 * The small pieces every section of the Agent wallet card shares: a read that failed with its Try again, a sentence under a
 * field, the recovery file's Save press with its "I saved this file" tick, a file chooser that reads only a small file, and the
 * place focus goes back to when a dialog closes.
 */

import { type RefObject, useEffect, useId, useState } from "react";

import { Button } from "@/shared/ui/button";

import type { useReadRetry } from "../../pot/use-read-retry";
import { ADDRESS_WORDS, SAVE_GATE_WORDS } from "../lib/pq-card-words";

/** The id of the wallet's sections once it exists: where focus goes when the press that made the wallet is gone. */
export const WALLET_BODY_ID = "agent-wallet-body";

/** A sentence about a read that failed, with the press that asks again. */
export function ReadFailed({
  words,
  retry,
  testId,
  label = "Try again",
}: {
  words: string;
  retry: ReturnType<typeof useReadRetry>;
  testId: string;
  label?: string;
}) {
  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
      <p className="text-sm" role="alert">
        {words}
      </p>
      <Button
        className="self-start"
        onClick={retry.retry}
        size="sm"
        type="button"
        variant="outline"
      >
        {label}
      </Button>
    </div>
  );
}

/** The wallet's address in plain view with a Copy press: the agent's setup needs it. */
export function WalletAddress({ account }: { account: string }) {
  const id = useId();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(account);
      setState("copied");
    } catch {
      setState("failed");
    }
  };
  return (
    <div className="flex flex-col gap-1" data-testid="agent-address">
      <p className="text-sm font-medium" id={`${id}-label`}>
        {ADDRESS_WORDS.label}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="break-all text-sm" data-testid="agent-address-value">
          {account}
        </code>
        <Button
          aria-describedby={`${id}-label`}
          data-testid="agent-address-copy"
          onClick={() => void copy()}
          size="sm"
          type="button"
          variant="outline"
        >
          {state === "copied" ? ADDRESS_WORDS.copied : ADDRESS_WORDS.copy}
        </Button>
      </div>
      {state === "failed" ? (
        <p
          className="text-sm text-destructive"
          data-testid="agent-address-failed"
          role="alert"
        >
          {ADDRESS_WORDS.copyFailed}
        </p>
      ) : null}
    </div>
  );
}

/** A sentence under a field that names what is wrong with it. */
export function FieldProblem({
  id,
  words,
  testId,
}: {
  id: string;
  words: string | undefined;
  testId: string;
}) {
  if (!words) return null;
  return (
    <p
      className="text-sm text-destructive"
      data-testid={testId}
      id={id}
      role="alert"
    >
      {words}
    </p>
  );
}

/** Hands a file's text to the browser to save. False when the browser could not be asked to. */
function downloadText(file: { name: string; text: string }): boolean {
  try {
    const url = URL.createObjectURL(
      new Blob([file.text], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
    return true;
  } catch {
    return false;
  }
}

/**
 * The text of a small file the person chose, or null when it is too big (nothing is read of it) or cannot be read. A file of
 * these kinds is a few thousand characters; the limit keeps a wrong, large file from being read at all.
 */
export async function readSmallFile(
  file: File,
  maxBytes = 65_536,
): Promise<string | null> {
  if (file.size > maxBytes) return null;
  try {
    return await file.text();
  } catch {
    return null;
  }
}

/**
 * The recovery file's Save press and the tick that says it was saved. The tick is the person's own word on top of the
 * press, never instead of it: it cannot be ticked until Save was pressed for this file, and a new file (a new key) turns
 * the press and the tick off again. What it guards (making the wallet, starting a recovery) stays off until it is ticked.
 */
export function SaveFileGate({
  idPrefix,
  words,
  saveLabel,
  savedLabel,
  file,
  saved,
  onSaved,
  saveRef,
  testId,
}: {
  idPrefix: string;
  words: string;
  saveLabel: string;
  savedLabel: string;
  file: { name: string; text: string };
  saved: boolean;
  onSaved: (saved: boolean) => void;
  saveRef?: RefObject<HTMLButtonElement | null>;
  testId: string;
}) {
  const id = useId();
  // The text Save was pressed for: a different file (a new draft) is a file nobody saved.
  const [pressedFor, setPressedFor] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const pressed = pressedFor === file.text;
  useEffect(() => {
    if (saved && !pressed) onSaved(false);
  }, [saved, pressed, onSaved]);
  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
      <p className="text-sm" id={`${id}-words`}>
        {words}
      </p>
      <Button
        aria-describedby={`${id}-words`}
        className="self-start"
        data-testid={`${testId}-save`}
        onClick={() => {
          const ok = downloadText(file);
          setFailed(!ok);
          setPressedFor(ok ? file.text : null);
        }}
        ref={saveRef}
        size="sm"
        type="button"
        variant="outline"
      >
        {saveLabel}
      </Button>
      {failed ? (
        <p
          className="text-sm text-destructive"
          data-testid={`${testId}-save-failed`}
          role="alert"
        >
          {SAVE_GATE_WORDS.failed}
        </p>
      ) : null}
      <label
        className="flex items-center gap-2 text-sm"
        htmlFor={`${idPrefix}-${id}`}
      >
        <input
          aria-describedby={pressed ? undefined : `${id}-press-first`}
          checked={saved && pressed}
          data-testid={`${testId}-saved`}
          disabled={!pressed}
          id={`${idPrefix}-${id}`}
          onChange={(event) => onSaved(event.target.checked)}
          type="checkbox"
        />
        {savedLabel}
      </label>
      {pressed ? null : (
        <p
          className="text-sm text-muted-foreground"
          data-testid={`${testId}-press-first`}
          id={`${id}-press-first`}
        >
          {SAVE_GATE_WORDS.pressFirst}
        </p>
      )}
    </div>
  );
}

/**
 * Where focus goes when a dialog closes: the press that opened it while that press is still there, else `fallback` (a
 * press that goes away once its step landed must not leave focus on the page).
 */
export function returnTo(
  elementId: RefObject<string>,
  fallback: RefObject<HTMLElement | null>,
): RefObject<HTMLElement | null> {
  return {
    get current() {
      return (
        (elementId.current
          ? document.getElementById(elementId.current)
          : null) ?? fallback.current
      );
    },
  };
}

/**
 * Where focus goes after a dialog closes: the first of `targets` that is on the page and can take focus. A press that is
 * turned off by what its step did (its amount was cleared) or taken away cannot, so the next place stands in.
 */
export function firstFocusable(
  ...targets: RefObject<HTMLElement | null>[]
): RefObject<HTMLElement | null> {
  return {
    get current() {
      for (const target of targets) {
        const element = target.current;
        if (element && !(element as HTMLButtonElement).disabled) return element;
      }
      return null;
    },
  };
}
