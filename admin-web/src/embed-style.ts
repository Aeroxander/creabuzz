/// The class on the wrapper inside the shadow root; it stands in for `<body>`.
export const EMBED_ROOT_CLASS = "admin-embed";

/// The class the embedded page's content region carries; it takes the `main`
/// rules (the host page already owns the one `<main>`).
export const EMBED_MAIN_CLASS = "admin-embed-main";

/// The standalone stylesheet is written for a whole document: it styles
/// `:root` and `body`, and bare elements (`a`, `button`, `h1`...). In a shadow
/// tree `:root` and `body` match nothing, so they are re-aimed at the shadow
/// host and the wrapper; the bare element rules already stay inside the tree.
/// Everything else in the file is left exactly as the standalone page has it.
export function adaptStylesheetForShadow(css: string): string {
  // The three selectors are found where a rule can start (the start of the file, after a block closes, after a media
  // query opens) so this works on the file as written and as a build minifies it (`main{...}`).
  const adapted = css.replace(
    /(^|[{}]\s*)(:root|body|main)(?=\s*\{)/g,
    (_, before: string, selector: string) =>
      `${before}${
        selector === ":root"
          ? ":root,\n:host"
          : selector === "body"
            ? `.${EMBED_ROOT_CLASS}`
            : `main,\n.${EMBED_MAIN_CLASS}`
      }`,
  );
  return `${adapted}\n${EMBED_OVERRIDES}`;
}

/// What the standalone page gets from its document and the embedded one has to
/// say itself: the host element fills the space its page gives it and does not
/// inherit the page's text settings, and the dashboard fills it instead of
/// the viewport.
const EMBED_OVERRIDES = `
:host {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  font-size: medium;
  line-height: normal;
  letter-spacing: normal;
  text-align: start;
}

.${EMBED_ROOT_CLASS} {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
}

.${EMBED_ROOT_CLASS} .app {
  flex: 1 0 auto;
  min-height: 0;
}
`;
