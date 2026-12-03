/**
 * Theme bootstrap, loaded before the app bundle.
 *
 * Mirrors `ThemeProvider.getInitialTheme`: a stored "light" or "dark" choice
 * wins; "system" follows the OS preference; no choice (or anything unknown)
 * is light, the app's mint and lavender wash, whatever the OS says. Kept as a separate file
 * rather than an inline script so the document can carry a
 * Content-Security-Policy without a script hash. Storage key and semantics must
 * stay in step with `src/shared/theme/ThemeProvider.tsx`.
 */
(() => {
  var stored = null;
  try {
    stored = window.localStorage.getItem("buzz.theme");
  } catch {
    stored = null;
  }
  var dark =
    stored === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
      : stored === "dark";
  document.documentElement.classList.add(dark ? "dark" : "light");
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", dark ? "#120821" : "#eefbf5");
})();
