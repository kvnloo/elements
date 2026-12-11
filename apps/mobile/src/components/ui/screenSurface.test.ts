import { describe, expect, it } from "vite-plus/test";

import { androidHeaderSurfaceClass, screenContentBackdropClass } from "./screenSurface";

describe("sheet surface parity", () => {
  it("paints sheet headers on the sheet surface, pages on the toolbar tone", () => {
    expect(androidHeaderSurfaceClass(true)).toBe("bg-sheet-solid");
    expect(androidHeaderSurfaceClass(false)).toBe("bg-header");
  });
  it("seamless content cards share the sheet surface", () => {
    expect(screenContentBackdropClass(true)).toBe("bg-sheet-solid");
    expect(screenContentBackdropClass(false)).toBe("bg-header");
  });
});
