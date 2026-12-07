import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));

import { buildRippleBoardUrl, displayRippleOrigin, parseRippleDeskUrl } from "./rippleConfig";

describe("rippleConfig", () => {
  it("parses a tailnet Ripple HQ URL, preserves #t= fragment, and builds board URLs", () => {
    const parsed = parseRippleDeskUrl(
      "https://studio.taila30dc.ts.net:43290/?mode=desk&board=hq#t=secret_tok_999",
    );
    expect(parsed).toEqual({
      origin: "https://studio.taila30dc.ts.net:43290",
      pathname: "/",
      tokenHash: "#t=secret_tok_999",
    });
    expect(buildRippleBoardUrl(parsed!, "hq")).toBe(
      "https://studio.taila30dc.ts.net:43290/?mode=desk&board=hq#t=secret_tok_999",
    );
    expect(buildRippleBoardUrl(parsed!, "taku")).toBe(
      "https://studio.taila30dc.ts.net:43290/?mode=desk&board=taku#t=secret_tok_999",
    );
    expect(buildRippleBoardUrl(parsed!, "room")).toBe(
      "https://studio.taila30dc.ts.net:43290/?mode=canvas#t=secret_tok_999",
    );
    expect(displayRippleOrigin(parsed!)).toBe("https://studio.taila30dc.ts.net:43290");
    expect(displayRippleOrigin(parsed!)).not.toContain("secret_tok_999");
  });

  it("extracts an https URL from pasted multi-line text and allows loopback http", () => {
    const pasted = parseRippleDeskUrl(
      "Open HQ:\nhttps://studio.taila30dc.ts.net:43290/#t=abc123\n",
    );
    expect(pasted?.origin).toBe("https://studio.taila30dc.ts.net:43290");
    expect(pasted?.tokenHash).toBe("#t=abc123");

    const local = parseRippleDeskUrl("http://127.0.0.1:43290/#t=dev");
    expect(local?.origin).toBe("http://127.0.0.1:43290");
  });

  it("rejects insecure non-loopback http, credentials, and non-http schemes", () => {
    for (const bad of [
      "",
      "not a url",
      "http://studio.taila30dc.ts.net:43290/#t=abc",
      "https://user:pass@studio.taila30dc.ts.net:43290/#t=abc",
      "javascript:alert(1)",
      "file:///etc/passwd",
    ]) {
      expect(parseRippleDeskUrl(bad)).toBeNull();
    }
  });
});
