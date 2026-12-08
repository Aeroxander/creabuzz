/**
 * Whether this build may take part in a project's money: the build names a test network, the project lives on it, and the
 * contracts its record names are that network's own. Pure: the build's network is handed in (`parsePotNetwork` of the build's
 * settings), so the phone app and the web app ask the same two questions of their own build.
 */
import type { PotNetwork } from "./network.ts";

/**
 * Whether a build for `network` can take part in a project on `chainId`: it names a test network and the project lives on
 * it. A build that names none offers no money step; one for another network says so.
 */
export function buildFits(
  network: PotNetwork | null,
  chainId: number,
): "yes" | "no-network" | "other" {
  if (!network) return "no-network";
  return network.chainId === chainId ? "yes" : "other";
}

/**
 * Whether a record's contracts belong to the build's network: the Launcher it names is the build's own, and so is its
 * dollar when the build names one. A record that names another Launcher or dollar (a redeploy this build does not know, or a
 * wrong record) is never sent money from: a press would go to contracts nobody here has looked at.
 *
 * A build that names no network has nothing to compare with, so this says yes for it: `buildFits` is what refuses that
 * build, and every money step stands behind it.
 */
export function recordFitsBuild(
  network: PotNetwork | null,
  numbers: { launcher: string; contracts: { dollar: string } },
): boolean {
  if (!network) return true;
  if (numbers.launcher.toLowerCase() !== network.launcher) return false;
  return (
    network.dollar === null ||
    numbers.contracts.dollar.toLowerCase() === network.dollar
  );
}
