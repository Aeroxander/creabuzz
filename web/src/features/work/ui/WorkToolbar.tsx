/**
 * The Work page's one slim row of filters: whose tasks, what size, which project, projects about AI agents. Every
 * control is a native button or select with its own label, and "Clear" is always there while a filter is on: a filter
 * can never hide the way back.
 */

import { useId } from "react";

import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";

import { SIZE_FILTERS, type SizeFilter } from "../lib/open-work";
import type { Scope } from "../lib/work-board";
import { ScrollRow } from "./ScrollRow";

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
  const agentsNote = useId();
  return (
    <ScrollRow
      className="min-w-0 lg:max-w-full"
      data-testid="work-toolbar"
      rowClassName="flex items-center gap-2 overflow-x-auto lg:flex-wrap lg:overflow-visible"
      watch={`${scope}${size}${projectKey}${agentsOnly}${filtersOn}`}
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
      <Button
        aria-describedby={agentsNote}
        aria-pressed={agentsOnly}
        className="h-9 shrink-0 max-sm:min-h-11"
        data-testid="work-agents-only"
        onClick={() => onAgentsOnly(!agentsOnly)}
        type="button"
        variant={agentsOnly ? "default" : "outline"}
      >
        Open to agents
      </Button>
      <span className="sr-only" id={agentsNote}>
        An agent account can offer on any request; this only narrows the list.
      </span>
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
    </ScrollRow>
  );
}
