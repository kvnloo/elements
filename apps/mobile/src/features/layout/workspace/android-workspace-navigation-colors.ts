import {
  flattenThemeColor,
  isDarkThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeVariables,
} from "../../../lib/mobileTheme";
import {
  glassFloatingColors,
  type AndroidNavigationGlass,
} from "../../../z0/glass/navigationGlass";

// A dark page swallows the native shadow, so the fill alone has to lift the pill off the page
// and off the cards it floats over.
function floatingContainerColor(colors: MobileThemeVariables) {
  const screen = colors["--color-screen"];
  const fill = flattenThemeColor(colors["--color-secondary"], screen);
  if (!isDarkThemeColor(screen)) return fill;
  return themeColorWithContrast(
    fill,
    [screen, flattenThemeColor(colors["--color-grouped-card"], screen)],
    1.25,
  );
}

export function androidWorkspaceNavigationColors(
  colors: MobileThemeVariables,
  rail: boolean,
  floating = false,
  glass?: AndroidNavigationGlass,
) {
  if (floating && !rail && glass) return glassFloatingColors(colors, glass);
  const screen = colors["--color-screen"];
  const header = flattenThemeColor(colors["--color-header"], screen);
  const containerColor = rail
    ? header
    : floating
      ? floatingContainerColor(colors)
      : flattenThemeColor(themeColorWithAlpha(colors["--color-header-foreground"], 0.05), header);
  // The lifted dark pill already took the secondary fill's place, so its indicator lifts further.
  const indicatorColor = themeColorWithContrast(
    floating && isDarkThemeColor(screen)
      ? containerColor
      : flattenThemeColor(colors["--color-secondary"], containerColor),
    containerColor,
    1.5,
  );
  return {
    containerColor,
    indicatorColor,
    selectedColor: themeColorWithContrast(
      flattenThemeColor(colors["--color-secondary-foreground"], indicatorColor),
      [indicatorColor, containerColor],
    ),
    unselectedColor: floating
      ? themeColorWithContrast(
          flattenThemeColor(colors["--color-secondary-foreground"], containerColor),
          containerColor,
        )
      : flattenThemeColor(colors["--color-header-foreground"], containerColor),
  };
}

const FLOATING_PILL_BORDER_MIN_CONTRAST = 1.65;

/**
 * Hairline for the floating pill. In light themes its tonal fill matches the grouped cards it
 * floats over (pink on pink, R36 P2-3), so the edge alone separates it. Dark lifts by fill.
 * Not used when the glass lens draws the pill.
 */
export function floatingPillBorder(colors: MobileThemeVariables) {
  const screen = colors["--color-screen"];
  if (isDarkThemeColor(screen)) return null;
  const card = flattenThemeColor(colors["--color-grouped-card"], screen);
  // R37 rescore: the header-border token alone still read as low separation on the pale page.
  const color = themeColorWithContrast(
    flattenThemeColor(colors["--color-header-border"], screen),
    [screen, card],
    FLOATING_PILL_BORDER_MIN_CONTRAST,
  );
  return { width: 1, color };
}
