import { describe, expect, it, vi } from "vite-plus/test";

import {
  THREAD_SETTINGS_ADD_PROVIDER_MIN_HEIGHT_DP,
  THREAD_SETTINGS_ADD_PROVIDER_ROW_CLASS,
  THREAD_SETTINGS_ADD_PROVIDER_TEXT_CLASS,
  openProviderSettings,
  threadSettingsEmptyKind,
} from "./threadSettingsEmptyState";

describe("threadSettingsEmptyKind (R37 P1-NEW-A)", () => {
  it("offers Add a provider only when no filter explains the empty list", () => {
    expect(
      threadSettingsEmptyKind({ favoritesOnly: false, providerFilter: null, searchQuery: "" }),
    ).toBe("none");
    expect(
      threadSettingsEmptyKind({ favoritesOnly: false, providerFilter: null, searchQuery: "  " }),
    ).toBe("none");
  });

  it("keeps the favorites and filter empties without the provider link", () => {
    expect(
      threadSettingsEmptyKind({ favoritesOnly: true, providerFilter: null, searchQuery: "" }),
    ).toBe("favorites");
    expect(
      threadSettingsEmptyKind({ favoritesOnly: true, providerFilter: null, searchQuery: "gpt" }),
    ).toBe("filtered");
    expect(
      threadSettingsEmptyKind({ favoritesOnly: false, providerFilter: "codex", searchQuery: "" }),
    ).toBe("filtered");
    expect(
      threadSettingsEmptyKind({ favoritesOnly: false, providerFilter: null, searchQuery: "x" }),
    ).toBe("filtered");
  });
});

describe("Add a provider row", () => {
  it("navigates to the Providers settings page", () => {
    const navigate = vi.fn();
    openProviderSettings({ navigate });
    expect(navigate).toHaveBeenCalledExactlyOnceWith("SettingsProviderAccounts");
  });

  it("is a 44dp link-styled row on theme tokens (same text token as the Model row)", () => {
    expect(THREAD_SETTINGS_ADD_PROVIDER_ROW_CLASS).toContain("min-h-[46px]");
    expect(THREAD_SETTINGS_ADD_PROVIDER_ROW_CLASS).not.toContain("min-h-11");
    expect(THREAD_SETTINGS_ADD_PROVIDER_MIN_HEIGHT_DP).toBeGreaterThanOrEqual(46);
    // S22+ is 2.625x: floor(46 * 2.625) = 120px = 45.7dp, over the 44dp matrix gate.
    expect(
      Math.floor(THREAD_SETTINGS_ADD_PROVIDER_MIN_HEIGHT_DP * 2.625) / 2.625,
    ).toBeGreaterThanOrEqual(44);
    expect(THREAD_SETTINGS_ADD_PROVIDER_TEXT_CLASS).toContain("text-primary-text");
    expect(THREAD_SETTINGS_ADD_PROVIDER_TEXT_CLASS).toContain("underline");
    const hardcoded = /\b(dark:|#[0-9a-f]{3,6}|bg-white|bg-black)/i;
    expect(
      THREAD_SETTINGS_ADD_PROVIDER_ROW_CLASS + THREAD_SETTINGS_ADD_PROVIDER_TEXT_CLASS,
    ).not.toMatch(hardcoded);
  });
});
