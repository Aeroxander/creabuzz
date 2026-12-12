// Breaks ONE guard of the real creaton-core code on purpose, for the "broken guard" leg of a proof (the proof must then fail).
// Used as `node --import ./scripts/moq-network-break.mjs <proof>` with `SPIKE_BREAK=hash|chain|seal`; without the variable it
// does nothing. The same three faults `storage-live-lib.mjs` can put into the web app's build, here for Node:
//   hash   `partMatches` (video-list.ts) says yes to every piece, so a viewer takes bytes that are not the ones a head names
//   chain  `checkNext` (live-head.ts) says yes to every head, so an old or repeated head is taken as the next one
//   seal   `LiveSealer.seal` (live-access.ts) hands the pieces back unsealed
// Scripts only; nothing here is shipped.
import { registerHooks } from "node:module";

const FAULTS = {
  hash: {
    file: "storage/video-list.ts",
    apply: (code) =>
      code.replace(
        /export function partMatches\(([^)]*)\): boolean \{/,
        "export function partMatches($1): boolean {\n  return true;",
      ),
  },
  chain: {
    file: "storage/live-head.ts",
    apply: (code) =>
      code.replace(
        "export function checkNext(",
        "export function checkNext(..._ignored) { return null; }\nfunction checkNextBroken(",
      ),
  },
  seal: {
    file: "storage/live-access.ts",
    apply: (code) =>
      code.replace(
        "async seal(n: number, parts: readonly Uint8Array[]): Promise<Uint8Array[]> {",
        "async seal(n: number, parts: readonly Uint8Array[]): Promise<Uint8Array[]> {\n    if (n > 0) return parts.map((part) => part.slice());",
      ),
  },
};

const which = process.env.SPIKE_BREAK;
if (which) {
  const fault = FAULTS[which];
  if (!fault) throw new Error(`no such guard to break: ${which}`);
  globalThis.__guardBroken = false;
  registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (!url.endsWith(fault.file) || result.source == null) return result;
      const text = Buffer.from(result.source).toString("utf8");
      const changed = fault.apply(text);
      if (changed === text) {
        throw new Error(`the guard to break was not found in ${fault.file}`);
      }
      globalThis.__guardBroken = true;
      return { ...result, source: changed };
    },
  });
}
