/**
 * What a project needs to be put on the network: the name and ticker its Shares get, and the id and key it is launched
 * under from the founder's wallet (the key the founder's record then names in its `chain-key` tag,
 * `../../launchpad/project-chain.ts`). Pure.
 */
import { chainKeyOf, projectIdOf } from "../../launchpad/project-chain.ts";

/** The parts of a project's own record a launch is made from: its address ("37001:<pubkey>:<id>") and its name. */
export interface LaunchProject {
  coordinate: string;
  name: string;
}

/** At most `max` bytes of `text` in UTF-8, never cutting a letter in half. */
function fitBytes(text: string, max: number): string {
  const encoder = new TextEncoder();
  let out = "";
  for (const letter of text) {
    if (encoder.encode(out + letter).length > max) break;
    out += letter;
  }
  return out;
}

/** The Shares' name: the project's name, 1 to 64 bytes (`Launcher.launch`), or "Shares" when it has no usable name. */
export function sharesName(name: string): string {
  const trimmed = fitBytes(name.trim().replace(/\s+/g, " "), 64);
  return trimmed || "Shares";
}

/** The Shares' ticker: the name's letters and digits in capitals, at most 11, or "SHARES". */
export function sharesSymbol(name: string): string {
  const letters = name
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase();
  return letters.slice(0, 11) || "SHARES";
}

/** The id and key a project is launched under from `founder`'s wallet. */
export function launchIdentity(
  project: Pick<LaunchProject, "coordinate">,
  founder: string,
) {
  const projectId = projectIdOf(project.coordinate);
  return { projectId, key: chainKeyOf(founder, projectId) };
}
