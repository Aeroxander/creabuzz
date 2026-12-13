// What a profile build lets through to Vite: the environment of the build (`buildEnv`) and the files Vite would read besides it
// (`envFilesInTheWay`). Kept apart from build-profile.mjs so tests can hold each rule on its own.
import { existsSync } from "node:fs";
import { join } from "node:path";

/** The names a production build of Vite reads from files in the web folder, when they are not already in the environment. */
export const VITE_ENV_FILES = [
  ".env",
  ".env.local",
  ".env.production",
  ".env.production.local",
];

/**
 * The environment `pnpm build` runs in: the shell's own, minus every `VITE_*` and `CREATON_*` name (a stray variable must not
 * change what is built), plus the profile's settings, which win.
 */
export function buildEnv(processEnv, builtEnv) {
  const clean = Object.fromEntries(
    Object.entries(processEnv).filter(
      ([name]) => !/^(VITE_|CREATON_)/.test(name),
    ),
  );
  return { ...clean, ...builtEnv };
}

/**
 * The env files in `webDir` that Vite would read into a production build. A name the build's own environment does not set would
 * come from them (a developer's `.env.local` with `VITE_ENABLE_MAINNET=true`, say), past every check on the profile's settings, so
 * the profile build refuses to run while one is there.
 */
export function envFilesInTheWay(webDir) {
  return VITE_ENV_FILES.filter((name) => existsSync(join(webDir, name)));
}
