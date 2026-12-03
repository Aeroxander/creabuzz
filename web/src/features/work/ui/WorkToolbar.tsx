/**
 * The Work page's filters: whose tasks, what size, which project, projects about AI agents. They wrap onto as many
 * rows as the screen needs, so every control is on the screen at 390px with no sideways scroll. Every control is a
 * native button or select with its own label, and "Clear" is always there while a filter is on: a filter can never
 * hide the way back.
 */

import { useId } from "react";

import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";
import { MoreInfo } from "@/shared/ui/more-info";

import { SIZE_FILTERS, type SizeFilter } from "../lib/open-work";
import type { Scope } from "../lib/work-board";

/** What "Open to agents" does: read with the toggle by a screen reader, and shown behind the info button beside it. */
const AGENTS_NOTE =
  "An agent account can offer on any request; this only narrows the list.";

const SCOPES: ReadonlyArray<{ id: Scope; label: string }> = [
  { id: "mine", label: "Mine" },
  { id: "projects", label: "My projects" },
];

function Segmented<T extends string>({
  label,
  options,
  value,
  onPick,
  testId,
}: {
  label: string;
  options: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onPick: (id: T) => void;
  testId: (id: T) => string;
}) {
  return (
    <fieldset className="m-0 inline-flex min-w-0 shrink-0 rounded-lg border border-border bg-muted/40 p-0.5">
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <button
          aria-pressed={value === option.id}
          className={cn(
            "h-8 whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring max-sm:min-h-11",
            value === option.id
              ? "bg-background text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground",
          )}
          data-testid={testId(option.id)}
          key={option.id}
          onClick={() => onPick(option.id)}
          type="button"
        >
          {option.label}
        </button>
      ))}
    </fieldset>
  );
}

export function WorkToolbar({
  signedIn,
  scope,
  onScope,
  size,
  onSize,
  projects,
  projectKey,
  onProject,
  agentsOnly,
  onAgentsOnly,
  filtersOn,
  onClear,
}: {
  signedIn: boolean;
  scope: Scope;
  onScope: (scope: Scope) => void;
  size: SizeFilter;
  onSize: (size: SizeFilter) => void;
  projects: ReadonlyArray<{ key: string; name: string }>;
  projectKey: string | null;
  onProject: (key: string | null) => void;
  agentsOnly: boolean;
  onAgentsOnly: (on: boolean) => void;
  filtersOn: boolean;
  onClear: () => void;
}) {
  const projectId = useId();
  const agentsNoteId = useId();
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-2 lg:max-w-full"
      data-testid="work-toolbar"
    >
      {signedIn ? (
        <Segmented
          label="Show"
          onPick={onScope}
          options={SCOPES}
          testId={(id) => `work-scope-${id}`}
          value={scope}
        />
      ) : null}
      <Segmented
        label="Show work of this size"
        onPick={onSize}
        options={SIZE_FILTERS}
        testId={(id) => `work-size-${id}`}
        value={size}
      />
      <div className="shrink-0">
        <label className="sr-only" htmlFor={projectId}>
          Project
        </label>
        <select
          className="h-9 max-w-[12rem] rounded-lg border border-border bg-background px-2 text-sm focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring max-sm:min-h-11"
          data-testid="work-project-filter"
          id={projectId}
          onChange={(e) => onProject(e.target.value || null)}
          value={projectKey ?? ""}
        >
          <option value="">All projects</option>
          {projects.map((project) => (
            <option key={project.key} value={project.key}>
              {project.name}
            </option>
          ))}
        </select>
      </div>
      <span className="sr-only" id={agentsNoteId}>
        {AGENTS_NOTE}
      </span>
      <Button
        aria-describedby={agentsNoteId}
        aria-pressed={agentsOnly}
        className="h-9 shrink-0 max-sm:min-h-11"
        data-testid="work-agents-only"
        onClick={() => onAgentsOnly(!agentsOnly)}
        type="button"
        variant={agentsOnly ? "default" : "outline"}
      >
        Open to agents
      </Button>
      <MoreInfo label="What is this?" testId="work-agents-info">
        {AGENTS_NOTE}
      </MoreInfo>
      {filtersOn ? (
        <div className="flex shrink-0 items-center gap-1">
          <span className="text-xs text-muted-foreground">Filters on</span>
          <Button
            className="max-sm:min-h-11"
            data-testid="work-clear-filters"
            onClick={onClear}
            size="sm"
            type="button"
            variant="ghost"
          >
            Clear
          </Button>
        </div>
      ) : null}
    </div>
  );
}
