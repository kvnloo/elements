import { describe, expect, it } from "vite-plus/test";

import { OPENUI_APPS_PROOF_CODE, OPENUI_APP_CARD_NAMES } from "./openUiAppsProof";

// Parsing against the live library needs react-native (Flow source) and is covered on device by
// gallery-pdf-e2e.py; this pins the fixture shape: every statement is defined and referenced.
describe("OpenUI app cards proof fixture", () => {
  const lines = OPENUI_APPS_PROOF_CODE.split("\n");

  it("defines each of the four app cards exactly once", () => {
    for (const name of OPENUI_APP_CARD_NAMES) {
      expect(OPENUI_APPS_PROOF_CODE.split(`= ${name}(`)).toHaveLength(2);
    }
  });

  it("roots a Board that references every card statement", () => {
    expect(lines[0]).toMatch(/^root = Board\(/);
    const ids = lines.slice(1).map((line) => line.split(" = ")[0]);
    expect(ids).toHaveLength(OPENUI_APP_CARD_NAMES.length);
    for (const id of ids) expect(lines[0]).toContain(id as string);
  });

  it("starts the Route card on step 2 so Previous and Next are both enabled", () => {
    const route = lines.find((line) => line.startsWith("route = "))!;
    expect(route).toMatch(/\], null, null, null, 1\)$/);
    expect(route.match(/"(Head|Turn|Arrive)[^"]*"/g)!.length).toBeGreaterThanOrEqual(3);
  });

  it("keeps parentheses and brackets balanced on every line", () => {
    for (const line of lines) {
      const text = line.replace(/"(?:[^"\\]|\\.)*"/g, '""');
      for (const [open, close] of [
        ["(", ")"],
        ["[", "]"],
        ["{", "}"],
      ] as const)
        expect(text.split(open).length).toBe(text.split(close).length);
    }
  });
});
