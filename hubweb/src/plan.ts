import type { HubPlan, HubPlanDiff, HubPlanProvenance } from "./protocol";

/**
 * Pure presentation and state logic for the prompt planner's plan card.
 *
 * Nothing here touches the DOM or Three.js: the HUD renders the text these
 * helpers return, main.ts uses the predicates to decide when a plan is stale
 * or must be cleared, and unit tests pin the wording and lifecycle rules.
 */

export type PlanUiPhase =
  | "idle"
  | "thinking"
  | "ready"
  | "clarify"
  | "stale"
  | "notice"
  | "error";

export interface PlanUiState {
  phase: PlanUiPhase;
  prompt: string;
  plan: HubPlan | null;
  error: string | null;
  notice: string | null;
  confirming: boolean;
  busy: "apply" | "cancel" | null;
  canAskAgain: boolean;
}

export interface PlanDiffLine {
  kind: "added" | "removed" | "changed";
  text: string;
}

export interface PlanCardModel {
  planId: string;
  prompt: string;
  badge: string;
  summary: string;
  notes: string[];
  question: string | null;
  suggestions: string[];
  diffLines: PlanDiffLine[];
  countLine: string;
  warnings: string[];
  requiresConfirm: boolean;
  confirmText: string | null;
  stale: boolean;
  isClarify: boolean;
}

export const PLAN_STALE_NOTICE = "The world changed — ask again.";

export function formatPlanNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 100) / 100;
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  return String(normalized);
}

export function formatPlanCoords(x: number, z: number): string {
  return `(${formatPlanNumber(x)}, ${formatPlanNumber(z)})`;
}

/** One plain-words line per diff entry, with kind and coordinates. */
export function planDiffLines(diff: HubPlanDiff): PlanDiffLine[] {
  const lines: PlanDiffLine[] = [];
  for (const item of diff.added) {
    lines.push({
      kind: "added",
      text: `+ ${item.kind} at ${formatPlanCoords(item.x, item.z)}`,
    });
  }
  for (const item of diff.removed) {
    lines.push({
      kind: "removed",
      text: `− ${item.kind} ${item.id} at ${formatPlanCoords(item.x, item.z)}`,
    });
  }
  for (const item of diff.changed) {
    const parts: string[] = [];
    if (item.fields.includes("x") || item.fields.includes("z")) {
      parts.push(
        `position ${formatPlanCoords(item.before.x, item.before.z)} → ${formatPlanCoords(item.after.x, item.after.z)}`,
      );
    }
    if (item.fields.includes("yaw")) {
      parts.push(
        `yaw ${formatPlanNumber(item.before.yaw)}° → ${formatPlanNumber(item.after.yaw)}°`,
      );
    }
    if (item.fields.includes("scale")) {
      parts.push(
        `scale ${formatPlanNumber(item.before.scale)} → ${formatPlanNumber(item.after.scale)}`,
      );
    }
    if (item.fields.includes("color")) {
      parts.push(`colour ${item.before.color} → ${item.after.color}`);
    }
    lines.push({
      kind: "changed",
      text: `~ ${item.kind} ${item.id}: ${parts.length > 0 ? parts.join(", ") : "updated"}`,
    });
  }
  return lines;
}

export function planCountLine(diff: HubPlanDiff): string {
  return `Props ${diff.propCountBefore} → ${diff.propCountAfter}`;
}

/** Provider/confidence badge: "Instant parser · exact", "AI plan · 86 %". */
export function planProviderBadge(
  plan: Pick<HubPlan, "provider" | "confidence">,
): string {
  const confidence = Number.isFinite(plan.confidence)
    ? Math.min(1, Math.max(0, plan.confidence))
    : 0;
  const pct = Math.round(confidence * 100);
  if (plan.provider === "llm") return `AI plan · ${pct} %`;
  return confidence >= 0.995
    ? "Instant parser · exact"
    : `Instant parser · ${pct} %`;
}

export function planConfirmText(
  plan: Pick<HubPlan, "diff" | "confidence">,
): string | null {
  const removed = plan.diff.removed;
  const seeds = removed.filter((prop) => prop.id.startsWith("seed-")).length;
  if (removed.length >= 2) {
    const seedPart =
      seeds > 0
        ? `, including ${seeds} original seed${seeds === 1 ? "" : "s"}`
        : "";
    return `This removes ${removed.length} props${seedPart}. Apply anyway?`;
  }
  if (removed.length === 1) {
    return seeds > 0
      ? "This removes 1 prop, including an original seed. Apply anyway?"
      : "This removes 1 prop. Apply anyway?";
  }
  const confidence = Number.isFinite(plan.confidence)
    ? Math.min(1, Math.max(0, plan.confidence))
    : 0;
  const pct = Math.round(confidence * 100);
  return `The planner is only ${pct}% sure about this plan. Apply anyway?`;
}

export function planIsStale(plan: HubPlan, currentRevision: number): boolean {
  return plan.stale === true || plan.baseRevision !== currentRevision;
}

/** True when a revision change invalidates a displayed plan (another player edited). */
export function planNeedsClear(
  plan: HubPlan | null,
  previousRevision: number,
  nextRevision: number,
): boolean {
  if (plan === null) return false;
  if (previousRevision === nextRevision) return false;
  return plan.baseRevision !== nextRevision;
}

export function derivePlanPhase(input: {
  plan: HubPlan | null;
  thinking: boolean;
  stale: boolean;
  error: string | null;
  notice: string | null;
}): PlanUiPhase {
  if (input.plan !== null) {
    if (input.stale) return "stale";
    return input.plan.status === "needs_clarification" ? "clarify" : "ready";
  }
  if (input.thinking) return "thinking";
  if (input.error !== null && input.error.length > 0) return "error";
  if (input.notice !== null && input.notice.length > 0) return "notice";
  return "idle";
}

export function planCardModel(
  plan: HubPlan,
  currentRevision: number,
): PlanCardModel {
  const stale = planIsStale(plan, currentRevision);
  const isClarify = plan.status === "needs_clarification";
  return {
    planId: plan.planId,
    prompt: plan.prompt,
    badge: isClarify ? "Needs clarification" : planProviderBadge(plan),
    summary: plan.summary,
    notes: [...plan.notes],
    question: plan.question ?? null,
    suggestions: [...(plan.suggestions ?? [])],
    diffLines: planDiffLines(plan.diff),
    countLine: planCountLine(plan.diff),
    warnings: [...plan.warnings],
    requiresConfirm: plan.requiresConfirm,
    confirmText: plan.requiresConfirm ? planConfirmText(plan) : null,
    stale,
    isClarify,
  };
}

/** History-list provenance label for a revision committed from a plan. */
export function describeRevisionPlan(plan: HubPlanProvenance): string {
  return plan.provider === "llm" ? "AI plan" : "Template plan";
}

export function revisionPlanTitle(plan: HubPlanProvenance): string {
  const confidence = Number.isFinite(plan.confidence)
    ? Math.min(1, Math.max(0, plan.confidence))
    : 0;
  const pct = Math.round(confidence * 100);
  const model = plan.model ? ` (${plan.model})` : "";
  return `${describeRevisionPlan(plan)}${model} · ${pct}% confidence`;
}

const PLAN_ERROR_COPY: Record<string, string> = {
  prompt_empty: "Type a prompt first.",
  prompt_too_long: "Prompts can be at most 280 characters.",
  muted: "You are muted by a host moderator.",
  plan_rate_limited: "The planner is busy. Wait a moment and try again.",
  planner_disabled: "The prompt planner is disabled on this host.",
  use_rollback_command:
    "Use undo or Restore in World history — plans cannot roll back the world.",
  unrecognized_prompt:
    "That prompt wasn't recognized. Try “make the benches blue” or “remove all the trees”.",
  plan_too_large:
    "That plan is too large. Try splitting it into smaller requests.",
  plan_too_destructive:
    "That plan removes too many props. Use Restore in World history instead.",
  plan_protected_prop: "That prop is protected and can't be removed by a plan.",
  plan_stale: PLAN_STALE_NOTICE,
  plan_expired: "That plan expired. Ask again.",
  plan_consumed: "That plan was already applied.",
  plan_cancelled: "That plan was cancelled.",
  plan_not_ready: "That plan isn't ready yet.",
  plan_not_found: "That plan no longer exists. Ask again.",
  plan_not_owner: "That plan belongs to another player.",
  storage_unavailable:
    "The host couldn't save the change. Nothing changed — try again.",
  planner_timeout: "The planner took too long. Try again or rephrase.",
  planner_invalid_json:
    "The planner returned something unusable. Try rephrasing.",
  planner_invalid_output:
    "The planner returned something unusable. Try rephrasing.",
  planner_unavailable: "The planner could not be reached. Try again.",
  invalid_payload: "The host couldn't read that request.",
  invalid_plan_response: "The host sent an unreadable plan. Try again.",
  not_connected: "Not connected to the hub yet.",
};

const PLAN_ERROR_PREFERS_LOCAL: ReadonlySet<string> = new Set([
  "prompt_empty",
  "muted",
  "plan_rate_limited",
  "planner_disabled",
  "use_rollback_command",
  "plan_stale",
  "plan_expired",
  "plan_consumed",
  "plan_cancelled",
  "plan_not_ready",
  "plan_not_found",
  "plan_not_owner",
  "storage_unavailable",
  "planner_timeout",
  "planner_invalid_json",
  "planner_invalid_output",
  "planner_unavailable",
  "invalid_payload",
  "invalid_plan_response",
  "not_connected",
]);

/** Readable copy for a failed plan command or `hub:plan` failure event. */
export function describePlanError(reason?: string, message?: string): string {
  const code = reason?.trim() ?? "";
  const server = message?.trim() ?? "";
  if (code === "plan_stale") return PLAN_STALE_NOTICE;
  if (code.startsWith("planner_http_")) {
    const status = code.slice("planner_http_".length);
    return `The planner service returned an error (HTTP ${status}). Try again.`;
  }
  const fixed = PLAN_ERROR_COPY[code];
  if (fixed !== undefined && PLAN_ERROR_PREFERS_LOCAL.has(code)) return fixed;
  if (server.length > 0 && server !== code) return server;
  if (fixed !== undefined) return fixed;
  return "The plan failed. Try again.";
}
