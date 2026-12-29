/**
 * Minimal stand-in for One's JSX runtime under the portable test runner.
 *
 * One's tsconfig sets `jsxImportSource: "one"`, so JSX in `.tsx` modules can
 * compile to imports from `one/jsx-runtime` instead of `react/jsx-runtime`.
 * tsx currently emits React's runtime, but mapping these specifiers keeps the
 * runner working if that changes or another tsconfig supplies the One import
 * source. React is already installed in gameweb for the app's components.
 *
 * Only needed at module evaluation time; the portable tests exercise pure
 * functions, not component rendering.
 */
import * as reactRuntime from 'react/jsx-runtime'
import * as reactDevRuntime from 'react/jsx-dev-runtime'

export const Fragment = reactRuntime.Fragment
export const jsx = reactRuntime.jsx
export const jsxs = reactRuntime.jsxs
export const jsxDEV = reactDevRuntime.jsxDEV
