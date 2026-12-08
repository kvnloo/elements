import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));

import { cursorKey, parsePairingLink } from "./pairing";

const origin = "https://0.taila30dc.ts.net:8791";
const link = (url: string, token = "tok_abcdefgh1234") =>
  `z0live://pair?url=${encodeURIComponent(url)}&token=${token}`;

describe("parsePairingLink", () => {
  it("accepts the broker's QR deeplink for a tailnet https origin", () => {
    expect(parsePairingLink(link(origin))).toEqual({ origin, token: "tok_abcdefgh1234" });
  });

  it("rejects non-tailnet, non-https, credentialed or pathful origins and short tokens", () => {
    for (const bad of [
      "https://evil.example.com:8791",
      "http://0.taila30dc.ts.net:8791",
      "https://u:p@0.taila30dc.ts.net:8791",
      `${origin}/x`,
      "https://.ts.net",
    ]) {
      expect(parsePairingLink(link(bad))).toBeNull();
    }
    expect(parsePairingLink(link(origin, "short"))).toBeNull();
    expect(parsePairingLink("https://0.taila30dc.ts.net:8791/?token=tok_abcdefgh1234")).toBeNull();
    expect(parsePairingLink("not a url")).toBeNull();
  });

  it("finds the link inside pasted multi-line `z0live pair` output", () => {
    const output = [
      "Paired t3code.",
      `Pairing link: ${link(origin)}`,
      "Keep the link private. It grants device access until revoked.",
      "",
    ].join("\n");
    expect(parsePairingLink(output)).toEqual({ origin, token: "tok_abcdefgh1234" });
    expect(parsePairingLink(`  "${link(origin)}"\r\n`)).toEqual({
      origin,
      token: "tok_abcdefgh1234",
    });
  });

  it("never pairs a bare https link, even inside pasted output", () => {
    const bare = `${origin}/?token=tok_abcdefgh1234`;
    expect(parsePairingLink(`Pairing link: ${bare}\n`)).toBeNull();
    expect(parsePairingLink(`evil+${link(origin)}`)).toBeNull();
    expect(parsePairingLink(`${link("https://evil.example.com:8791")}\n${bare}`)).toBeNull();
  });

  it("scopes the inbox cursor to the paired token without embedding it", () => {
    const a = cursorKey({ origin, token: "tok_abcdefgh1234" });
    expect(a).not.toContain("tok_abcdefgh1234");
    expect(a).not.toBe(cursorKey({ origin, token: "tok_zzzzzzzz9999" }));
  });
});
