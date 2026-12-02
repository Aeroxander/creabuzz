/**
 * What a need says in the Work page's "Needs you" strip: one short line, the one word on its button, and the subject
 * in a few words for the button's spoken name. The long sentences of `needWords` (`launchpad/lib/project-state.ts`)
 * stay for Home's next step, Notifications and Your projects.
 *
 * Pure and alias-free: `need-lines.test.mjs` drives it under `node --test`.
 */

import type { Need } from "../../launchpad/lib/project-state.ts";

export interface NeedLine {
  /** The line, as short as a row: "Check: Record the sign-up screen". */
  text: string;
  /** The one word on its button. */
  action: string;
  /** What it is about, for the button's spoken name; empty when the line says it all. */
  subject: string;
}

const plural = (count: number, one: string, many: string) =>
  count === 1 ? one : many;

export function needLine(need: Need): NeedLine {
  switch (need.kind) {
    case "check":
      return {
        text: `Check: ${need.what}`,
        action: "Check",
        subject: need.what,
      };
    case "offers": {
      const text = `${need.count} ${plural(need.count, "offer", "offers")}`;
      return { text, action: "Reply", subject: text };
    }
    case "task-yes":
      return {
        text: `Yes or no: ${need.what}`,
        action: "Answer",
        subject: need.what,
      };
    case "invitation":
      return { text: "Join the team", action: "Answer", subject: "" };
    case "task-due":
      return {
        text: `${need.late ? "Late" : "Due soon"}: ${need.what}`,
        action: "Open",
        subject: need.what,
      };
    case "update-due":
      return { text: "Update due", action: "Post", subject: "" };
    case "leave-by":
      return { text: "Stay or leave", action: "Open", subject: "" };
    case "round-claim":
      return { text: "Backing is open", action: "Open", subject: "" };
  }
}

/** The button's spoken name: the need's kind and project first, then its subject. */
export function needLabel(need: Need, project: string): string {
  const { action, subject } = needLine(need);
  return `Needs you: ${action}, ${project}${subject ? ` - ${subject}` : ""}`;
}
