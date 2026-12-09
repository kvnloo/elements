import { describe, expect, it } from "vite-plus/test";

import {
  LIVE_ACTIVITY_MIN_TOUCH_DP,
  resolveDockPillOrder,
  resolveLiveActivityPill,
} from "./liveActivityPill.ts";

describe("liveActivityPill", () => {
  it("hides when nothing is live", () => {
    expect(resolveLiveActivityPill(undefined).visible).toBe(false);
    expect(
      resolveLiveActivityPill({ callActive: false, activeAgents: 0, pendingApprovals: 0 }).visible,
    ).toBe(false);
  });

  it("shows the active thread count with a steady dot", () => {
    const pill = resolveLiveActivityPill({
      callActive: false,
      activeAgents: 9,
      pendingApprovals: 0,
    });
    expect(pill).toEqual({ visible: true, label: "9", tone: "agents", pulses: false });
  });

  it("prioritises call, then approvals", () => {
    expect(
      resolveLiveActivityPill({ callActive: true, activeAgents: 3, pendingApprovals: 2 }).label,
    ).toBe("LIVE");
    const approvals = resolveLiveActivityPill({
      callActive: false,
      activeAgents: 3,
      pendingApprovals: 2,
    });
    expect(approvals.label).toBe("2");
    expect(approvals.pulses).toBe(true);
  });

  it("keeps a >=44dp touch target and mirrors dock order for handedness", () => {
    expect(LIVE_ACTIVITY_MIN_TOUCH_DP).toBeGreaterThanOrEqual(44);
    expect(resolveDockPillOrder("right")).toBe("row");
    expect(resolveDockPillOrder("left")).toBe("row-reverse");
  });
});
