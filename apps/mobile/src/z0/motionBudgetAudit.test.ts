// A2 motion budget: animated styles may only move transform/opacity. This ratchet parses every
// useAnimatedStyle/useAnimatedProps body under src/ and fails when a layout property appears
// outside the allowlist, or when an allowlisted site disappears (so the baseline only goes down).
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { describe, expect, it } from "vite-plus/test";

const SRC = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const LAYOUT_KEY =
  /(?:^|[{,])\s*(width|height|minWidth|maxWidth|minHeight|maxHeight|top|left|right|bottom|(?:padding|margin)\w*)\s*(?::|,|(?=\s*\}))/gm;
const HOOK = /use(?:AnimatedStyle|AnimatedProps)\(/g;

type Exception = { count: number; reason: string; clearedElsewhere?: true };
// Irreducible: each container's size is what its layout (siblings, native glass, keyboard fit,
// split panes) reads, so a transform would move pixels without moving the layout around them.
const ALLOWLIST: Record<string, Exception> = {
  "components/ComposerSurface.tsx": {
    count: 5,
    reason: "editor box hangs from the row top; transforms tore the text from its frame",
  },
  "components/ui/Toast.tsx": {
    count: 1,
    reason: "clip height grows the toast glass and pushes siblings; content stays unscaled",
  },
  "features/browser/BrowserBar.tsx": {
    count: 1,
    reason: "one bar whose height follows scroll, so the page under it keeps one layout",
  },
  "features/home/thread-swipe-actions.tsx": {
    count: 2,
    reason:
      "row collapse on dismiss frees the list slot; swipe circle stretches without distortion",
  },
  "features/layout/AdaptiveWorkspaceLayout.tsx": {
    count: 11,
    reason:
      "split-pane widths animate with the hinge; native headers and Android hit-testing follow",
  },
  "features/layout/workspace-inspector-pane.tsx": {
    count: 1,
    reason: "inspector column width is the room its sibling column gives back",
  },
  "features/threads/ChildThreadApprovals.tsx": {
    count: 1,
    reason: "approval list shares the keyboard-fit height with the question card",
  },
  "features/threads/PendingUserInputCard.tsx": {
    count: 3,
    reason: "card fits the keyboard frame; Android bounds padding is the space under the feed",
  },
  "features/threads/ThreadDetailScreen.tsx": {
    count: 7,
    reason: "keyboard-fit maxHeight, in-flow status spacer, and split-pane composer width",
  },
  "features/threads/floating-working-control.tsx": {
    count: 1,
    reason: "in-flow sizer drives the native glass capsule width",
  },
  "features/voice-input/GlobalVoiceInputControl.tsx": {
    count: 1,
    reason: "pill grows toward the expanded width; scaleX would stretch its content",
  },
  // Being replaced by layout-free motion on another branch; these entries lapse once it lands.
  "z0/composer/KeyboardDock.tsx": {
    count: 1,
    reason: "superseded by layout-free motion in flight",
    clearedElsewhere: true,
  },
  "z0/motion/OneUiPullHeader.tsx": {
    count: 1,
    reason: "superseded by layout-free motion in flight",
    clearedElsewhere: true,
  },
  "z0/swipe/ThreadCardSwipe.tsx": {
    count: 1,
    reason: "superseded by layout-free motion in flight",
    clearedElsewhere: true,
  },
};

function walk(dir: string): string[] {
  return NodeFS.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : walk(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

/** The text between the parentheses of each matching hook call. */
export function hookBodies(source: string): string[] {
  return [...source.matchAll(HOOK)].map((match) => {
    const start = (match.index ?? 0) + match[0].length;
    let depth = 1;
    let end = start;
    while (end < source.length && depth > 0) {
      const char = source[end++];
      if (char === "(") depth++;
      else if (char === ")") depth--;
    }
    return source.slice(start, end - 1);
  });
}

export function layoutKeys(source: string): string[] {
  return hookBodies(source).flatMap((body) =>
    [...body.matchAll(LAYOUT_KEY)].map((match) => match[1] ?? ""),
  );
}

function auditCounts(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const file of walk(SRC)) {
    const found = layoutKeys(NodeFS.readFileSync(file, "utf8")).length;
    if (found > 0) counts[NodePath.relative(SRC, file)] = found;
  }
  return counts;
}

describe("motion budget audit", () => {
  it("detects layout keys inside animated hook bodies only", () => {
    const source = `const a = { width: 1 };
const s = useAnimatedStyle(() => ({ opacity: 1, transform: [{ translateX: 0 }] }));
const t = useAnimatedStyle(() => ({
  maxHeight: x.value,
  paddingTop: 2,
  opacity: 1,
}));
const u = useAnimatedStyle(() => ({ height }));
const v = useAnimatedStyle(() => ({
  opacity: 1,
  height,
  top: 0,
}));`;
    expect(layoutKeys(source)).toEqual(["maxHeight", "paddingTop", "height", "height", "top"]);
  });

  it("matches the allowlisted baseline (ratchet down only)", () => {
    const counts = auditCounts();
    const expected: Record<string, number> = {};
    for (const [file, entry] of Object.entries(ALLOWLIST)) {
      if (entry.clearedElsewhere && counts[file] === undefined) continue;
      expected[file] = entry.count;
    }
    expect(counts).toEqual(expected);
  });

  it("documents a reason for every exception", () => {
    for (const entry of Object.values(ALLOWLIST)) expect(entry.reason.length).toBeGreaterThan(10);
  });
});
