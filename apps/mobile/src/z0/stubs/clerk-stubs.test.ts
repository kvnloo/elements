import * as NodeFS from "node:fs";
import { describe, expect, it, vi } from "vite-plus/test";

// The stub hooks call useMemo, which needs a render; run the factory directly.
vi.mock("react", () => ({ useMemo: (factory: () => unknown) => factory() }));

import * as nativeComponents from "./clerk-native-components";
import * as clerkExpo from "./clerk-expo";
import * as tokenCache from "./clerk-token-cache";

// Every symbol the app imports from the real SDK; a missing stub export would be undefined at runtime.
describe("keyless z0live Clerk stubs", () => {
  it("export every symbol the app imports", () => {
    expect(Object.keys(clerkExpo).toSorted()).toEqual([
      "ClerkProvider",
      "getClerkInstance",
      "useAuth",
      "useUser",
    ]);
    expect(Object.keys(tokenCache)).toEqual(["tokenCache"]);
    expect(Object.keys(nativeComponents).toSorted()).toEqual(["AuthView", "UserProfileView"]);
  });

  it("report a settled signed-out account", async () => {
    const auth = clerkExpo.useAuth({ treatPendingAsSignedOut: false });
    expect(auth).toMatchObject({ isLoaded: true, isSignedIn: false, userId: null });
    await expect(auth.getToken()).resolves.toBeNull();
    expect(clerkExpo.useUser()).toEqual({ isLoaded: true, isSignedIn: false, user: null });
    expect(clerkExpo.getClerkInstance({ publishableKey: "pk" }).session).toBeNull();
    await expect(tokenCache.tokenCache.getToken("k")).resolves.toBeNull();
  });

  it("render children through the provider and nothing for native views", () => {
    expect(clerkExpo.ClerkProvider({ children: "child" })).toBe("child");
    expect(nativeComponents.AuthView({})).toBeNull();
    expect(nativeComponents.UserProfileView({})).toBeNull();
  });

  it("import nothing from the real SDK, so the stubbed closure cannot reach @clerk/clerk-js", () => {
    const sources = NodeFS.readdirSync(import.meta.dirname).filter(
      (file) => file.startsWith("clerk-") && !file.endsWith(".test.ts"),
    );
    expect(sources).toHaveLength(3);
    for (const file of sources) {
      expect(NodeFS.readFileSync(`${import.meta.dirname}/${file}`, "utf8")).not.toMatch(
        /from\s+["']@clerk|require\(["']@clerk/,
      );
    }
  });
});
