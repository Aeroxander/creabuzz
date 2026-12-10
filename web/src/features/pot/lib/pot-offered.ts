/**
 * What a project's pot offers on this build: whether its Money card is drawn, whether a person may back it, and whether
 * a holder may act on what they hold. Three questions, kept apart on purpose, because the answers differ.
 *
 * The pot has its own switch: the network the build names (`pot-network.ts`). The old pool's switch (`VITE_INVESTING`,
 * `investing-offered.ts`) still shows the card where it did, so a build that names no pot network behaves as it always
 * has. The server's word (`BUZZ_INVESTING`) can stop new money going in, with no rebuild. It can never stop a holder
 * leaving: someone who holds Shares takes out whatever the switch says.
 *
 * The three rules are pure: every input is an argument. `potSwitches` is the one place the build's settings and the
 * server's word become those inputs, so the page and the test read them the same way. Alias-free on purpose:
 * `pot-offered.test.mjs` drives it under `node --test`.
 */

import {
  freshnessOf,
  type ProjectNumbers,
} from "@creaton/core/pot/record/numbers.ts";
import { doorShutWords } from "@creaton/core/pot/record/pot-words.ts";

import { type ChainEnv, viteEnv } from "../../launchpad/chain-config.ts";
import { investingSwitchOn } from "../../launchpad/lib/investing-offered.ts";
import { serverInvesting } from "../../../shared/lib/server-settings.ts";
import { potNetwork } from "./pot-network.ts";

/**
 * The switches the three rules read, from the build's settings and what the server said about investing (true, false,
 * or null when it said nothing). Callers leave both out; the test gives its own.
 */
export function potSwitches(
  env: ChainEnv | undefined = viteEnv(),
  server: boolean | null = serverInvesting(),
): {
  /** The old switch, as `investingSwitchOn()` answers it (the server's word, else the build's). */
  investingSwitch: boolean;
  /** The build names a pot network (`potNetwork() !== null`). */
  potNetworkNamed: boolean;
  /** What the server said about investing: true, false, or null when it said nothing. */
  serverInvesting: boolean | null;
} {
  return {
    investingSwitch: investingSwitchOn(env, server),
    potNetworkNamed: potNetwork(env) !== null,
    serverInvesting: server,
  };
}

/** What the card's rule reads. */
interface PotCardInputs {
  /** The project's record names a pot. */
  namesPot: boolean;
  /** The key the server signs its own records with is known: without it no record can be believed. */
  signerKnown: boolean;
  /** The old switch, as `investingSwitchOn()` answers it (the server's word, else the build's). */
  investingSwitch: boolean;
  /** The build names a pot network (`potNetwork() !== null`). */
  potNetworkNamed: boolean;
}

/**
 * Whether the project's Money card is drawn at all: the record names a pot, the server's signing key is known, and
 * either switch is on. With a pot network named the card shows even where the server says investing is off: the figures
 * are for reading, and a holder needs them to leave.
 */
export function potCardShown({
  namesPot,
  signerKnown,
  investingSwitch,
  potNetworkNamed,
}: PotCardInputs): boolean {
  return namesPot && signerKnown && (investingSwitch || potNetworkNamed);
}

/**
 * Whether a person may back a project (put money in): the build names a pot network, and the server has not said
 * investing is off. A server that says nothing leaves it on; only a plain no closes it.
 */
export function backOffered({
  potNetworkNamed,
  serverInvesting,
}: {
  potNetworkNamed: boolean;
  /** What the server said about investing: true, false, or null when it said nothing. */
  serverInvesting: boolean | null;
}): boolean {
  return potNetworkNamed && serverInvesting !== false;
}

/**
 * Whether a holder may act on what they hold (see it, take it out): the build names a pot network. That is all it asks.
 * It takes no investing switch, so no setting of one can hide the way out.
 */
export function holderActionsOffered({
  potNetworkNamed,
}: {
  potNetworkNamed: boolean;
}): boolean {
  return potNetworkNamed;
}

/**
 * Whether the record says the project takes new backing at `now` (unix seconds): it is less than a day old, the project
 * is open (not quiet or wound down) and its door is open. The Money card offers its Back box, and a row its Back button,
 * only then; a record that cannot say so offers neither.
 */
export function backingOpen(numbers: ProjectNumbers, now: number): boolean {
  return (
    freshnessOf(numbers, now).level !== "stale" &&
    doorShutWords(numbers, now) === null
  );
}
