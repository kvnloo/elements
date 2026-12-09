import * as SecureStore from "expo-secure-store";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { shouldLoadClerkAtLaunch, writeCloudSessionHint } from "./cloudSessionHint";

const store = new Map<string, string>();
vi.mock("expo-secure-store", () => ({
  getItem: vi.fn((key: string) => store.get(key) ?? null),
  setItem: vi.fn((key: string, value: string) => void store.set(key, value)),
}));

beforeEach(() => store.clear());

describe("shouldLoadClerkAtLaunch", () => {
  it("is false for a fresh install", () => {
    expect(shouldLoadClerkAtLaunch()).toBe(false);
  });

  it("is true when an earlier build left a Clerk client token and no hint", () => {
    store.set("__clerk_client_jwt", "jwt");
    expect(shouldLoadClerkAtLaunch()).toBe(true);
  });

  it("follows the hint once written", () => {
    writeCloudSessionHint("signed-in");
    expect(shouldLoadClerkAtLaunch()).toBe(true);
    store.set("__clerk_client_jwt", "jwt");
    writeCloudSessionHint("signed-out");
    expect(shouldLoadClerkAtLaunch()).toBe(false);
  });

  it("loads Clerk when the store cannot be read", () => {
    vi.mocked(SecureStore.getItem).mockImplementationOnce(() => {
      throw new Error("keystore locked");
    });
    expect(shouldLoadClerkAtLaunch()).toBe(true);
  });
});
