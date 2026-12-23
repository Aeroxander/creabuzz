// The list of contracts a passkey send may go to moved to `@creaton/core/pot/send/send-targets.ts` so the web app and
// this app share one copy; this shim keeps the old imports compiling and adds this build's own contracts.
import { knownSendTargets as coreKnownSendTargets } from "@creaton/core/pot/send/send-targets.ts";

export {
  forgetSendTargets,
  rememberSendTargets,
} from "@creaton/core/pot/send/send-targets.ts";

/** Every contract a passkey send may go to now, lower-case, with this build's Launcher, dollar (the faucet) and Router. */
export function knownSendTargets(
  env: Record<string, unknown> = import.meta.env,
): ReadonlySet<string> {
  return coreKnownSendTargets([
    env.VITE_CREATON_LAUNCHER,
    env.VITE_CREATON_DOLLAR,
    env.VITE_CREATON_ROUTER,
    env.VITE_CREATON_ITEM_STORE,
  ]);
}
