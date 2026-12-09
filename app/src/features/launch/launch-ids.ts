/**
 * The founder's own record again, now naming its launch (the record's `chain-key` tag,
 * `@creaton/core/launchpad/project-chain.ts`). Pure.
 *
 * The Shares' name and ticker and the id and key a project is launched under moved to
 * `@creaton/core/pot/launch/launch-ids.ts` so the web app and this app share one copy; they are re-exported here so the
 * old imports keep compiling.
 */
import { withChainKey } from "@creaton/core/launchpad/project-chain.ts";
import { KIND_LAUNCH_RECORD } from "@creaton/core/kinds.ts";
import type { Project } from "../project/project-record";

export {
  launchIdentity,
  sharesName,
  sharesSymbol,
} from "@creaton/core/pot/launch/launch-ids.ts";

/**
 * The founder's record again, now naming its launch: every other tag and the content are kept, and it is signed after
 * the newest version so it replaces it.
 */
export function recordWithLaunch(
  project: Project,
  key: string,
  now: number = Math.floor(Date.now() / 1000),
): { kind: number; tags: string[][]; content: string; created_at: number } {
  return {
    kind: KIND_LAUNCH_RECORD,
    tags: withChainKey(project.event.tags, key),
    content: project.event.content,
    created_at: Math.max(now, project.updatedAt + 1),
  };
}
