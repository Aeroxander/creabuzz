import { remixesOffered } from "@/features/launchpad/lib/remixes-offered";
import { TextField } from "@/features/launchpad/ui/decision-fields";

import { PITCH_MAX } from "../../lib/contributor-project";
import { RemixFields } from "../RemixFields";
import { Disclosure } from "./Disclosure";
import type { StepProps } from "./types";

/** Past this many characters a count under the sentence says how close it is to the limit. */
const COUNT_FROM = 100;

/** What is it called, and what is it, in a sentence. Where the build offers it, what it is built on, behind a disclosure. */
export function AboutStep({ draft, set, patch, errorFor }: StepProps) {
  const pitchLength = draft.pitch.trim().length;
  return (
    <div className="flex flex-col gap-4 max-sm:[&_input]:h-11">
      <TextField
        error={errorFor("name")}
        label="Project name"
        onChange={set("name")}
        testId="contributor-name"
        value={draft.name}
      />
      <TextField
        after={
          pitchLength > COUNT_FROM ? (
            <span
              className="self-end text-xs text-muted-foreground"
              data-testid="contributor-pitch-count"
            >
              {pitchLength} / {PITCH_MAX}
            </span>
          ) : null
        }
        error={errorFor("pitch")}
        label="What is it, and who is it for?"
        onChange={set("pitch")}
        testId="contributor-pitch"
        value={draft.pitch}
      />
      {remixesOffered() ? (
        <Disclosure
          defaultOpen={Boolean(draft.builtOn || draft.remixInvited)}
          label="Built on another project"
          testId="contributor-remix-disclosure"
        >
          <RemixFields draft={draft} onChange={patch} />
        </Disclosure>
      ) : null}
    </div>
  );
}
