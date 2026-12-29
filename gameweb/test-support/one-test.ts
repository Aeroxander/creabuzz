/**
 * Portable stand-in for One's `one/test` entrypoint.
 *
 * gameweb's pure unit tests import `{ expect, test }` from `one/test`. One's
 * implementation ships inside the `one` CLI/runtime, so a checkout without that
 * binary cannot resolve the module. This shim backs the two APIs the tests use
 * with Node's built-in test runner and assertion library, letting the same test
 * files run under Node 24 + tsx without One.
 *
 * Only `test(name, fn, { targets })` and `expect(value).toBe / .toEqual (and
 * their .not forms)` are implemented. `targets` is accepted for source
 * compatibility and ignored: these tests are pure Node tests, so there is no
 * native target to select.
 *
 * The module is resolved by `register-one-test.mjs`; it is not an npm package
 * and must not be imported by app code.
 */
import assert from 'node:assert/strict'
import { test as nodeTest } from 'node:test'

type TestBody = () => void | Promise<void>

export interface OneTestOptions {
  /** One runs tests only on the listed targets. Ignored here; all are headless/pure. */
  targets?: readonly string[]
}

/** Register a test with Node's test runner, awaiting async bodies like One does. */
export function test(
  name: string,
  body: TestBody,
  _options?: OneTestOptions,
): void {
  nodeTest(name, body)
}

export interface Matchers {
  /** Strict equality (Object.is), matching One's `.toBe`. */
  toBe(expected: unknown): void
  /** Deep equality with matching types, matching One's `.toEqual`. */
  toEqual(expected: unknown): void
}

export interface Expectation extends Matchers {
  readonly not: Matchers
}

/**
 * Jest/One-style expectation facade over `node:assert/strict`.
 *
 * `toBe` uses `strictEqual` (Object.is), so references, primitives, NaN and
 * -0 behave like One's `.toBe`. `toEqual` uses `deepStrictEqual`, which
 * compares own enumerable properties and types recursively; plain objects and
 * arrays in these tests are covered. `.not` is provided for the same two
 * matchers for completeness.
 */
export function expect(actual: unknown): Expectation {
  return {
    toBe(expected) {
      assert.strictEqual(actual, expected)
    },
    toEqual(expected) {
      assert.deepStrictEqual(actual, expected)
    },
    get not(): Matchers {
      return {
        toBe(expected) {
          assert.notStrictEqual(actual, expected)
        },
        toEqual(expected) {
          assert.notDeepStrictEqual(actual, expected)
        },
      }
    },
  }
}
