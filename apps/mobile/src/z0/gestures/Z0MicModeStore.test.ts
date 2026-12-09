import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const secureStore = vi.hoisted(() => ({
  getItem: vi.fn<(key: string) => string | null>(),
  getItemAsync: vi.fn<(key: string) => Promise<string | null>>(),
  setItemAsync: vi.fn<(key: string, value: string) => Promise<void>>(),
}));
vi.mock("expo-secure-store", () => secureStore);

async function loadStore() {
  vi.resetModules();
  return import("./Z0MicModeStore");
}

describe("Z0MicModeStore first-paint mode", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("reads the remembered mode synchronously at module init (no async flip)", async () => {
    secureStore.getItem.mockReturnValue("live");
    const store = await loadStore();
    expect(store.readInitialZ0ComposerMicMode()).toBe("live");
  });

  it("defaults to dictate when nothing is stored", async () => {
    secureStore.getItem.mockReturnValue(null);
    const store = await loadStore();
    expect(store.readInitialZ0ComposerMicMode()).toBe("dictate");
  });

  it("defaults to dictate when the synchronous read throws", async () => {
    secureStore.getItem.mockImplementation(() => {
      throw new Error("keystore unavailable");
    });
    const store = await loadStore();
    expect(store.readInitialZ0ComposerMicMode()).toBe("dictate");
  });
});
