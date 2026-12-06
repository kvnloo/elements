import { describe, expect, it } from "vite-plus/test";

import { rebrandCatalog, rebrandText, resolveBrandConfig, Z0_BRAND, Z0_WORDMARK } from "./index.ts";

describe("@t3tools/z0-brand", () => {
  it("exports z0code defaults and wordmark geometry", () => {
    expect(Z0_BRAND.name).toBe("z0code");
    expect(Z0_BRAND.shortName).toBe("z0");
    expect(Z0_BRAND.wordmarkPrefix).toBe("z0");
    expect(Z0_BRAND.wordmarkSuffix).toBe("code");
    expect(Z0_BRAND.unofficialNotice).toContain("pingdotgg/t3code");
    expect(Z0_WORDMARK.viewBox).toBe("15.5309 37 94.3941 56.96");
    expect(Z0_WORDMARK.path.length).toBeGreaterThan(20);
  });

  it("supports env overrides without editing source code", () => {
    const custom = resolveBrandConfig({
      Z0_BRAND_NAME: "CustomCode",
      Z0_BRAND_SHORT_NAME: "cc",
    });
    expect(custom.name).toBe("CustomCode");
    expect(custom.shortName).toBe("cc");
    expect(custom.productName).toBe("CustomCode (Beta)");
    expect(custom.nightlyProductName).toBe("CustomCode (Nightly)");
    expect(custom.mobile.development).toBe("CustomCode Dev");
  });

  it("rebrands standalone T3 Code copy while preserving T3 Connect and identifiers", () => {
    expect(rebrandText("Welcome to T3 Code with T3 Connect by T3 Tools.")).toBe(
      "Welcome to z0code with T3 Connect by T3 Tools.",
    );
    expect(rebrandText("Ein anderer T3-Code-Server nutzt T3CODE_HOME.")).toBe(
      "Ein anderer z0code-Server nutzt T3CODE_HOME.",
    );
    expect(rebrandText("https://github.com/pingdotgg/t3code")).toBe(
      "https://github.com/pingdotgg/t3code",
    );
  });

  it("rebrands nested translation catalogs without mutating the source", () => {
    const source = {
      a: "Open T3 Code",
      b: ["Use ", "T3 Code", " with ", "T3 Connect"],
    };
    const result = rebrandCatalog(source);
    expect(result).toEqual({
      a: "Open z0code",
      b: ["Use ", "z0code", " with ", "T3 Connect"],
    });
    expect(source.a).toBe("Open T3 Code");
  });
});
