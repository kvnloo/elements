import { expect, it } from "vite-plus/test";

import { blockerDeck, canSwipeAnswers, pruneBlockerKeys } from "./blocker-deck";

const none = new Set<string>();
const cards = (...keys: string[]) => keys.map((key) => ({ key }));

it("never lets a swipe send an answer with nothing in it", () => {
  expect(canSwipeAnswers({})).toBe(false);
  expect(canSwipeAnswers({ days: [] })).toBe(false);
  expect(canSwipeAnswers({ notes: "" })).toBe(false);
  expect(canSwipeAnswers({ color: "Teal", notes: "" })).toBe(true);
  expect(canSwipeAnswers({ color: "Teal", days: [] })).toBe(false);
  expect(canSwipeAnswers({ color: "Teal", days: ["Monday"] })).toBe(true);
});

it("keeps the card on screen when an older blocker arrives", () => {
  expect(blockerDeck(cards("older", "shown"), none, none, "shown").current?.key).toBe("shown");
});

it("moves on when the shown blocker is answered somewhere else", () => {
  expect(blockerDeck(cards("next"), none, none, "gone").current?.key).toBe("next");
});

it("hides an answered card but still counts a skipped one", () => {
  expect(blockerDeck(cards("a", "b", "c"), new Set(["a"]), new Set(["b"]), "a")).toEqual({
    current: { key: "c" },
    waiting: 2,
    skippedCount: 1,
  });
  expect(blockerDeck(cards("a"), none, new Set(["a"]), "a")).toEqual({
    current: null,
    waiting: 1,
    skippedCount: 1,
  });
});

it("treats whitespace-only answers as empty for swipe-to-send", () => {
  expect(canSwipeAnswers({ notes: "   " })).toBe(false);
  expect(canSwipeAnswers({ days: ["   "] })).toBe(false);
  expect(canSwipeAnswers({ color: "Teal", days: ["   "] })).toBe(false);
});

it("prunes stale handled and skipped keys so a re-emitted wait blocker is shown again", () => {
  const waitKey = "local:thread-1:wait:";
  const initialHandled = new Set([waitKey, "local:thread-2:approval:req-1"]);

  // Preserves reference identity while all tracked keys are still live.
  expect(pruneBlockerKeys(initialHandled, cards(waitKey, "local:thread-2:approval:req-1"))).toBe(
    initialHandled,
  );
  expect(pruneBlockerKeys(none, cards(waitKey))).toBe(none);

  // Drops keys absent from the server snapshot while preserving still-live keys.
  const pruned = pruneBlockerKeys(initialHandled, cards("local:thread-2:approval:req-1"));
  expect([...pruned]).toEqual(["local:thread-2:approval:req-1"]);

  // When the same wait key is emitted again later, the deck surfaces it instead of hiding it.
  expect(blockerDeck(cards(waitKey), pruned, none, null)).toEqual({
    current: { key: waitKey },
    waiting: 1,
    skippedCount: 0,
  });
});
