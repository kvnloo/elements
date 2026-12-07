import { DEFAULT_HOSTED_APP_URL } from "@t3tools/shared/connectAuth";
import { afterEach, expect, it, vi } from "vite-plus/test";

import appleAppSiteAssociation from "../web/public/.well-known/apple-app-site-association.json";
import assetLinks from "../web/public/.well-known/assetlinks.json";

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
  vi.stubEnv("Z0CODE_ANDROID_PACKAGE", extraEnv.Z0CODE_ANDROID_PACKAGE);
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
  [undefined, "com.t3tools.t3code"],
  ["development", "com.t3tools.t3code.dev"],
  ["preview", "com.t3tools.t3code.preview"],
  ["production", "com.t3tools.t3code"],
])("keeps the iOS and Android identifiers for APP_VARIANT=%j", async (value, identifier) => {
  const config = await loadConfig(value);
  expect(config.ios?.bundleIdentifier).toBe(identifier);
  expect(config.android?.package).toBe(identifier);
  // Copied thread links open this app only while app.t3.codes lists it.
  const host = new URL(DEFAULT_HOSTED_APP_URL).host;
  expect(config.ios?.associatedDomains).toContain(`applinks:${host}`);
  expect(appleAppSiteAssociation.applinks.details[0]?.appIDs).toContain(
    `${config.ios?.appleTeamId}.${identifier}`,
  );
  expect(config.android?.intentFilters?.[0]?.data).toEqual([
    { scheme: "https", host, pathPrefix: "/threads/" },
  ]);
  expect(assetLinks.map((link) => link.target.package_name)).toContain(identifier);
});

it("uses the z0live side-by-side iOS, Android, and keychain IDs when Z0LIVE_SIDE_BY_SIDE=1", async () => {
  const config = await loadConfig(undefined, { Z0LIVE_SIDE_BY_SIDE: "1" });
  expect(config.android?.package).toBe("com.t3tools.t3code.z0live");
  expect(config.ios?.bundleIdentifier).toBe("com.t3tools.t3code.z0live");
  expect(config.ios?.entitlements?.["keychain-access-groups"]).toEqual([
    "$(AppIdentifierPrefix)com.t3tools.t3code.z0live",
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
  expect(config.ios?.associatedDomains).toEqual([]);
  expect(config.ios?.entitlements?.["keychain-access-groups"]).toEqual([
    "$(AppIdentifierPrefix)com.kvnloo.z0code",
  ]);
  expect(config.owner).toBe("kvnloo");
  expect(config.updates?.url).toBe("https://u.expo.dev/11111111-2222-3333-4444-555555555555");
  expect((config.extra as { eas?: { projectId?: string } }).eas?.projectId).toBe(
    "11111111-2222-3333-4444-555555555555",
  );
});

it("supports a custom Android applicationId (Google Play com.z0.elements) without touching iOS", async () => {
  const config = await loadConfig("production", { Z0CODE_ANDROID_PACKAGE: "com.z0.elements" });
  expect(config.android?.package).toBe("com.z0.elements");
  expect(config.ios?.bundleIdentifier).toBe("com.t3tools.t3code");
});

it("rejects a malformed Z0CODE_ANDROID_PACKAGE", async () => {
  await expect(loadConfig("production", { Z0CODE_ANDROID_PACKAGE: "nodots" })).rejects.toThrow(
    "Z0CODE_ANDROID_PACKAGE must be a reverse-DNS identifier",
  );
});
