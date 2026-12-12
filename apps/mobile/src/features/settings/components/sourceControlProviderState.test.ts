import { sourceControlInstallHintText } from "@t3tools/client-runtime/contract-labels";
import { describe, expect, it } from "vite-plus/test";

import { plainInstallHint, sourceControlProviderInteractive } from "./sourceControlProviderState";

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
      "Install the Origin CLI with curl -fsSL https://downloads.cursor.com/origin/install.sh | sh, then run origin auth login.",
    );
    expect(plainInstallHint("Install the Azure tools (`az`).")).not.toContain("`");
  });
});
