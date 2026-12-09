// Moved to `@creaton/core/pot/runner/runner.ts` (the send) and `runner-words.ts` (its words) so the web app and this app
// share one copy; this shim keeps the old imports compiling.
export { runnerSend } from "@creaton/core/pot/runner/runner.ts";
export {
  doneWords,
  PAIR_WORDS,
} from "@creaton/core/pot/runner/runner-words.ts";
