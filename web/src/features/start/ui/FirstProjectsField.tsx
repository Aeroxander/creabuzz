import { Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  TextAreaField,
  TextField,
} from "@/features/launchpad/ui/decision-fields";
import { Button } from "@/shared/ui/button";

import {
  MAX_FIRST_PROJECTS,
  type ProjectDraft,
  type ProjectPart,
  emptyProject,
  formatWhole,
} from "../lib/contributor-project";

/** A work area's size as a sentence part: grouped digits when it is a whole number, else as typed. */
const sharesText = (shares: string) => {
  const text = shares.trim().replace(/[,_\s]/g, "");
  return /^\d+$/.test(text) ? formatWhole(BigInt(text)) : shares.trim();
};

/**
 * The first work areas: what people can work on from the first day, each a small card with its name and what finished
 * work looks like. How many Shares an area can award starts at the most for one area and is changed from a line on the
 * card, so most founders never see the box. One is enough; a team from the Projects board gets one per role (D84). Up to
 * eight; more can be voted in later.
 */
export function FirstProjectsField({
  projects,
  cap,
  onChange,
  problemIndex,
  problem = null,
  problemPart = null,
}: {
  projects: ProjectDraft[];
  /** The per-project limit, used as a new project's size. */
  cap: string;
  onChange: (projects: ProjectDraft[]) => void;
  /** The project a problem is about, outlined. */
  problemIndex: number | null;
  /** What is wrong with it, said under the box it is about. */
  problem?: string | null;
  /** Which box of that work area the problem is about; its name when not said. */
  problemPart?: ProjectPart | null;
}) {
  // The problem goes under one box only, the one it is about, which is also the box marked invalid and focused.
  const errorAt = (index: number, part: ProjectPart) =>
    problem !== null &&
    (problemIndex ?? 0) === index &&
    (problemPart ?? "name") === part
      ? problem
      : null;
  const update =
    (index: number, field: keyof ProjectDraft) => (value: string) =>
      onChange(
        projects.map((project, i) =>
          i === index ? { ...project, [field]: value } : project,
        ),
      );
  const several = projects.length > 1;
  // The areas whose size box is open; a box with a problem is open whatever this says.
  const [sized, setSized] = useState<ReadonlySet<number>>(new Set());
  // Where the keyboard goes once the list has changed: the new area's name, the one before a removed area, or Add.
  const next = useRef<number | "add" | null>(null);
  const root = useRef<HTMLFieldSetElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the list's length changes, to move the keyboard
  useEffect(() => {
    const target = next.current;
    next.current = null;
    if (target === null) return;
    const field =
      target === "add"
        ? root.current?.querySelector<HTMLElement>(
            '[data-testid="contributor-project-add"]',
          )
        : root.current?.querySelector<HTMLElement>(
            `[data-testid="${nameTestId(target)}"]`,
          );
    field?.focus();
  }, [projects.length]);

  return (
    <fieldset
      className="m-0 flex flex-col gap-3 p-0"
      data-testid="contributor-projects"
      ref={root}
    >
      <legend className="sr-only">
        {several ? "First work areas" : "First work area"}
      </legend>
      {projects.map((project, index) => {
        const area = project.name.trim() || `work area ${index + 1}`;
        const sizeOpen = sized.has(index) || errorAt(index, "shares") !== null;
        return (
          <fieldset
            className={`m-0 flex min-w-0 flex-col gap-3 rounded-lg border p-3 sm:p-4 ${problemIndex === index ? "border-destructive" : ""}`}
            data-testid={`contributor-project-${index}`}
            // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity until named, and are only added or removed at the end or by button
            key={index}
          >
            <legend className="sr-only">Work area {index + 1}</legend>
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1 max-sm:[&_input]:h-11">
                <TextField
                  error={errorAt(index, "name")}
                  label={several ? `Work area ${index + 1}` : "Work area name"}
                  onChange={update(index, "name")}
                  placeholder="Bug reports"
                  testId={nameTestId(index)}
                  value={project.name}
                />
              </div>
              {several ? (
                <Button
                  aria-label={`Remove ${area}`}
                  className="mt-6 shrink-0"
                  data-testid={`contributor-project-remove-${index}`}
                  onClick={() => {
                    next.current = index > 0 ? index - 1 : "add";
                    setSized(new Set());
                    onChange(projects.filter((_, i) => i !== index));
                  }}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  <Trash2 aria-hidden className="h-4 w-4" />
                </Button>
              ) : null}
            </div>
            <TextAreaField
              error={errorAt(index, "check")}
              hint={index === 0 ? "Can't be changed later." : undefined}
              label="What does done look like?"
              onChange={update(index, "check")}
              placeholder="e.g. The pages are published and reviewed"
              rows={2}
              testId={
                index === 0
                  ? "contributor-project-check"
                  : `contributor-project-check-${index}`
              }
              value={project.check}
            />
            {sizeOpen ? (
              <div className="max-w-xs max-sm:[&_input]:h-11">
                <TextField
                  error={errorAt(index, "shares")}
                  inputMode="numeric"
                  label="Shares this area can award"
                  onChange={update(index, "shares")}
                  testId={`contributor-project-shares-${index}`}
                  value={project.shares}
                />
              </div>
            ) : (
              <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                <span data-testid={`contributor-project-size-${index}`}>
                  Up to {sharesText(project.shares)} Shares
                </span>
                <Button
                  aria-label={`Change the Shares for ${area}`}
                  className="h-auto px-1 py-0.5 text-xs text-primary-ink underline max-sm:h-11"
                  data-testid={`contributor-project-change-${index}`}
                  onClick={() => {
                    setSized((was) => new Set(was).add(index));
                    // The box that appears takes the keyboard: the button that was pressed is gone.
                    requestAnimationFrame(() =>
                      root.current
                        ?.querySelector<HTMLElement>(
                          `[data-testid="contributor-project-shares-${index}"]`,
                        )
                        ?.focus(),
                    );
                  }}
                  size="sm"
                  type="button"
                  variant="link"
                >
                  Change
                </Button>
              </p>
            )}
          </fieldset>
        );
      })}
      {projects.length < MAX_FIRST_PROJECTS ? (
        <Button
          className="self-start max-sm:w-full"
          data-testid="contributor-project-add"
          onClick={() => {
            next.current = projects.length;
            onChange([...projects, emptyProject(cap)]);
          }}
          size="sm"
          type="button"
          variant="outline"
        >
          <Plus aria-hidden className="mr-1 h-4 w-4" /> Add another work area
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground">Up to 8 to start.</p>
      )}
    </fieldset>
  );
}

const nameTestId = (index: number) =>
  index === 0
    ? "contributor-project-name"
    : `contributor-project-name-${index}`;
