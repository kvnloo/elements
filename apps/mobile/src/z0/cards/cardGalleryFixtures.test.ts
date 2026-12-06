import { NATIVE_CARD_KINDS, routeCard } from "@t3tools/z0-cards/envelope";
import { describe, expect, it } from "vite-plus/test";

import { Z0_GALLERY_CARDS } from "./cardGalleryFixtures";

describe("Z0 card gallery fixtures", () => {
  it("routes every fixture natively and covers all eight kinds", () => {
    const kinds = new Set<string>();
    for (const raw of Z0_GALLERY_CARDS) {
      const routed = routeCard(raw);
      expect(routed.route).toBe("native");
      if (routed.route === "native") kinds.add(routed.card.kind);
    }
    expect([...kinds].sort()).toEqual([...NATIVE_CARD_KINDS].sort());
  });
});
