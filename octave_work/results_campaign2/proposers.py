"""Octave-X Campaign 2 proposers for t3code: profiling-driven algorithmic catalogs + speculative prep.

Every candidate is a set of catalog atoms applied in catalog order to the frozen base file.
Campaign 2 replaces blind micro-syntax guesses with V8 --cpu-prof & phase-profiled algorithmic atoms:
  - Target 1 (threadFindText.ts): lazy parentSuffixes (5.2% phase) + guarded link/code extractors,
    per-message skill sigil pre-check (1.3% CPU), skip remarkAssistantInsights when no insight marker,
    frozen unified processors, text-node fast path, hoisted closures & indexed loop.
  - Target 2 (markdownChunks.ts, 100% off PR #48941): charCode dispatch in blockCloser (~11% CPU)
    and opensNonParagraph (~5% CPU), single-scan whitespace/blank/indent/firstCode (~4% CPU),
    reuse per-line thematicBreak/atxHeading/isBlockQuote/lastSourceBlank predicates, fast LF-only
    indexOf line splitting, openedWrappers/withoutComments early returns, quote-block skip,
    dash-guarded table delimiter check, and guarded setext/list/html regexes.
"""
from __future__ import annotations

import difflib
import hashlib
import itertools
import os
import re
import subprocess
import tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent

# ============================================================================== Target 1: threadFindText.ts
LAZY_OLD = """  const resolvedPaths = (hrefs: string[]) =>
    hrefs.flatMap((href) => {
      const resolved = resolveMarkdownFileLink(href, cwd, cwd, homeDirectory);
      return resolved ? [resolved.position.path] : [];
    });
  const paths = [
    ...resolvedPaths(
      extractMarkdownLinkHrefs(renderCodexInlineDirectivesAsMarkdown(markdown, { gfm: true })).map(
        (href) => encodeMarkdownLinkBoundaryWhitespace(decodeMarkdownLinkEscapes(href), true),
      ),
    ),
    // Inline `C:\\x` that chat keeps as code is not a chip, so it takes no part in naming.
    ...resolvedPaths(
      extractInlineCodeSpans(markdown).flatMap((span) => inlineCodeFilePathCandidate(span) ?? []),
    ).filter((path) => windowsDrivePaths !== false || !isWindowsDrivePath(path)),
  ];
  const parentSuffixes = buildFileLinkParentSuffixByPath(paths);
"""
LAZY_NEW = """  const resolvedPaths = (hrefs: string[]) =>
    hrefs.flatMap((href) => {
      const resolved = resolveMarkdownFileLink(href, cwd, cwd, homeDirectory);
      return resolved ? [resolved.position.path] : [];
    });
  // Chip naming needs every linked path, but only once the first chip renders.
  let parentSuffixes: ReturnType<typeof buildFileLinkParentSuffixByPath> | undefined;
  const fileParentSuffixes = () =>
    (parentSuffixes ??= buildFileLinkParentSuffixByPath([
      ...resolvedPaths(
        extractMarkdownLinkHrefs(renderCodexInlineDirectivesAsMarkdown(markdown, { gfm: true })).map(
          (href) => encodeMarkdownLinkBoundaryWhitespace(decodeMarkdownLinkEscapes(href), true),
        ),
      ),
      // Inline `C:\\x` that chat keeps as code is not a chip, so it takes no part in naming.
      ...resolvedPaths(
        extractInlineCodeSpans(markdown).flatMap((span) => inlineCodeFilePathCandidate(span) ?? []),
      ).filter((path) => windowsDrivePaths !== false || !isWindowsDrivePath(path)),
    ]));
"""
LAZY_GUARDED_NEW = """  const resolvedPaths = (hrefs: string[]) => {
    const out: string[] = [];
    for (const href of hrefs) {
      const resolved = resolveMarkdownFileLink(href, cwd, cwd, homeDirectory);
      if (resolved) out.push(resolved.position.path);
    }
    return out;
  };
  // Chip naming needs every linked path, but only once the first chip renders.
  let parentSuffixes: ReturnType<typeof buildFileLinkParentSuffixByPath> | undefined;
  const fileParentSuffixes = () => {
    if (parentSuffixes !== undefined) return parentSuffixes;
    const linkSource = markdown.includes(":codex-file-citation")
      ? renderCodexInlineDirectivesAsMarkdown(markdown, { gfm: true })
      : markdown;
    const paths = [
      ...(linkSource.includes("](")
        ? resolvedPaths(
            extractMarkdownLinkHrefs(linkSource).map((href) =>
              encodeMarkdownLinkBoundaryWhitespace(decodeMarkdownLinkEscapes(href), true),
            ),
          )
        : []),
      // Inline `C:\\x` that chat keeps as code is not a chip, so it takes no part in naming.
      ...(markdown.includes("`")
        ? resolvedPaths(
            extractInlineCodeSpans(markdown).flatMap(
              (span) => inlineCodeFilePathCandidate(span) ?? [],
            ),
          ).filter((path) => windowsDrivePaths !== false || !isWindowsDrivePath(path))
        : []),
    ];
    parentSuffixes = buildFileLinkParentSuffixByPath(paths);
    return parentSuffixes;
  };
"""

FOREACH_OLD = """    node.children?.forEach((child, i, children) => {
      const [prev, next] = [children[i - 1], children[i + 1]];
      if (isLi && child.type === "text" && child.value === "\\n" && isInline(prev) && isInline(next))
        if (listItemHtml.has(prev) || listItemHtml.has(next)) return breakLine();
"""
FOREACH_NEW = """    const children = node.children;
    if (children) {
      for (let i = 0; i < children.length; i++) {
        const child = children[i]!;
        const prev = children[i - 1];
        const next = children[i + 1];
        if (
          isLi &&
          child.type === "text" &&
          child.value === "\\n" &&
          isInline(prev) &&
          isInline(next)
        ) {
          if (listItemHtml.has(prev) || listItemHtml.has(next)) {
            breakLine();
            continue;
          }
        }
"""
FOREACH_TAIL_OLD = """      if (child.type === "element") trimFloor = text.length;
    });
    if (block) flush();
  };"""
FOREACH_TAIL_NEW = """        if (child.type === "element") trimFloor = text.length;
      }
    }
    if (block) flush();
  };"""

T1_ATOMS: dict[str, dict] = {
    "T01_lazy_parent_suffixes": {
        "kind": "structural",
        "group": "parent_suffixes",
        "edits": [
            (LAZY_OLD, LAZY_NEW),
            (
                "} else text += fileLinkLabel(resolved.position, parentSuffixes);",
                "} else text += fileLinkLabel(resolved.position, fileParentSuffixes());",
            ),
        ],
    },
    "T02_lazy_parent_suffixes_guarded": {
        "kind": "structural",
        "group": "parent_suffixes",
        "edits": [
            (LAZY_OLD, LAZY_GUARDED_NEW),
            (
                "} else text += fileLinkLabel(resolved.position, parentSuffixes);",
                "} else text += fileLinkLabel(resolved.position, fileParentSuffixes());",
            ),
        ],
    },
    "T03_skip_matchInlineSkills_fast": {
        "kind": "structural",
        "edits": [
            (
                '  const segments: string[] = [];\n  let text = "";\n',
                '  const hasSkillSigil = skills.length > 0 && /\\p{Sc}/u.test(markdown);\n  const segments: string[] = [];\n  let text = "";\n',
            ),
            ("      if (inlineSkills) {", "      if (inlineSkills && hasSkillSigil) {"),
        ],
    },
    "T04_skip_insights_when_absent": {
        "kind": "structural",
        "edits": [
            (
                "  const renderer = renderInsights\n    ? lineBreaks\n      ? insightBreaksProcessor\n      : insightProcessor\n    : processor;",
                '  const renderer =\n    renderInsights && markdown.includes("★ Insight")\n      ? lineBreaks\n        ? insightBreaksProcessor\n        : insightProcessor\n      : processor;',
            ),
        ],
    },
    "T05_freeze_processors": {
        "kind": "atomic",
        "edits": [
            (
                "const assistantProcessor = assistantTextProcessor();\nconst assistantBreaksProcessor = assistantTextProcessor(true);\nconst insightProcessor = assistantTextProcessor(false, true);\nconst insightBreaksProcessor = assistantTextProcessor(true, true);",
                "const assistantProcessor = assistantTextProcessor().freeze();\nconst assistantBreaksProcessor = assistantTextProcessor(true).freeze();\nconst insightProcessor = assistantTextProcessor(false, true).freeze();\nconst insightBreaksProcessor = assistantTextProcessor(true, true).freeze();",
            ),
            ("  });\n\ninterface TextTree {", "  })\n  .freeze();\n\ninterface TextTree {"),
        ],
    },
    "T06_text_node_fast_path": {
        "kind": "structural",
        "edits": [
            (
                "  ) => {\n    const href = node.properties?.href ?? node.properties?.src;\n",
                '  ) => {\n    if (node.type === "text" && !inlineSkills) {\n      const value = node.value ?? "";\n      text +=\n        inPre || (!value.includes("\\n") && !value.includes("\\r"))\n          ? value\n          : value.replace(/\\r\\n|\\r|\\n/g, " ");\n      return;\n    }\n    const href = node.properties?.href ?? node.properties?.src;\n',
            ),
        ],
    },
    "T07_skip_replace_without_breaks": {
        "kind": "atomic",
        "group": "linebreak_replace",
        "edits": [
            (
                '} else text += inPre ? value : value.replace(/\\r\\n|\\r|\\n/g, " ");',
                '} else\n        text +=\n          inPre || (!value.includes("\\n") && !value.includes("\\r"))\n            ? value\n            : value.replace(/\\r\\n|\\r|\\n/g, " ");',
            ),
        ],
    },
    "T08_indexed_children_loop": {
        "kind": "atomic",
        "edits": [(FOREACH_OLD, FOREACH_NEW), (FOREACH_TAIL_OLD, FOREACH_TAIL_NEW)],
    },
    "T09_hoist_line_break_regex": {
        "kind": "atomic",
        "group": "linebreak_replace",
        "edits": [
            ("function plainTextThreadFindSegments(", "const LINE_BREAKS = /\\r\\n|\\r|\\n/g;\n\nfunction plainTextThreadFindSegments("),
            (
                '} else text += inPre ? value : value.replace(/\\r\\n|\\r|\\n/g, " ");',
                '} else text += inPre ? value : value.replace(LINE_BREAKS, " ");',
            ),
        ],
    },
    "T10_hoist_isInline_labelText": {
        "kind": "atomic",
        "edits": [
            (
                '  const isInline = (n?: TextTree): n is TextTree =>\n    Boolean(n && !THREAD_FIND_BLOCK_TAGS.has(n.tagName ?? ""));\n  const labelText = (node: TextTree): string =>\n    node.value ?? (node.children ?? []).map(labelText).join("");\n',
                "",
            ),
            (
                "function plainTextThreadFindSegments(",
                'const isInline = (n?: TextTree): n is TextTree =>\n  n !== undefined && !THREAD_FIND_BLOCK_TAGS.has(n.tagName ?? "");\nfunction labelText(node: TextTree): string {\n  return node.value ?? (node.children ?? []).map(labelText).join("");\n}\n\nfunction plainTextThreadFindSegments(',
            ),
        ],
    },
    "T11_leaf_and_prop_fast_checks": {
        "kind": "atomic",
        "edits": [
            ("    const { className } = node.properties ?? {};\n", "    const className = node.properties?.className;\n"),
            (
                "    const template = artifactTemplateFromHastProperties(node.properties);\n",
                "    const template = node.properties ? artifactTemplateFromHastProperties(node.properties) : null;\n",
            ),
            (
                '    const block = THREAD_FIND_BLOCK_TAGS.has(node.tagName ?? "");\n',
                "    const block = node.tagName !== undefined && THREAD_FIND_BLOCK_TAGS.has(node.tagName);\n",
            ),
        ],
    },
    "T12_leaf_early_return": {
        "kind": "atomic",
        "edits": [
            (
                '    const renderSkills =\n      node.tagName === "code" || node.tagName === "a"\n',
                '    if (!node.children?.length) {\n      if (block) flush();\n      return;\n    }\n    const renderSkills =\n      node.tagName === "code" || node.tagName === "a"\n',
            ),
        ],
    },
    "T13_short_circuit_href_checks": {
        "kind": "atomic",
        "edits": [
            (
                '    if (userMessage && typeof href === "string" && parseComposerContextHref(href)) {',
                '    if (href !== undefined && userMessage && typeof href === "string" && parseComposerContextHref(href)) {',
            ),
            (
                '    const citation =\n      node.tagName === "a" && typeof href === "string" ? parseAssistantCitationHref(href) : null;\n',
                '    const citation =\n      typeof href === "string" && node.tagName === "a" ? parseAssistantCitationHref(href) : null;\n',
            ),
        ],
    },
    "T14_fast_paragraph_split": {
        "kind": "atomic",
        "edits": [
            ("  for (const paragraph of trimmed.split(/\\n{2,}/)) {", "  for (const paragraph of trimmed.split(PARAGRAPH_BREAK)) {"),
            ("function plainTextThreadFindSegments(", "const PARAGRAPH_BREAK = /\\n{2,}/;\n\nfunction plainTextThreadFindSegments("),
        ],
    },
}

# ============================================================================== Target 2: markdownChunks.ts
BLOCK_CLOSER_OLD = """function blockCloser(line: string, math: boolean): ((line: string) => boolean) | null | undefined {
  const fence = FENCE_OPEN.exec(line)?.[1];
  if (fence) {
    return (next) => {
      const match = FENCE_OPEN.exec(next);
      const closer = match?.[1];
      return (
        match !== null &&
        closer !== undefined &&
        closer[0] === fence[0] &&
        closer.length >= fence.length &&
        BLANK_LINE.test(next.slice(match[0].length))
      );
    };
  }
  for (const [open, close] of spanningBlocks(math)) {
    const opener = open.exec(line)?.[0];
    if (opener === undefined) continue;
    return close.test(line.slice(opener.length)) ? null : (next) => close.test(next);
  }
  return HTML_BLOCK_TAG.test(line) ? closesAtBlankLine : undefined;
}"""

BLOCK_CLOSER_NEW = """function blockCloser(line: string, math: boolean): ((line: string) => boolean) | null | undefined {
  let i = 0;
  while (i < 3 && line.charCodeAt(i) === 32) i++;
  const ch = line.charCodeAt(i);
  if (ch === 96 || ch === 126) {
    const fence = FENCE_OPEN.exec(line)?.[1];
    if (fence) {
      return (next) => {
        const match = FENCE_OPEN.exec(next);
        const closer = match?.[1];
        return (
          match !== null &&
          closer !== undefined &&
          closer[0] === fence[0] &&
          closer.length >= fence.length &&
          BLANK_LINE.test(next.slice(match[0].length))
        );
      };
    }
    return undefined;
  }
  if (ch === 60) {
    for (const [open, close] of TEXT_SPANNING_BLOCKS) {
      const opener = open.exec(line)?.[0];
      if (opener === undefined) continue;
      return close.test(line.slice(opener.length)) ? null : (next) => close.test(next);
    }
    return HTML_BLOCK_TAG.test(line) ? closesAtBlankLine : undefined;
  }
  if (math && (ch === 36 || ch === 92)) {
    const open = ch === 36 ? DISPLAY_MATH_OPEN : BRACKET_MATH_OPEN;
    const close = ch === 36 ? /\\$\\$/ : /\\\\\\][ \\t]*\\r?$/;
    const opener = open.exec(line)?.[0];
    if (opener !== undefined) {
      return close.test(line.slice(opener.length)) ? null : (next) => close.test(next);
    }
  }
  return undefined;
}"""

OPENS_NON_PARA_OLD = """function opensNonParagraph(text: string, math: boolean): boolean {
  return (
    ATX_HEADING.test(text) ||
    THEMATIC_BREAK.test(text) ||
    BLOCK_QUOTE.test(text) ||
    FENCE_OPEN.test(text) ||
    HTML_BLOCK_TAG.test(text) ||
    spanningBlocks(math).some(([open]) => open.test(text))
  );
}"""

OPENS_NON_PARA_NEW = """function opensNonParagraph(text: string, math: boolean): boolean {
  let i = 0;
  while (i < 3 && text.charCodeAt(i) === 32) i++;
  const ch = text.charCodeAt(i);
  if (ch === 62) return true;
  if (ch === 35) return ATX_HEADING.test(text);
  if (ch === 45 || ch === 42 || ch === 95) return THEMATIC_BREAK.test(text);
  if (ch === 96 || ch === 126) return FENCE_OPEN.test(text);
  if (ch === 60) {
    return HTML_BLOCK_TAG.test(text) || TEXT_SPANNING_BLOCKS.some(([open]) => open.test(text));
  }
  if (math && ch === 36) return DISPLAY_MATH_OPEN.test(text);
  if (math && ch === 92) return BRACKET_MATH_OPEN.test(text);
  return false;
}"""

WS_SCAN_OLD = """    const blank = BLANK_LINE.test(line);
    const whitespace = /^[ \\t]*/.exec(line)![0];
    const indent = indentationColumn(whitespace);
    const afterEmptyListItem =
      emptyListItem && !blank && indent < (nestedListIndents.at(-1) ?? listContentIndent);
    if (emptyListItem) {
      const itemIndent = nestedListIndents.at(-1) ?? listContentIndent;
      if (blank || indent < itemIndent) {
        if (nestedListIndents.length) nestedListIndents.pop();
        else listContentIndent = Infinity;
      }
      emptyListItem = false;
    }
    const continued = whitespace.includes("\\t")
      ? " ".repeat(indent) + line.slice(whitespace.length)
      : line;"""

WS_SCAN_NEW = """    let wsEnd = 0;
    let indent = 0;
    let hasTab = false;
    while (wsEnd < line.length) {
      const code = line.charCodeAt(wsEnd);
      if (code === 32) indent++;
      else if (code === 9) {
        hasTab = true;
        indent += 4 - (indent & 3);
      } else break;
      wsEnd++;
    }
    const blank =
      wsEnd === line.length || (wsEnd === line.length - 1 && line.charCodeAt(wsEnd) === 13);
    const whitespace = wsEnd === 0 ? "" : line.slice(0, wsEnd);
    const afterEmptyListItem =
      emptyListItem &&
      !blank &&
      indent < (nestedListIndents[nestedListIndents.length - 1] ?? listContentIndent);
    if (emptyListItem) {
      const itemIndent = nestedListIndents[nestedListIndents.length - 1] ?? listContentIndent;
      if (blank || indent < itemIndent) {
        if (nestedListIndents.length) nestedListIndents.pop();
        else listContentIndent = Infinity;
      }
      emptyListItem = false;
    }
    const continued = hasTab ? " ".repeat(indent) + line.slice(wsEnd) : line;"""

LINES_SPLIT_OLD = """  const sourceLines: string[] = [];
  const lineStarts: number[] = [];
  for (let start = 0; start <= text.length;) {
    const end = nextLineBreak(text, start);
    sourceLines.push(text.slice(start, end));
    lineStarts.push(start);
    start = end + 1;
  }"""

LINES_SPLIT_NEW = """  const sourceLines: string[] = [];
  const lineStarts: number[] = [];
  const hasCarriageReturn = text.includes("\\r");
  for (let start = 0; start <= text.length; ) {
    const end = hasCarriageReturn ? nextLineBreak(text, start) : text.indexOf("\\n", start);
    const lineEnd = end === -1 ? text.length : end;
    sourceLines.push(text.slice(start, lineEnd));
    lineStarts.push(start);
    start = lineEnd + 1;
  }"""

OPENED_WRAPPERS_OLD = """function openedWrappers(line: string): number {
  let opened = 0;
  for (const [, closing] of withoutComments(line).matchAll(WRAPPER_TAG)) {
    opened += closing ? -1 : 1;
  }
  return opened;
}"""

OPENED_WRAPPERS_NEW = """function openedWrappers(line: string): number {
  if (!line.includes("<")) return 0;
  let opened = 0;
  for (const [, closing] of withoutComments(line).matchAll(WRAPPER_TAG)) {
    opened += closing ? -1 : 1;
  }
  return opened;
}"""

REUSE_PREDS_OLD_1 = """          const afterStandaloneBlock = afterHeading && openedStandaloneBlock && dedented;
          const thematicBreak = THEMATIC_BREAK.test(line);"""
REUSE_PREDS_NEW_1 = """          const afterStandaloneBlock = afterHeading && openedStandaloneBlock && dedented;
          const leadCode =
            whitespace.length <= 3 && !whitespace.includes("\\t")
              ? line.charCodeAt(whitespace.length)
              : -1;
          const thematicBreak =
            (leadCode === 45 || leadCode === 42 || leadCode === 95) && THEMATIC_BREAK.test(line);
          const atxHeading = leadCode === 35 && ATX_HEADING.test(line);
          const isBlockQuote = leadCode === 62;"""

REUSE_PREDS_OLD_2 = """          setextHeading =
            !ambiguousHtml &&
            paragraphOpen &&
            !continuesTable &&
            !afterQuote &&
            listContentIndent === Infinity &&
            SETEXT_UNDERLINE.test(line);
          const item = thematicBreak ? null : LIST_ITEM.exec(content);"""
REUSE_PREDS_NEW_2 = """          setextHeading =
            !ambiguousHtml &&
            paragraphOpen &&
            !continuesTable &&
            !afterQuote &&
            listContentIndent === Infinity &&
            (leadCode === 61 || leadCode === 45) &&
            SETEXT_UNDERLINE.test(line);
          const contentCode = content.charCodeAt(0);
          const item =
            !thematicBreak &&
            (contentCode === 45 ||
              contentCode === 42 ||
              contentCode === 43 ||
              (contentCode >= 48 && contentCode <= 57))
              ? LIST_ITEM.exec(content)
              : null;"""

REUSE_PREDS_OLD_3 = """          openedStandaloneBlock =
            Boolean(listCloser) ||
            (FENCE_OPEN.test(line) && (dedented || /^ ?[`~]/.test(line))) ||
            TEXT_SPANNING_BLOCKS.some(([open]) => open.test(line));
          closes = closer ?? null;
          displayMathStart =
            !indentedCode && !listCloser && closes !== null && DISPLAY_MATH_OPEN.test(line)
              ? lineIndex
              : -1;
          closedBlock = closer === null;
          if (
            closer === null ||
            setextHeading ||
            ATX_HEADING.test(line) ||
            THEMATIC_BREAK.test(line)
          ) {
            resetFlow(lineIndex + 1);
          } else if (closer === undefined && HTML_STANDALONE_TAG.test(line)) {"""
REUSE_PREDS_NEW_3 = """          openedStandaloneBlock =
            Boolean(listCloser) ||
            ((leadCode === 96 || leadCode === 126) &&
              FENCE_OPEN.test(line) &&
              (dedented || /^ ?[`~]/.test(line))) ||
            (leadCode === 60 && TEXT_SPANNING_BLOCKS.some(([open]) => open.test(line)));
          closes = closer ?? null;
          displayMathStart =
            !indentedCode && !listCloser && closes !== null && leadCode === 36 && DISPLAY_MATH_OPEN.test(line)
              ? lineIndex
              : -1;
          closedBlock = closer === null;
          if (closer === null || setextHeading || atxHeading || thematicBreak) {
            resetFlow(lineIndex + 1);
          } else if (closer === undefined && leadCode === 60 && HTML_STANDALONE_TAG.test(line)) {"""

QUOTE_FAST_OLD = """          // Later `>` lines continue the quote's paragraph; only the first one interrupts.
          const opensQuote = BLOCK_QUOTE.test(line) && !afterQuote;
          afterQuote =
            BLOCK_QUOTE.test(line) || (afterQuote && paragraphOpen && !(item && opensItem));
          const quoted = QUOTE_MARKERS.exec(line)?.[0];
          const quotedContent = quoted === undefined ? "" : line.slice(quoted.length);"""
QUOTE_FAST_NEW = """          // Later `>` lines continue the quote's paragraph; only the first one interrupts.
          const lineIsQuote =
            whitespace.length <= 3 &&
            !whitespace.includes("\\t") &&
            line.charCodeAt(whitespace.length) === 62;
          const opensQuote = lineIsQuote && !afterQuote;
          afterQuote =
            lineIsQuote || (afterQuote && paragraphOpen && !(item && opensItem));
          const quoted = lineIsQuote ? QUOTE_MARKERS.exec(line)?.[0] : undefined;
          const quotedContent = quoted === undefined ? "" : line.slice(quoted.length);"""

AFTER_HEADING_OLD = """      (openedStandaloneBlock ||
        setextHeading ||
        ATX_HEADING.test(line) ||
        THEMATIC_BREAK.test(line));"""
AFTER_HEADING_NEW = """      (openedStandaloneBlock ||
        setextHeading ||
        (whitespace.length <= 3 &&
          !whitespace.includes("\\t") &&
          ((line.charCodeAt(whitespace.length) === 35 && ATX_HEADING.test(line)) ||
            ((line.charCodeAt(whitespace.length) === 45 ||
              line.charCodeAt(whitespace.length) === 42 ||
              line.charCodeAt(whitespace.length) === 95) &&
              THEMATIC_BREAK.test(line)))));"""

LOOP_HEAD_OLD = """  for (const [lineIndex, sourceLine] of sourceLines.entries()) {
    const line = knownLines && first ? sourceLine.replace(/^\\uFEFF/, "") : sourceLine;"""
LOOP_HEAD_NEW = """  for (let lineIndex = 0; lineIndex < sourceLines.length; lineIndex++) {
    const sourceLine = sourceLines[lineIndex]!;
    const line =
      knownLines && first && sourceLine.charCodeAt(0) === 0xfeff
        ? sourceLine.slice(1)
        : sourceLine;"""

MARGIN_OLD = """    if (
      lineIndex > 0 &&
      BLANK_LINE.test(sourceLines[lineIndex - 1]!) &&
      /^[^\\s>]/.test(line) &&
      !CONTAINER_MARKERS.test(line)
    ) {"""
MARGIN_NEW = """    if (
      lastSourceBlank &&
      whitespace.length === 0 &&
      !blank &&
      line.charCodeAt(0) !== 62 &&
      !CONTAINER_MARKERS.test(line)
    ) {"""

T2_ATOMS: dict[str, dict] = {
    "M01_blockCloser_dispatch": {
        "kind": "structural",
        "edits": [(BLOCK_CLOSER_OLD, BLOCK_CLOSER_NEW)],
    },
    "M02_opensNonParagraph_dispatch": {
        "kind": "structural",
        "edits": [(OPENS_NON_PARA_OLD, OPENS_NON_PARA_NEW)],
    },
    "M03_ws_blank_single_scan": {
        "kind": "structural",
        "edits": [(WS_SCAN_OLD, WS_SCAN_NEW)],
    },
    "M04_per_line_pred_guards": {
        "kind": "structural",
        "edits": [
            (REUSE_PREDS_OLD_1, REUSE_PREDS_NEW_1),
            (REUSE_PREDS_OLD_2, REUSE_PREDS_NEW_2),
            (REUSE_PREDS_OLD_3, REUSE_PREDS_NEW_3),
        ],
    },
    "M05_nextLineBreak_lf_fast": {
        "kind": "structural",
        "edits": [(LINES_SPLIT_OLD, LINES_SPLIT_NEW)],
    },
    "M06_openedWrappers_fast": {
        "kind": "atomic",
        "edits": [(OPENED_WRAPPERS_OLD, OPENED_WRAPPERS_NEW)],
    },
    "M07_quote_block_fast_skip": {
        "kind": "structural",
        "edits": [(QUOTE_FAST_OLD, QUOTE_FAST_NEW)],
    },
    "M08_afterHeading_guard": {
        "kind": "atomic",
        "edits": [(AFTER_HEADING_OLD, AFTER_HEADING_NEW)],
    },
    "M09_startsTable_dash_guard": {
        "kind": "atomic",
        "edits": [
            (
                '            (content.includes("|") || content.includes(":")) &&\n            TABLE_DELIMITER.test(content) &&',
                '            content.includes("-") &&\n            (content.includes("|") || content.includes(":")) &&\n            TABLE_DELIMITER.test(content) &&',
            ),
        ],
    },
    "M10_margin_prev_blank_fast": {
        "kind": "structural",
        "edits": [
            ("  let afterBlankLine = false;\n", "  let afterBlankLine = false;\n  let lastSourceBlank = false;\n"),
            (MARGIN_OLD, MARGIN_NEW),
            (
                "    afterBlankLine = blank;\n",
                "    afterBlankLine = blank;\n    lastSourceBlank = line === sourceLine ? blank : BLANK_LINE.test(sourceLine);\n",
            ),
        ],
    },
    "M11_indexed_line_loop_bom": {
        "kind": "atomic",
        "edits": [(LOOP_HEAD_OLD, LOOP_HEAD_NEW)],
    },
    "M12_indexed_indent_column": {
        "kind": "atomic",
        "edits": [
            (
                'function indentationColumn(whitespace: string, column = 0): number {\n  for (const character of whitespace) {\n    column += character === "\\t" ? 4 - (column % 4) : 1;\n  }\n  return column;\n}',
                "function indentationColumn(whitespace: string, column = 0): number {\n  if (whitespace.length === 0) return column;\n  for (let i = 0; i < whitespace.length; i++) {\n    column += whitespace.charCodeAt(i) === 9 ? 4 - (column & 3) : 1;\n  }\n  return column;\n}",
            ),
        ],
    },
    "M13_withoutComments_early_return": {
        "kind": "atomic",
        "edits": [
            (
                'function withoutComments(line: string): string {\n  let kept = "";',
                'function withoutComments(line: string): string {\n  if (!line.includes("<!--")) return line;\n  let kept = "";',
            ),
        ],
    },
    "M14_flush_literal_chunk": {
        "kind": "atomic",
        "edits": [
            (
                '    const chunk = { text: text.slice(from, to), lines: endLine - chunkStartLine };\n    chunks.push(separator === "\\n" || separator === "\\r" ? { ...chunk, separator } : chunk);',
                '    const chunkText = text.slice(from, to);\n    const lines = endLine - chunkStartLine;\n    chunks.push(\n      separator === "\\n" || separator === "\\r"\n        ? { text: chunkText, lines, separator }\n        : { text: chunkText, lines },\n    );',
            ),
        ],
    },
    "M15_paragraph_open_skip_when_blank": {
        "kind": "atomic",
        "edits": [
            (
                "          paragraphOpen =\n            !blank &&",
                "          paragraphOpen =\n            !blank &&\n            closes === null &&",
            ),
            (
                "            closes === null &&\n            (canStartBlock || paragraphOpen) &&",
                "            (canStartBlock || paragraphOpen) &&",
            ),
        ],
    },
    "M16_list_closer_guard": {
        "kind": "atomic",
        "edits": [
            (
                "          const listCloser =\n            fenceIndent &&\n            (FENCE_OPEN.test(fenceContent) ||\n              TEXT_SPANNING_BLOCKS.some(([open]) => open.test(fenceContent)))\n              ? blockCloser(fenceContent, math)\n              : null;",
                "          const listCloser =\n            fenceIndent &&\n            fenceContent.length > 0 &&\n            (FENCE_OPEN.test(fenceContent) ||\n              (fenceContent.includes(\"<\") &&\n                TEXT_SPANNING_BLOCKS.some(([open]) => open.test(fenceContent))))\n              ? blockCloser(fenceContent, math)\n              : null;",
            ),
        ],
    },
}

CATALOGS = {"threadFindText": T1_ATOMS, "markdownChunks": T2_ATOMS}
UPSTREAM_LOC = 45
STRUCTURAL_LOC = 120


# ============================================================================== application + measurement helpers
def apply_atoms(base: str, target: str, ids) -> str | None:
    cat = CATALOGS[target]
    order = list(cat)
    groups = [cat[i].get("group") for i in ids if cat[i].get("group")]
    if len(groups) != len(set(groups)):
        return None
    text = base
    for aid in sorted(set(ids), key=order.index):
        for old, new in cat[aid]["edits"]:
            if text.count(old) != 1:
                return None
            text = text.replace(old, new, 1)
    return text


def diff_loc(base: str, text: str) -> int:
    return sum(
        1
        for ln in difflib.unified_diff(base.splitlines(), text.splitlines(), lineterm="", n=0)
        if ln[:1] in "+-" and not ln.startswith(("+++", "---"))
    )


def token_hash(text: str) -> str:
    """Hash over a comment- and whitespace-normalized token stream (cheap AST-equivalence dedupe)."""
    t = re.sub(r"//[^\n]*", "", text)
    t = re.sub(r"/\*.*?\*/", "", t, flags=re.S)
    t = re.sub(r"\s+", "", t)
    return hashlib.sha256(t.encode()).hexdigest()


STRIP_JS = (
    "const m = await import('node:module'); const fs = await import('node:fs');"
    "const src = fs.readFileSync(process.argv[1], 'utf8');"
    "fs.writeFileSync(process.argv[2], m.stripTypeScriptTypes(src, {mode: 'strip'}));"
)


def syntax_ok(text: str) -> tuple[bool, str]:
    with tempfile.TemporaryDirectory(prefix="octave-syn-") as d:
        ts, js = Path(d) / "c.ts", Path(d) / "c.mjs"
        ts.write_text(text)
        p = subprocess.run(
            ["node", "--disable-warning=ExperimentalWarning", "--input-type=module", "-e", STRIP_JS, str(ts), str(js)],
            capture_output=True,
            text=True,
            timeout=60,
        )
        if p.returncode != 0:
            return False, "strip: " + p.stderr.strip().splitlines()[-1][:200] if p.stderr.strip() else "strip failed"
        p = subprocess.run(["node", "--check", str(js)], capture_output=True, text=True, timeout=60)
        if p.returncode != 0:
            return False, "check: " + (p.stderr.strip().splitlines() or ["?"])[0][:200]
    return True, ""


def _prep_one(job: dict) -> dict:
    """Worker: CutList + syntax for one candidate (no measurement, no ledger access)."""
    import run_octave as ro  # late import: workers build their own CutList

    out = dict(job)
    from bundle import pack

    rep = ro.cutlist(job["target"]).check(pack(job["target"], job["text"]).decode("utf-8"), {})
    if not rep.passed:
        out["spec"] = "cutlist:" + ",".join(v.rule_id for v in rep.violations)
        return out
    ok, why = syntax_ok(job["text"])
    out["spec"] = "ok" if ok else f"syntax:{why}"
    return out


def speculative_prep(jobs: list[dict], workers: int = 4) -> list[dict]:
    if not jobs:
        return []
    with ProcessPoolExecutor(max_workers=workers) as ex:
        return list(ex.map(_prep_one, jobs))


# ============================================================================== wave generation
def next_wave(target: str, base: str, state: dict, limit: int = 32) -> list[dict]:
    """Deterministic candidate wave relative to the current champion (state['champ_ids']).

    Order: singletons -> pairs -> triples/quads of top-scored atoms -> greedy ablation (champion > 45 LOC) ->
    MAP-Elites parent expansion (singletons on other archived elites). Seen content/token hashes are skipped.
    """
    cat = CATALOGS[target]
    champ = tuple(sorted(state["champ_ids"]))
    banned = set(state.get("banned", []))
    score = state.get("score", {})
    free = [a for a in cat if a not in champ and a not in banned]
    ranked = sorted(free, key=lambda a: (-score.get(a, 0.0), list(cat).index(a)))
    combos: list[tuple[tuple, str, str | None]] = []
    combos += [((a,), "single", None) for a in free]
    combos += [(c, "pair", None) for c in itertools.combinations(ranked, 2)]
    top = ranked[:8]
    combos += [(c, "triple", None) for c in itertools.combinations(top, 3)]
    combos += [(c, "quad", None) for c in itertools.combinations(top[:6], 4)]
    if champ and state.get("champ_loc", 0) > UPSTREAM_LOC:
        combos += [(tuple(x for x in champ if x != a), "ablation", None) for a in champ]
    for parent_sha, parent_ids in state.get("elites", {}).items():
        if tuple(sorted(parent_ids)) != champ:
            combos += [(tuple(parent_ids) + (a,), "elite", parent_sha) for a in free if a not in parent_ids]
    seen, seen_tok = set(state.get("seen", [])), set(state.get("seen_tok", []))
    jobs = []
    for extra, kind, parent in combos:
        ids = tuple(sorted(set(extra) | (set() if kind in ("ablation", "elite") else set(champ))))
        key = "|".join(ids)
        if key in state.setdefault("tried_keys", []) or not ids:
            continue
        state["tried_keys"].append(key)
        text = apply_atoms(base, target, ids)
        if text is None:
            jobs.append({"target": target, "ids": list(ids), "kind": kind, "parent": parent, "text": None, "spec": "anchor"})
            continue
        h, th = hashlib.sha256(text.encode()).hexdigest(), token_hash(text)
        if h in seen or th in seen_tok:
            jobs.append({"target": target, "ids": list(ids), "kind": kind, "parent": parent, "text": None, "spec": "dedupe"})
            continue
        seen.add(h)
        seen_tok.add(th)
        jobs.append({"target": target, "ids": list(ids), "kind": kind, "parent": parent, "text": text, "loc": diff_loc(base, text), "spec": None})
        if sum(1 for j in jobs if j["spec"] is None) >= limit:
            break
    state["seen"], state["seen_tok"] = sorted(seen), sorted(seen_tok)
    return jobs
