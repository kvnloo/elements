import { buildHeroDock } from "@t3tools/z0-cards/needs-you";
import { describe, expect, it } from "vite-plus/test";

import { splitZ0CardFences } from "../cards/z0CardFence";
import { toNeedsYouItems } from "../needs-you/needsYouItems";
import {
  PHANTOMAT_DEMO_APPROVALS,
  PHANTOMAT_DEMO_ASSISTANT_MARKDOWN,
} from "./phantomatDemoFixtures";

describe("phantomat demo fixtures", () => {
  it("seeds a dock with 3 pending, the command as hero, two bulk-approvable reads", () => {
    const dock = buildHeroDock(toNeedsYouItems(PHANTOMAT_DEMO_APPROVALS));
    expect(dock.pending).toBe(3);
    expect(dock.hero?.risk).toBe("high");
    expect(dock.bulkApprovable).toHaveLength(2);
  });

  it("holds one z0_card fence between prose", () => {
    const kinds = splitZ0CardFences(PHANTOMAT_DEMO_ASSISTANT_MARKDOWN).map((s) => s.kind);
    expect(kinds).toEqual(["markdown", "z0-card", "markdown"]);
  });
});
