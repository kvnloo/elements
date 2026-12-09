/**
 * Mobile only parses math into mdast (`@t3tools/shared/markdownMath`); it never serializes math to
 * HTML. `micromark-extension-llm-math` still imports `katex` for that unused HTML extension, so
 * Metro resolves `katex` here to keep the 0.6 MB library out of the startup bundle.
 */
function unavailable() {
  throw new Error(
    "katex is stubbed in the mobile bundle; math is parsed but never rendered to HTML.",
  );
}

module.exports = { renderToString: unavailable, render: unavailable, __esModule: false };
