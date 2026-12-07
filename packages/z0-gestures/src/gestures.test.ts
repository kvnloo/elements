import { describe, expect, it } from "vite-plus/test";

import {
  flipThumbSide,
  mirrorThumbOffset,
  parseHandedness,
  resolveHandedness,
  thumbLayout,
} from "./handedness.ts";
import { resolveMicChord } from "./micChord.ts";
import { adaptiveSwipeGeometry, nextDetent } from "./swipeDetents.ts";
import {
  clampRadialCenter,
  isRadialActionCountValid,
  radialSectorPosition,
  resolveRadialSector,
} from "./radialWheel.ts";
import { evaluateThumbErgonomics } from "./thumbZoneAudit.ts";
import { pxPerStep, resolveVelocityScrub } from "./velocityScrub.ts";

describe("@t3tools/z0-gestures", () => {
  it("handles L/R handedness normalization, toggle, and offset mirroring", () => {
    expect(parseHandedness("left")).toBe("left");
    expect(parseHandedness("garbage")).toBe("right");
    expect(resolveHandedness("auto", "left")).toBe("left");
    expect(resolveHandedness("right", "left")).toBe("right");
    expect(flipThumbSide("right")).toBe("left");

    const leftLayout = thumbLayout("left");
    expect(leftLayout.isLeft).toBe(true);
    expect(leftLayout.flexDirection).toBe("row-reverse");
    expect(leftLayout.alignSelf).toBe("flex-start");
    expect(mirrorThumbOffset(40, true)).toBe(-40);
    expect(mirrorThumbOffset(40, false)).toBe(40);
  });

  it("clamps radial wheel center away from phone edges and applies angular hysteresis", () => {
    expect(isRadialActionCountValid(2)).toBe(false);
    expect(isRadialActionCountValid(6)).toBe(true);
    expect(isRadialActionCountValid(9)).toBe(false);

    // Near bottom-right corner on S25 (412x915 logical dp)
    const clamped = clampRadialCenter(405, 905, 412, 915, 128, 16, 24);
    expect(clamped.x).toBeLessThanOrEqual(412 - 144);
    expect(clamped.y).toBeLessThanOrEqual(915 - 152);

    // Deadzone cancels
    expect(resolveRadialSector({ dx: 8, dy: 10, count: 6, isLeft: false })).toBe(-1);

    // Upward swipe hits sector 0 for both handedness modes
    expect(resolveRadialSector({ dx: 0, dy: -60, count: 6, isLeft: false })).toBe(0);
    expect(resolveRadialSector({ dx: 0, dy: -60, count: 6, isLeft: true })).toBe(0);

    // Rightward swipe on right-hand phone -> sector 1..2; mirrored on left-hand phone
    const rightEast = resolveRadialSector({ dx: 70, dy: 0, count: 4, isLeft: false });
    const leftWest = resolveRadialSector({ dx: -70, dy: 0, count: 4, isLeft: true });
    expect(rightEast).toBe(1);
    expect(leftWest).toBe(1);

    // Boundary hysteresis retains sector 0 just past PI/4 boundary when moving away from 0
    const held = resolveRadialSector({
      dx: 60,
      dy: -55,
      count: 4,
      isLeft: false,
      previousSector: 0,
      hysteresisRad: 0.2,
    });
    expect(held).toBe(0);

    const p0 = radialSectorPosition(0, 4, false, 84);
    expect(Math.round(p0.x)).toBe(0);
    expect(Math.round(p0.y)).toBe(-84);
  });

  it("scales scrub steps by Swype velocity and signals single detent crossings", () => {
    expect(pxPerStep(0, 40)).toBe(40);
    expect(pxPerStep(1200, 40)).toBeCloseTo(40 / 1.5, 4);

    const slow = resolveVelocityScrub({
      startIndex: 1,
      deltaPx: 30,
      count: 4,
      velocityPxPerSec: 0,
      previousIndex: 1,
    });
    expect(slow.index).toBe(2);
    expect(slow.crossedDetent).toBe(true);

    const fast = resolveVelocityScrub({
      startIndex: 0,
      deltaPx: 65,
      count: 5,
      velocityPxPerSec: 1200,
      previousIndex: 0,
    });
    expect(fast.index).toBeGreaterThanOrEqual(2);
    expect(fast.crossedDetent).toBe(true);
  });

  it("classifies Swype-fluid single-stroke mic/action chords with handedness symmetry", () => {
    expect(
      resolveMicChord({ dx: 2, dy: -3, elapsedMs: 90, isLeft: false, released: true }).intent,
    ).toBe("primary_tap");
    expect(
      resolveMicChord({ dx: 3, dy: 2, elapsedMs: 320, isLeft: false, released: false }).intent,
    ).toBe("bloom_radial");
    expect(
      resolveMicChord({ dx: 0, dy: -64, elapsedMs: 200, isLeft: false, released: false }).intent,
    ).toBe("slide_up_lock");
    // Right-handed inward = left (-dx); left-handed inward = right (+dx)
    expect(
      resolveMicChord({ dx: -56, dy: 4, elapsedMs: 210, isLeft: false, released: false }).intent,
    ).toBe("slide_inward_quick");
    expect(
      resolveMicChord({ dx: 56, dy: 4, elapsedMs: 210, isLeft: true, released: false }).intent,
    ).toBe("slide_inward_quick");
    expect(
      resolveMicChord({ dx: 0, dy: 52, elapsedMs: 180, isLeft: false, released: false }).intent,
    ).toBe("slide_cancel");
  });

  it("adapts Settle swipe distance so right-thumb drags can reach Settle before the edge", () => {
    // 412dp S25 Ultra screen, 384dp card, thumb starting at x=260 only has 128dp to edge-24.
    const geom = adaptiveSwipeGeometry(384, 260, 412);
    expect(geom.settleArm).toBeLessThanOrEqual(128);
    expect(geom.settleArm).toBeGreaterThanOrEqual(100);
    expect(nextDetent("snooze", geom.settleArm, geom)).toBe("settle");
    // Left-origin drag on a wide tablet caps at 176dp default.
    const wide = adaptiveSwipeGeometry(600, 60, 800);
    expect(wide.settleArm).toBe(176);
  });

  it("grades bottom thumb-zone reachability vs top-bar trapped controls cleanly", () => {
    const gated = evaluateThumbErgonomics({
      viewportHeight: 915,
      controls: [
        {
          id: "top-call",
          label: "Call",
          frequent: true,
          centerY: 72,
          widthPx: 40,
          heightPx: 40,
          reachableViaOneStroke: false,
        },
        {
          id: "top-files",
          label: "Files",
          frequent: true,
          centerY: 72,
          widthPx: 44,
          heightPx: 44,
          reachableViaOneStroke: false,
        },
      ],
    });
    expect(gated.topBarOnlyCount).toBe(2);
    expect(gated.minTargetFailures).toEqual(["top-call"]);
    expect(gated.gatedReasons.length).toBeGreaterThanOrEqual(3);

    const healthy = evaluateThumbErgonomics({
      viewportHeight: 915,
      controls: [
        {
          id: "thumb-hub",
          label: "Call + Radial Hub",
          frequent: true,
          centerY: 780,
          widthPx: 48,
          heightPx: 48,
          reachableViaOneStroke: true,
        },
        {
          id: "bottom-files",
          label: "Files",
          frequent: true,
          centerY: 780,
          widthPx: 44,
          heightPx: 44,
          reachableViaOneStroke: true,
        },
        {
          id: "bottom-agents",
          label: "Agents",
          frequent: true,
          centerY: 780,
          widthPx: 44,
          heightPx: 44,
          reachableViaOneStroke: true,
        },
      ],
    });
    expect(healthy.gatedReasons).toEqual([]);
    expect(healthy.score).toBe(100);
  });
});
