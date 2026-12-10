import * as NodeFS from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import {
  resolveShowcaseFamily,
  SHOWCASE_FAMILIES,
  SHOWCASE_KIND_FAMILY,
  showcaseDeepLink,
} from "./showcaseFamilies";
import { SHOWCASE_ENABLED } from "./flag";

const surfaces = JSON.parse(
  NodeFS.readFileSync(
    new URL("../../../../../packages/z0-mobile-e2e/surfaces.json", import.meta.url),
    "utf8",
  ),
) as { surfaces: Array<{ id: string; kind: string }> };

describe("showcase families", () => {
  it("is off unless EXPO_PUBLIC_SHOWCASE=1", () => {
    expect(process.env.EXPO_PUBLIC_SHOWCASE).not.toBe("1");
    expect(SHOWCASE_ENABLED).toBe(false);
  });

  it("maps every non-route surface kind in surfaces.json to a family", () => {
    const kinds = new Set(surfaces.surfaces.map((s) => s.kind).filter((k) => k !== "route"));
    for (const kind of kinds) expect(SHOWCASE_KIND_FAMILY, kind).toHaveProperty(kind);
  });

  it("only maps to declared families", () => {
    for (const family of Object.values(SHOWCASE_KIND_FAMILY)) {
      expect(SHOWCASE_FAMILIES).toContain(family);
    }
  });

  it("resolves families, surface ids and unknown ids", () => {
    expect(resolveShowcaseFamily("toast")).toBe("toast");
    expect(resolveShowcaseFamily("menu:components/ui/AndroidAnchoredMenu.android.tsx")).toBe(
      "menu",
    );
    expect(resolveShowcaseFamily("bottom-sheet:components/ui/AppBar.android.tsx")).toBe("sheet");
    expect(resolveShowcaseFamily("dialog:App.tsx")).toBe("alert");
    expect(resolveShowcaseFamily("nope")).toBe("catalog");
    expect(resolveShowcaseFamily(undefined)).toBe("catalog");
  });

  it("builds the deep link the explorer opens", () => {
    expect(showcaseDeepLink("elements", "sheet")).toBe("elements://showcase/surface?id=sheet");
  });
});
