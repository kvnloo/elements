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
      "Install the Origin CLI with\ncurl -fsSL\nhttps://downloads.cursor.com/origin/install\u2060.\u2060sh\u00a0|\u00a0sh, then run origin auth login.",
    );
    expect(plainInstallHint("Install the Azure tools (`az`).")).not.toContain("`");
  });

  it("never leaves a breaking space around a pipe suffix (R37 P2)", () => {
    for (const suffix of ["sh", "bash"]) {
      const out = plainInstallHint(`Run \`curl -fsSL https://x.dev/install.sh | ${suffix}\`.`);
      expect(out).toContain(`install\u2060.\u2060sh\u00a0|\u00a0${suffix}`);
      expect(out).not.toMatch(/ \| | \|\u00a0|\u00a0\| /);
    }
  });

  it("breaks the install command only at spaces, never inside install.sh (R39 Item 4)", () => {
    const out = plainInstallHint(
      "Install the Origin CLI with `curl -fsSL https://downloads.cursor.com/origin/install.sh | sh`, then run `origin auth login`.",
    );
    // The command sits on its own lines; the script name and pipe are joined, so the URL line
    // can only wrap at a slash or before `then`.
    const [, flagsLine, urlLine = ""] = out.split("\n");
    expect(flagsLine).toBe("curl -fsSL");
    expect(urlLine).not.toMatch(/install\.sh/);
    expect(urlLine).toContain("install\u2060.\u2060sh\u00a0|\u00a0sh,");
    expect(urlLine.startsWith("https://downloads.cursor.com/origin/")).toBe(true);
    expect(out).not.toContain("`");
  });

  it("does not split a hyphenated URL such as gitlab-org (R39 Item 4)", () => {
    const out = plainInstallHint(
      "Install the GitLab command-line tool (`glab`) from https://gitlab.com/gitlab-org/cli or your package manager.",
    );
    expect(out).toContain("https://gitlab.com/gitlab-\u2060org/cli");
    expect(out).not.toContain("\n");
    expect(out).not.toContain("`");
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
