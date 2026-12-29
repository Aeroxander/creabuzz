/**
 * Node module hook for the portable gameweb unit-test runner.
 *
 * Loaded with `--import` before `--test`. It redirects the One-supplied bare
 * specifiers used by the pure tests to local shims in this directory:
 *
 *   one/test            -> one-test.ts   (expect/test on node:assert + node:test)
 *   one                 -> one.ts        (unused UI/runtime exports, throw on call)
 *   one/jsx-runtime     -> one-jsx-runtime.ts
 *   one/jsx-dev-runtime -> one-jsx-runtime.ts
 *
 * Node 24's synchronous `module.registerHooks` resolve hook runs before tsx's
 * tsconfig path mapping, which would otherwise point `one/test` at One's
 * `.d.ts` declaration files (type-only, so no runtime exports). tsx still
 * transforms the TypeScript and `.tsx` files and resolves all other imports
 * normally.
 *
 * This never locates or executes the `one` binary and never touches
 * node_modules.
 */
import { registerHooks } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

if (typeof registerHooks !== 'function') {
  throw new Error(
    `The portable gameweb unit tests need Node 24+ (module.registerHooks is unavailable in ${process.version}).`,
  )
}

const supportDir = path.dirname(fileURLToPath(import.meta.url))

function shimUrl(file) {
  return pathToFileURL(path.join(supportDir, file)).href
}

const resolutions = new Map([
  ['one/test', shimUrl('one-test.ts')],
  ['one', shimUrl('one.ts')],
  ['one/jsx-runtime', shimUrl('one-jsx-runtime.ts')],
  ['one/jsx-dev-runtime', shimUrl('one-jsx-runtime.ts')],
])

registerHooks({
  resolve(specifier, context, nextResolve) {
    const url = resolutions.get(specifier)
    if (url) return { url, shortCircuit: true }
    return nextResolve(specifier, context)
  },
})
