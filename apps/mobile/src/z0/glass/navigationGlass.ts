import {
  flattenThemeColor,
  themeColorWithContrast,
  type MobileThemeVariables,
} from "../../lib/mobileTheme";
import { contrast, over, parse, TEXT_CONTRAST_MINIMUM, type Rgb } from "./themeContrastAudit";
import { colorWithAlphaHex } from "./windowGlass";

/** A see-through window: the floating pill becomes a glass pane like the cards. */
export interface AndroidNavigationGlass {
  /** Pane opacity from the window-glass plan (`WindowGlassPlan.pane`). */
  readonly pane: number;
  /** The tint painted over the wallpaper at the root (`windowGlassRootColor`). */
  readonly rootColor: string;
}

// Backdrops the pill can land over in glass mode: root tint on black/white wallpaper or card.
function glassBackdrops(colors: MobileThemeVariables, glass: AndroidNavigationGlass) {
  return ["#000000", "#ffffff"].flatMap((wallpaper) => {
    const tinted = flattenThemeColor(glass.rootColor, wallpaper);
    return [tinted, flattenThemeColor(colors["--color-grouped-card"], tinted)];
  });
}

/**
 * Window blur skips app rows, so bare pane alpha lets scrolling labels collide with pill icons.
 * Cap content contrast through the pill at this ceiling so rows fade to a faint ghost.
 */
export const GLASS_PILL_CONTENT_GHOST_MAX = 1.25;

// Every text and icon color a row can paint under the pill.
const CONTENT_ROLES = [
  "--color-foreground",
  "--color-foreground-secondary",
  "--color-foreground-muted",
  "--color-icon",
  "--color-primary",
  "--color-primary-text",
  "--color-md-body",
  "--color-md-link",
] as const;

const WALLPAPER_EXTREMES: ReadonlyArray<Rgb> = [
  [0, 0, 0],
  [255, 255, 255],
];

/**
 * Worst contrast of row content against the pill around it, seen through a pill of `alpha`.
 * Blends stay unrounded: rounding each layer to 8 bits hides up to 0.01 of the ratio.
 */
export function glassPillContentGhost(
  colors: MobileThemeVariables,
  glass: AndroidNavigationGlass,
  alpha: number,
): number {
  const secondary = parse(colors["--color-secondary"]);
  const root = parse(glass.rootColor);
  const card = parse(colors["--color-grouped-card"]);
  if (!secondary || !root || !card) return 1;
  const fill = [secondary[0], secondary[1], secondary[2], alpha] as const;
  const contents = CONTENT_ROLES.flatMap((role) => {
    const content = colors[role] && parse(colors[role]);
    return content ? [content] : [];
  });
  return Math.max(
    1,
    ...WALLPAPER_EXTREMES.flatMap((wallpaper) => {
      const tinted = over(root, wallpaper);
      return [tinted, over(card, tinted)].flatMap((backdrop) => {
        const around = over(fill, backdrop);
        return contents.map((content) => contrast(over(fill, over(content, backdrop)), around));
      });
    }),
  );
}

/**
 * The pill's opacity: the pane alpha when that already hides content, otherwise the least alpha
 * that does. Alpha moves in 1/255 steps because that is what the color stores; solving finer and
 * rounding afterwards can land below the answer. The wallpaper tints through whatever is left.
 */
export function glassPillAlpha(colors: MobileThemeVariables, glass: AndroidNavigationGlass) {
  const hides = (step: number) =>
    glassPillContentGhost(colors, glass, step / 255) <= GLASS_PILL_CONTENT_GHOST_MAX;
  let low = Math.round(glass.pane * 255);
  if (hides(low)) return low / 255;
  let high = 255;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (hides(middle)) high = middle;
    else low = middle;
  }
  return high / 255;
}

// Pill is a glass pane thick enough to hide scrolling rows; text stays >=4.5:1 over every backdrop.
export function glassFloatingColors(colors: MobileThemeVariables, glass: AndroidNavigationGlass) {
  const containerColor = colorWithAlphaHex(
    colors["--color-secondary"],
    glassPillAlpha(colors, glass),
  );
  const pills = glassBackdrops(colors, glass).map((backdrop) =>
    flattenThemeColor(containerColor, backdrop),
  );
  const indicatorColor = themeColorWithContrast(
    flattenThemeColor(colors["--color-secondary"], pills[0]!),
    pills,
    1.5,
  );
  const foreground = colors["--color-secondary-foreground"];
  return {
    containerColor,
    indicatorColor,
    selectedColor: themeColorWithContrast(
      flattenThemeColor(foreground, indicatorColor),
      indicatorColor,
      TEXT_CONTRAST_MINIMUM,
    ),
    unselectedColor: themeColorWithContrast(
      flattenThemeColor(foreground, pills[0]!),
      pills,
      TEXT_CONTRAST_MINIMUM,
    ),
  };
}
