import { describe, expect, it } from "vite-plus/test";

import { sourceControlProviderInteractive } from "./sourceControlProviderState";

describe("sourceControlProviderInteractive", () => {
  it("gives switches and navigation only to providers the server has", () => {
    expect(sourceControlProviderInteractive({ status: "available" })).toBe(true);
    expect(sourceControlProviderInteractive({ status: "missing" })).toBe(false);
  });
});
