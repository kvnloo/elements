import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  addUxFeedbackItem,
  clearUxFeedbackItems,
  recordUxPromptDecline,
  removeUxFeedbackItem,
  resetUxFeedbackStoreForTest,
  setUxAnalyticsEnabled,
  setUxProactivePromptEnabled,
  uxFeedbackStore,
} from "./uxFeedbackStore";

describe("uxFeedbackStore", () => {
  beforeEach(() => {
    const backing = new Map<string, string>();
    resetUxFeedbackStoreForTest({
      getItem: (key) => backing.get(key) ?? null,
      setItem: (key, value) => {
        backing.set(key, value);
      },
    });
  });

  it("anonymizes queued UX notes automatically before storing", () => {
    const item = addUxFeedbackItem({
      rawText: "Blur failed on /Users/kvn/secret from 100.117.226.39:5555",
      screen: "Home",
      category: "visual",
    });
    expect(item).not.toBeNull();
    expect(item!.text).not.toContain("/Users/kvn");
    expect(item!.text).not.toContain("100.117.226.39");
    expect(uxFeedbackStore.get().items).toHaveLength(1);

    removeUxFeedbackItem(item!.id);
    expect(uxFeedbackStore.get().items).toHaveLength(0);
  });

  it("permanently stops proactive prompts once user declines more than once (>= 2)", () => {
    expect(uxFeedbackStore.get().proactivePromptEnabled).toBe(true);
    recordUxPromptDecline();
    expect(uxFeedbackStore.get().declineCount).toBe(1);
    expect(uxFeedbackStore.get().proactivePromptEnabled).toBe(true);

    recordUxPromptDecline();
    expect(uxFeedbackStore.get().declineCount).toBe(2);
    expect(uxFeedbackStore.get().proactivePromptEnabled).toBe(false);

    setUxProactivePromptEnabled(true);
    expect(uxFeedbackStore.get().declineCount).toBe(0);
    expect(uxFeedbackStore.get().proactivePromptEnabled).toBe(true);
  });

  it("respects analytics opt-out and clears queued notes cleanly", () => {
    setUxAnalyticsEnabled(false);
    expect(
      addUxFeedbackItem({
        rawText: "Top bar buttons unreachable",
        screen: "Thread",
        category: "ergonomics",
      }),
    ).toBeNull();

    setUxAnalyticsEnabled(true);
    addUxFeedbackItem({
      rawText: "Timeline rail smooth",
      screen: "Thread",
      category: "gesture",
    });
    expect(uxFeedbackStore.get().items).toHaveLength(1);
    clearUxFeedbackItems();
    expect(uxFeedbackStore.get().items).toHaveLength(0);
  });
});
