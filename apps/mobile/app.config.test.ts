import { afterEach, expect, it, vi } from "vite-plus/test";

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () => ({ APP_VARIANT: process.env.APP_VARIANT }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(
  variant: string | undefined,
  extraEnv: Readonly<Record<string, string | undefined>> = {},
) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  vi.stubEnv("Z0LIVE_SIDE_BY_SIDE", extraEnv.Z0LIVE_SIDE_BY_SIDE);
  vi.stubEnv("Z0CODE_IOS_BUNDLE_ID", extraEnv.Z0CODE_IOS_BUNDLE_ID);
  vi.stubEnv("Z0CODE_APPLE_TEAM_ID", extraEnv.Z0CODE_APPLE_TEAM_ID);
  vi.stubEnv("Z0CODE_EAS_PROJECT_ID", extraEnv.Z0CODE_EAS_PROJECT_ID);
  vi.stubEnv("Z0CODE_EXPO_OWNER", extraEnv.Z0CODE_EXPO_OWNER);
  vi.stubEnv("Z0CODE_ASSOCIATED_DOMAINS", extraEnv.Z0CODE_ASSOCIATED_DOMAINS);
  return (await import("./app.config.ts")).default;
}

it.each(["prod", ""])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

it.each([
  [undefined, "com.z0.elements"],
  ["development", "com.z0.elements.dev"],
  ["preview", "com.z0.elements.preview"],
  ["production", "com.z0.elements"],
])(
  "uses the elements iOS and Android identifiers for APP_VARIANT=%j",
  async (value, identifier) => {
    const config = await loadConfig(value);
    expect(config.ios?.bundleIdentifier).toBe(identifier);
    expect(config.android?.package).toBe(identifier);
  },
);

it("ships no upstream T3 release identity unless Z0CODE_* opts in", async () => {
  const config = await loadConfig("production");
  expect(config.owner).toBeUndefined();
  expect(config.ios?.appleTeamId).toBeUndefined();
  expect(config.ios?.associatedDomains).toEqual([]);
  expect(config.android?.intentFilters).toEqual([]);
  expect(config.updates).toEqual({ enabled: false });
  expect((config.extra as { eas?: { projectId?: string } }).eas?.projectId).toBeUndefined();
  expect(JSON.stringify(config)).not.toMatch(/t3\.codes|ARK85ZXQ4Z|pingdotgg|d763fcb8/);
});

it("keeps t3code deep links alongside the elements scheme", async () => {
  expect((await loadConfig("production")).scheme).toEqual(["elements", "t3code"]);
  expect((await loadConfig("development")).scheme).toEqual(["t3code-dev", "elements-dev"]);
  expect((await loadConfig("preview")).scheme).toEqual(["t3code-preview", "elements-preview"]);
});

it("verifies hosted thread links only for domains set through Z0CODE_ASSOCIATED_DOMAINS", async () => {
  const config = await loadConfig("production", {
    Z0CODE_ASSOCIATED_DOMAINS: "applinks:app.example.com, webcredentials:app.example.com",
  });
  expect(config.ios?.associatedDomains).toEqual([
    "applinks:app.example.com",
    "webcredentials:app.example.com",
  ]);
  expect(config.android?.intentFilters?.[0]?.data).toEqual([
    { scheme: "https", host: "app.example.com", pathPrefix: "/threads/" },
  ]);
});

it("uses the z0live side-by-side iOS, Android, and keychain IDs when Z0LIVE_SIDE_BY_SIDE=1", async () => {
  const config = await loadConfig(undefined, { Z0LIVE_SIDE_BY_SIDE: "1" });
  expect(config.android?.package).toBe("com.z0.elements.z0live");
  expect(config.ios?.bundleIdentifier).toBe("com.z0.elements.z0live");
  expect(config.ios?.entitlements?.["keychain-access-groups"]).toEqual([
    "$(AppIdentifierPrefix)com.z0.elements.z0live",
  ]);
  expect(config.scheme).toBe("t3code-z0live");
});

it("supports custom Apple Team, iOS bundle ID, and EAS project overrides for fork TestFlight", async () => {
  const config = await loadConfig("production", {
    Z0CODE_IOS_BUNDLE_ID: "com.kvnloo.z0code",
    Z0CODE_APPLE_TEAM_ID: "TEAM123456",
    Z0CODE_EAS_PROJECT_ID: "11111111-2222-3333-4444-555555555555",
    Z0CODE_EXPO_OWNER: "kvnloo",
  });
  expect(config.ios?.bundleIdentifier).toBe("com.kvnloo.z0code");
  expect(config.ios?.appleTeamId).toBe("TEAM123456");
  expect(config.ios?.entitlements?.["keychain-access-groups"]).toEqual([
    "$(AppIdentifierPrefix)com.kvnloo.z0code",
  ]);
  expect(config.owner).toBe("kvnloo");
  expect(config.updates?.url).toBe("https://u.expo.dev/11111111-2222-3333-4444-555555555555");
  expect((config.extra as { eas?: { projectId?: string } }).eas?.projectId).toBe(
    "11111111-2222-3333-4444-555555555555",
  );
});

it("registers only DM Sans and Meslo eagerly on Android; app-card faces load on demand", async () => {
  const config = await loadConfig("production");
  const fontPlugin = config.plugins?.find((p) => Array.isArray(p) && p[0] === "expo-font") as
    | [string, { android: { fonts: Array<{ fontFamily: string }> }; ios: { fonts: string[] } }]
    | undefined;
  expect(fontPlugin?.[1].android.fonts.map((font) => font.fontFamily)).toEqual([
    "DMSans-Regular",
    "DMSans-Medium",
    "DMSans-Bold",
    "MesloLGS-NF-Regular",
  ]);
  // iOS resolves embedded faces lazily, so the plist keeps the app-card files.
  expect(fontPlugin?.[1].ios.fonts.some((path) => path.includes("google-sans"))).toBe(true);
});
