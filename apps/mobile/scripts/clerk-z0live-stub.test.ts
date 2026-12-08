import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";

const require = NodeModule.createRequire(import.meta.url);
const { CLERK_STUBS, shouldStubClerk, withClerkStub } = require("./clerk-z0live-stub.cjs") as {
  CLERK_STUBS: Record<string, string>;
  shouldStubClerk: (env: Record<string, string | undefined>) => boolean;
  withClerkStub: (
    base: ((...args: any[]) => unknown) | undefined,
    env: Record<string, string | undefined>,
  ) => (context: any, name: string, platform: string | null) => any;
};

const mobileRoot = NodePath.resolve(import.meta.dirname, "..");

describe("shouldStubClerk", () => {
  it("stubs only keyless z0live builds", () => {
    expect(shouldStubClerk({ EXPO_PUBLIC_Z0LIVE: "1" })).toBe(true);
    expect(
      shouldStubClerk({ EXPO_PUBLIC_Z0LIVE: "1", EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: " " }),
    ).toBe(true);
    expect(
      shouldStubClerk({ EXPO_PUBLIC_Z0LIVE: "1", EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_x" }),
    ).toBe(false);
    expect(shouldStubClerk({ EXPO_PUBLIC_Z0LIVE: "0" })).toBe(false);
    expect(shouldStubClerk({})).toBe(false);
  });
});

describe("withClerkStub", () => {
  const base = vi.fn(() => ({ type: "sourceFile", filePath: "/real" }));

  it("leaves the resolver untouched when the build is not stubbed", () => {
    expect(withClerkStub(base, { EXPO_PUBLIC_Z0LIVE: "0" })).toBe(base);
  });

  it("resolves every Clerk specifier to an existing stub file when stubbed", () => {
    const resolve = withClerkStub(base, { EXPO_PUBLIC_Z0LIVE: "1" });
    for (const [specifier, file] of Object.entries(CLERK_STUBS)) {
      expect(resolve({}, specifier, "android")).toEqual({
        type: "sourceFile",
        filePath: NodePath.join(mobileRoot, "src", "z0", "stubs", file),
      });
    }
    expect(base).not.toHaveBeenCalled();
  });

  it("falls through for unrelated and prototype-named modules", () => {
    const resolve = withClerkStub(undefined, { EXPO_PUBLIC_Z0LIVE: "1" });
    const next = vi.fn(() => "next");
    expect(resolve({ resolveRequest: next }, "react-native", "android")).toBe("next");
    expect(resolve({ resolveRequest: next }, "toString", "android")).toBe("next");
    expect(next).toHaveBeenCalledTimes(2);
  });
});
