/**
 * Minimal runtime stand-in for the `one` package during portable unit tests.
 *
 * `compat/tanstack-router.tsx` is imported by `tests/router.one.test.ts` for
 * its pure `hrefFor` helper, but the module also imports One's React runtime
 * (`Link`, `Slot`, hooks) at the top level. The real `one` package is supplied
 * by the One CLI, not by `node_modules`, so importing that file under plain Node
 * needs the bare specifier to resolve somewhere.
 *
 * These exports exist only so module evaluation can finish. Calling any of them
 * throws: the portable runner covers pure helpers, not One's UI/navigation
 * runtime. The router test never calls them.
 *
 * This module is resolved by `register-one-test.mjs`; it is not app source.
 */
function unavailable(api: string): never {
  throw new Error(
    `one.${api} is not available in the portable unit-test runner. ` +
      'This runner only supports pure helpers; use `one test` for One runtime behaviour.',
  )
}

export function Link(): never {
  return unavailable('Link')
}

export function Slot(): never {
  return unavailable('Slot')
}

export function useParams(): never {
  return unavailable('useParams')
}

export function usePathname(): never {
  return unavailable('usePathname')
}

export function useRouter(): never {
  return unavailable('useRouter')
}

export function useSearchParams(): never {
  return unavailable('useSearchParams')
}
