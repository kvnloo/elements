import { describe, expect, it } from "vite-plus/test";
import { APP_BRANDS } from "@t3tools/z0-openui/app-connectors";
import {
  APP_CARD_THEMES,
  appCardTheme,
  type AppCardTheme,
} from "@t3tools/z0-openui/app-card-themes";
import { avatarColor } from "@t3tools/z0-openui/openui-app-cards";

import { contrast, over, parse, type Rgb } from "../glass/themeContrastAudit";
import { MIN_CONTRAST, legibleBadge, legibleCardTheme, readableInk } from "./appCardInk";

/** Headroom shared with the feed-card tones; WCAG AA text is 4.5:1. */
const MIN = MIN_CONTRAST;
const SCHEMES = ["light", "dark"] as const;
const BRANDS = Object.keys(APP_CARD_THEMES) as Array<keyof typeof APP_CARD_THEMES>;

function solid(color: string, under: Rgb): Rgb {
  const rgba = parse(color);
  if (!rgba) throw new Error(`unparseable ${color}`);
  return over(rgba, under);
}

/** [name, ink, fill] for every text/badge pair the OpenUI app cards paint. */
function pairs(theme: AppCardTheme, state: "open" | "merged" | "closed") {
  const surface = solid(theme.surface, [0, 0, 0]);
  const alt = solid(theme.surfaceAlt, surface);
  const container = solid(theme.container, surface);
  const tone = (value: string) => solid(value, surface);
  const badge = { open: theme.success, merged: theme.done, closed: theme.danger }[state];
  const ink = (fill: string): Rgb => solid(readableInk(fill), surface);
  const list: Array<readonly [string, Rgb, Rgb]> = [
    [
      "PillButton primary: onPrimary on primary (Start)",
      tone(theme.onPrimary),
      tone(theme.primary),
    ],
    [
      "PillButton container: onContainer on container (Open in Gmail/Maps)",
      tone(theme.onContainer),
      container,
    ],
    ["PillButton outline: onSurface on surfaceAlt (Open on GitHub)", tone(theme.onSurface), alt],
    ["body text on surface", tone(theme.onSurface), surface],
    ["muted on surface", tone(theme.muted), surface],
    ["muted on surfaceAlt", tone(theme.muted), alt],
    ["muted on container (selected snippet)", tone(theme.muted), container],
    ["success on surface (Cheapest, minutes)", tone(theme.success), surface],
    ["danger on surfaceAlt (failed check)", tone(theme.danger), alt],
    [`PR state badge '${state}' ink on tone`, ink(badge), tone(badge)],
    ["PR footer disc ink on success", ink(theme.success), tone(theme.success)],
    ["PR footer disc ink on warning", ink(theme.warning), tone(theme.warning)],
    ["PR footer disc ink on done", ink(theme.done), tone(theme.done)],
    ["PR footer disc ink on danger", ink(theme.danger), tone(theme.danger)],
  ];
  return list;
}

describe("OpenUI app-card text and badge pairs hold >= 5.0:1", () => {
  const cases = BRANDS.flatMap((brand) => SCHEMES.map((scheme) => ({ brand, scheme })));
  it.each(cases)("$brand $scheme", ({ brand, scheme }) => {
    const theme = legibleCardTheme(appCardTheme(brand, scheme));
    for (const state of ["open", "merged", "closed"] as const) {
      for (const [name, ink, fill] of pairs(theme, state)) {
        expect(contrast(ink, fill), `${brand} ${scheme}: ${name}`).toBeGreaterThanOrEqual(MIN);
      }
    }
  });

  it("the dark PR 'Open' badge that measured 2.47:1 is now readable", () => {
    const theme = appCardTheme("github", "dark");
    const fill = solid(theme.success, [0, 0, 0]);
    expect(contrast([255, 255, 255], fill)).toBeLessThan(4.5);
    expect(contrast(solid(readableInk(theme.success), [0, 0, 0]), fill)).toBeGreaterThanOrEqual(
      MIN,
    );
  });

  it("mail attachment type labels and avatar initials are readable on every fill", () => {
    const fills = new Set<string>([APP_BRANDS.gmail.color]);
    for (let i = 0; i < 400; i += 1) fills.add(avatarColor(`sender-${i}`));
    expect(fills.size).toBeGreaterThan(1);
    for (const swatch of fills) {
      const { fill, ink } = legibleBadge(swatch);
      expect(
        contrast(solid(ink, [0, 0, 0]), solid(fill, [0, 0, 0])),
        swatch,
      ).toBeGreaterThanOrEqual(MIN);
    }
  });
});
