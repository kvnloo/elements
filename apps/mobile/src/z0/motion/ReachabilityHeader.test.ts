// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

const SRC = NodePath.resolve(__dirname, "../..");
const read = (file: string) => NodeFS.readFileSync(NodePath.join(SRC, file), "utf8");

const HEADER = "z0/motion/ReachabilityHeader.tsx";
const PULL = "z0/motion/reachabilityPull.ts";
const HOME = "features/home/HomeScreen.tsx";
const PULL_REQUESTS = "features/pull-requests/PullRequestsScreen.tsx";
const USAGE = "features/usage/UsageRouteScreen.tsx";
const SHELL = "features/layout/workspace/WorkspaceRootScreen.android.tsx";

describe("ReachabilityHeader", () => {
  it("draws one title row: no hard-coded title, chevron or collapse pill", () => {
    const source = read(HEADER);
    expect(source).not.toMatch(/>\s*elements\s*</);
    expect(source).not.toContain("chevron.up");
    expect(source).not.toContain("Tap or scroll up to collapse");
    expect(source.match(/\{props\.title\}/g)).toHaveLength(1);
  });

  it("shows an inline monochrome refresh indicator", () => {
    const source = read(HEADER);
    expect(source).toContain("AppActivityIndicator");
    expect(source).toMatch(/name="arrow\.clockwise"[^>]*type="monochrome"/);
  });

  it("replaces the old One UI header on Home with a single elements title", () => {
    const home = read(HOME);
    expect(home).not.toContain("OneUiPullHeader");
    expect(home).not.toContain("useOneUiScrollExpand");
    expect(home.match(/title="elements"/g)).toHaveLength(1);
    expect(home).toContain("<ReachabilityHeader");
    expect(home).toContain("onRefresh: () => refreshHermes(true)");
    expect(NodeFS.existsSync(NodePath.join(SRC, "z0/motion/OneUiPullHeader.tsx"))).toBe(false);
  });

  it("wraps the Pull requests and Usage app bars in the shell", () => {
    const shell = read(SHELL);
    expect(shell).toContain("<ReachabilityPullContext value={reachCore}>");
    expect(shell).toMatch(
      /tab === "pullRequests" \|\| tab === "usage" \? \(\s*<ReachabilityHeader>\s*<WorkspaceAppBarHost/,
    );
    expect(shell).toContain("useCollapseOnChange(reachCore, tab)");
  });

  it.each([PULL_REQUESTS, USAGE])(
    "%s hands refresh to the header and drops RefreshControl",
    (file) => {
      const source = read(file);
      expect(source).toContain("useReachabilityPull(");
      expect(source).toContain("<GestureDetector gesture={reach.gesture}>");
      expect(source).toMatch(/reach\.onScroll\(/);
      expect(source).toMatch(/!reach\.handlesRefresh|reach\.handlesRefresh \? undefined/);
    },
  );
});

describe("reachability pull hook", () => {
  it("delegates every decision to the shared state machine", () => {
    const source = read(PULL);
    for (const fn of [
      "beginReachPull(",
      "updateReachPull(",
      "endReachPull(",
      "resolveReachScroll(",
    ]) {
      expect(source).toContain(fn);
    }
    expect(source).toContain("simultaneousWith: scrollGesture");
    expect(source).toContain("useSimultaneousGestures(scrollGesture, pan)");
  });

  it("settles on the One UI spring and buzzes at each step", () => {
    const source = read(PULL);
    expect(source).toContain("{ stiffness: 150, damping: 19.6, mass: 1 }");
    expect(source).toContain("z0Haptics.tick(");
    expect(source).toContain("z0Haptics.detent(");
    expect(source).toContain("z0Haptics.confirm(");
  });
});
