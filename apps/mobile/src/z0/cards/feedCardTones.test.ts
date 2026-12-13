import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { contrast, parse, type Rgb } from "../glass/themeContrastAudit";
import { RECEIPT_DOT, SECONDARY_PILL_OUTLINE, TONE_DOT } from "./feedCardTones";

const CSS = NodeFS.readFileSync(
  NodePath.resolve(__dirname, "../../../generated-uniwind-themes.css"),
  "utf8",
);

/** theme variant name -> { "--color-x": "#hex" } from the generated Uniwind theme sheet. */
function themes(): ReadonlyMap<string, ReadonlyMap<string, string>> {
  const out = new Map<string, Map<string, string>>();
  for (const block of CSS.split("@variant ").slice(1)) {
    const name = block.slice(0, block.indexOf(" ")).trim();
    const vars = new Map<string, string>();
    for (const [, key, value] of block.matchAll(/(--color-[\w-]+):\s*(#[\da-f]+);/giu)) {
      vars.set(key!, value!);
    }
    out.set(name, vars);
  }
  return out;
}

const THEMES = themes();
const bg = (token: string) => `--color-${token.replace(/^bg-/u, "")}`;
const ink = (vars: ReadonlyMap<string, string>, key: string): Rgb => {
  const parsed = parse(vars.get(key) ?? "");
  if (!parsed) throw new Error(`missing ${key}`);
  return [parsed[0], parsed[1], parsed[2]];
};

describe("FeedCard tones across all 12 themes", () => {
  it("covers all 12 themes", () => {
    expect(THEMES.size).toBe(12);
  });

  it.each([...THEMES])("%s: status dots hold >= 3.0:1 against bg-card-alt", (_name, vars) => {
    const card = ink(vars, "--color-card-alt");
    const dots = [...Object.values(TONE_DOT), RECEIPT_DOT.verified, RECEIPT_DOT.unverified];
    for (const dot of dots) {
      expect(contrast(ink(vars, bg(dot)), card), dot).toBeGreaterThanOrEqual(3);
    }
  });

  it.each([...THEMES])(
    "%s: Allow / Decline labels hold >= 4.5:1, outline >= 3.0:1",
    (_name, vars) => {
      const card = ink(vars, "--color-card-alt");
      expect(
        contrast(ink(vars, "--color-primary-foreground"), ink(vars, "--color-primary")),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(ink(vars, "--color-secondary-foreground"), ink(vars, "--color-secondary")),
      ).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ink(vars, "--color-foreground-secondary"), card)).toBeGreaterThanOrEqual(3);
      expect(SECONDARY_PILL_OUTLINE).toContain("border-foreground-secondary");
    },
  );

  it("never paints a dot with the pale warning/danger container tints", () => {
    for (const dot of [...Object.values(TONE_DOT), ...Object.values(RECEIPT_DOT)]) {
      expect(dot).not.toMatch(/^bg-(warning|danger|primary)$/u);
    }
  });
});
