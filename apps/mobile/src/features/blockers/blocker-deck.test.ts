import { expect, it } from "vite-plus/test";

import { blockerDeck } from "./blocker-deck";

const none = new Set<string>();
const cards = (...keys: string[]) => keys.map((key) => ({ key }));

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
