/** `none` is the only empty list the user can fix, so it alone gets the "Add a provider" row. */
export type ThreadSettingsEmptyKind = "favorites" | "filtered" | "none";

export function threadSettingsEmptyKind(input: {
  readonly favoritesOnly: boolean;
  readonly providerFilter: unknown;
  readonly searchQuery: string;
}): ThreadSettingsEmptyKind {
  const hasQuery = input.searchQuery.trim().length > 0;
  if (input.favoritesOnly && input.providerFilter === null && !hasQuery) return "favorites";
  if (input.favoritesOnly || input.providerFilter !== null || hasQuery) return "filtered";
  return "none";
}

/**
 * Row floor in dp. `min-h-11` (2.75rem) compiles to 38.5dp under Uniwind's 14px root rem, so the S22+
 * measured 105px = 40.0dp; 46 measures >= 120px (45.7dp), same as WORKSPACE_ROW_MIN_HEIGHT_DP.
 */
export const THREAD_SETTINGS_ADD_PROVIDER_MIN_HEIGHT_DP = 46;

// Literal class (not interpolated) so Tailwind/Uniwind can see and emit it; keep in sync with the constant.
export const THREAD_SETTINGS_ADD_PROVIDER_ROW_CLASS =
  "mt-4 min-h-[46px] flex-row items-center justify-center gap-2 px-4 py-3 active:opacity-70";
export const THREAD_SETTINGS_ADD_PROVIDER_TEXT_CLASS = "text-sm text-primary-text underline";

/** The sheet sits in a nested stack; `navigate` bubbles up to the root Providers settings page. */
export function openProviderSettings(navigation: {
  readonly navigate: (name: "SettingsProviderAccounts") => void;
}): void {
  navigation.navigate("SettingsProviderAccounts");
}
