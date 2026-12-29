#!/usr/bin/env node
/**
 * Portable unit-test runner for gameweb's pure `tests/*.one.test.ts` files.
 *
 * These tests only import `{ expect, test }` from `one/test` plus pure helpers
 * from gameweb, the game packages and nostr-tools. One ships `one/test` inside
 * its CLI/runtime, so a checkout without the `one` binary could not run them.
 *
 * This script runs the same files with Node 24's built-in test runner and the
 * tsx already installed in gameweb:
 *
 *   node --import <tsx loader> \
 *        --import <test-support/register-one-test.mjs> \
 *        --test --test-reporter=spec <test files...>
 *
 * `test-support/register-one-test.mjs` resolves `one/test` (and the `one`
 * runtime import in the router test) to the local shims. No `one` binary is
 * located or executed, and no app/test source is modified.
 *
 * Usage (from gameweb/):
 *   node scripts/test-unit.mjs                    # all tests/*.one.test.ts
 *   node scripts/test-unit.mjs tests/router.one.test.ts
 *   pnpm test:unit
 *
 * Node 24+ is required. If the current `node` is older, the script re-executes
 * the checkout's Hermit Node 24 (`../bin/node`) when it is available, so the
 * npm/pnpm script also works before activating Hermit.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REQUIRED_NODE_MAJOR = 24
const scriptPath = fileURLToPath(import.meta.url)
const scriptsDir = path.dirname(scriptPath)
const projectRoot = path.resolve(scriptsDir, '..')
const testsDir = path.join(projectRoot, 'tests')
const hookPath = path.join(projectRoot, 'test-support', 'register-one-test.mjs')

const currentNodeMajor = Number(process.versions.node.split('.')[0])
if (currentNodeMajor < REQUIRED_NODE_MAJOR) {
  // Prefer the repo's pinned Hermit Node over the shell's default. This keeps
  // `pnpm test:unit` working without requiring `bin/activate-hermit` first.
  const hermitNode = path.resolve(projectRoot, '..', 'bin', 'node')
  if (process.env.GAMEWEB_TEST_UNIT_NODE_REEXEC !== '1' && existsSync(hermitNode)) {
    const reexec = spawnSync(
      hermitNode,
      [scriptPath, ...process.argv.slice(2)],
      {
        cwd: process.cwd(),
        env: { ...process.env, GAMEWEB_TEST_UNIT_NODE_REEXEC: '1' },
        stdio: 'inherit',
      },
    )
    if (reexec.error) {
      console.error(
        `Could not start the checkout's Node 24 at ${hermitNode}: ${reexec.error.message}`,
      )
      process.exit(1)
    }
    process.exit(reexec.status ?? 1)
  }
  console.error(
    `gameweb's portable unit tests need Node ${REQUIRED_NODE_MAJOR}+ (running ${process.version}).\n` +
      'Activate the repo toolchain (`. ./bin/activate-hermit`) or run with ' +
      '`../bin/node scripts/test-unit.mjs` from gameweb/.',
  )
  process.exit(1)
}

// Resolve tsx from gameweb's installed dependencies, not from PATH or a global
// install. It is already present through the workspace's existing lockfile.
let tsxLoaderUrl
try {
  const gamewebRequire = createRequire(path.join(projectRoot, 'package.json'))
  tsxLoaderUrl = pathToFileURL(gamewebRequire.resolve('tsx')).href
} catch {
  console.error(
    'gameweb test:unit needs tsx, which is not installed in gameweb/node_modules.\n' +
      'Install gameweb dependencies first (see gameweb/README.md), then re-run.',
  )
  process.exit(1)
}

if (!existsSync(hookPath)) {
  console.error(`Missing One test shim hook at ${hookPath}`)
  process.exit(1)
}

const requestedFiles = process.argv.slice(2)
const testFiles = requestedFiles.length
  ? requestedFiles.map((file) => path.resolve(process.cwd(), file))
  : readdirSync(testsDir)
      .filter((name) => name.endsWith('.one.test.ts'))
      .sort()
      .map((name) => path.join(testsDir, name))

if (testFiles.length === 0) {
  console.error(`No *.one.test.ts files found in ${testsDir}`)
  process.exit(1)
}

const missing = testFiles.filter((file) => !existsSync(file))
if (missing.length > 0) {
  console.error(`Test file(s) not found:\n${missing.map((file) => `  ${file}`).join('\n')}`)
  process.exit(1)
}

// node:test runs each file in its own child process and inherits --import, so
// every file gets a clean global environment (the identity tests replace
// globalThis.window themselves). --test-concurrency=1 keeps output ordered.
const result = spawnSync(
  process.execPath,
  [
    '--import',
    tsxLoaderUrl,
    '--import',
    pathToFileURL(hookPath).href,
    '--test',
    '--test-reporter=spec',
    '--test-concurrency=1',
    ...testFiles,
  ],
  { cwd: projectRoot, stdio: 'inherit' },
)

if (result.error) {
  console.error(`Failed to start the Node test runner: ${result.error.message}`)
  process.exit(1)
}
process.exit(result.status ?? 1)
