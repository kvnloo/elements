import { expect, it } from "vite-plus/test";

import {
  canStartSwipeLeave,
  resolveDragLabelPresentation,
  resolveSwipeAnimationOutcome,
  resolveSwipeDragTranslation,
  resolveSwipeLeaveDistance,
  resolveSwipeRelease,
  runSwipeCardFinish,
} from "./swipe-card-logic";

it("uses a full fallback exit distance when triggered before layout measures card width", () => {
  expect(resolveSwipeLeaveDistance(0)).toBe(384);
  expect(resolveSwipeLeaveDistance(-10)).toBe(384);
  expect(resolveSwipeLeaveDistance(320)).toBe(344);
});

it("blocks duplicate button leaves and ignores pan events once a leave has started", () => {
  expect(canStartSwipeLeave(false, false)).toBe(true);
  expect(canStartSwipeLeave(true, false)).toBe(false);
  expect(canStartSwipeLeave(false, true)).toBe(false);

  expect(
    resolveSwipeDragTranslation({
      leaving: true,
      translationX: 120,
      leftEnabled: true,
      rightEnabled: true,
    }),
  ).toBeNull();
  expect(
    resolveSwipeDragTranslation({
      leaving: false,
      translationX: 120,
      leftEnabled: true,
      rightEnabled: false,
    }),
  ).toBe(30);

  expect(
    resolveSwipeRelease({
      leaving: true,
      canceled: false,
      cardWidth: 320,
      translationX: 200,
      velocityX: 1200,
      leftEnabled: true,
      rightEnabled: true,
    }),
  ).toEqual({ kind: "ignore" });
  expect(
    resolveSwipeRelease({
      leaving: false,
      canceled: false,
      cardWidth: 320,
      translationX: 200,
      velocityX: 0,
      leftEnabled: true,
      rightEnabled: true,
    }),
  ).toEqual({ kind: "commit", side: "right", targetX: 344 });
});

it("maps interrupted leave animations to reset instead of stalling or finishing", () => {
  expect(resolveSwipeAnimationOutcome(true)).toBe("finish");
  expect(resolveSwipeAnimationOutcome(false)).toBe("reset");
  expect(resolveSwipeAnimationOutcome(undefined)).toBe("reset");
});

it("resets card state when action.run throws or returns false, and skips reset after unmount", async () => {
  let resets = 0;
  await runSwipeCardFinish({
    run: () => false,
    isMounted: () => true,
    onReset: () => {
      resets += 1;
    },
  });
  expect(resets).toBe(1);

  await expect(
    runSwipeCardFinish({
      run: async () => {
        throw new Error("network down");
      },
      isMounted: () => true,
      onReset: () => {
        resets += 1;
      },
    }),
  ).rejects.toThrow("network down");
  expect(resets).toBe(2);

  await runSwipeCardFinish({
    run: () => false,
    isMounted: () => false,
    onReset: () => {
      resets += 1;
    },
  });
  expect(resets).toBe(2);
});

it("uses the button label and action tone when sending programmatically with swipe disabled", () => {
  expect(
    resolveDragLabelPresentation({
      actionLabel: "Pick an answer first",
      actionTone: "good",
      actionEnabled: false,
      overrideLabel: "Send blank",
    }),
  ).toEqual({ label: "Send blank", tone: "good" });

  // Normal drag while swipe is disabled keeps the disabled hint in neutral tone.
  expect(
    resolveDragLabelPresentation({
      actionLabel: "Pick an answer first",
      actionTone: "good",
      actionEnabled: false,
      overrideLabel: null,
    }),
  ).toEqual({ label: "Pick an answer first", tone: "neutral" });

  // When swipe is enabled, keep the action label even if a button triggered it.
  expect(
    resolveDragLabelPresentation({
      actionLabel: "Send",
      actionTone: "good",
      actionEnabled: true,
      overrideLabel: "Send answers",
    }),
  ).toEqual({ label: "Send", tone: "good" });
});
