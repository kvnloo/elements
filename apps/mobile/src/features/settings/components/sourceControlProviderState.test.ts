import { sourceControlInstallHintText } from "@t3tools/client-runtime/contract-labels";
import { describe, expect, it } from "vite-plus/test";

import {
  plainInstallHint,
  shortProviderVersion,
  sourceControlProviderInteractive,
} from "./sourceControlProviderState";

describe("sourceControlProviderInteractive", () => {
  it("gives switches and navigation only to providers the server has", () => {
    expect(sourceControlProviderInteractive({ status: "available" })).toBe(true);
    expect(sourceControlProviderInteractive({ status: "missing" })).toBe(false);
  });
});

describe("plainInstallHint", () => {
  it("leaves no raw backtick in the fixed server hints (R36 P1-NEW-1)", () => {
    const hint =
      "Install the Origin CLI with `curl -fsSL https://downloads.cursor.com/origin/install.sh | sh`, then run `origin auth login`.";
    expect(sourceControlInstallHintText(hint)).toBe(hint);
    expect(plainInstallHint(hint)).toBe(
      "Install the Origin CLI with curl -fsSL https://downloads.cursor.com/origin/install.sh\u00a0|\u00a0sh, then run origin auth login.",
    );
    expect(plainInstallHint("Install the Azure tools (`az`).")).not.toContain("`");
  });

  it("never leaves a breaking space around a pipe suffix (R37 P2)", () => {
    for (const suffix of ["sh", "bash"]) {
      const out = plainInstallHint(`Run \`curl -fsSL https://x.dev/install.sh | ${suffix}\`.`);
      expect(out).toContain(`install.sh\u00a0|\u00a0${suffix}`);
      expect(out).not.toMatch(/ \| | \|\u00a0|\u00a0\| /);
    }
  });
});

describe("shortProviderVersion (R37 P2)", () => {
  it("shortens verbose CLI version output so the row never ellipsizes", () => {
    expect(shortProviderVersion("gh version 2.105.0 (2026-11-02)")).toBe("gh 2.105.0");
    expect(shortProviderVersion("glab version v1.50.0")).toBe("glab 1.50.0");
  });

  it("drops a trailing parenthetical and keeps plain versions", () => {
    expect(shortProviderVersion("2.105.0 (2026-11-02)")).toBe("2.105.0");
    expect(shortProviderVersion("2.105.0")).toBe("2.105.0");
    expect(shortProviderVersion(null)).toBeNull();
    expect(shortProviderVersion("   ")).toBeNull();
  });
});
