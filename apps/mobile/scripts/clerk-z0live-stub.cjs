const path = require("node:path");

const STUB_DIR = path.join(__dirname, "..", "src", "z0", "stubs");

/** Module specifier -> stub file. Covers every `@clerk/expo*` specifier the app imports. */
const CLERK_STUBS = {
  "@clerk/expo": "clerk-expo.tsx",
  "@clerk/expo/token-cache": "clerk-token-cache.ts",
  "@clerk/expo/native-components": "clerk-native-components.tsx",
};

/**
 * Stub Clerk only for z0live builds with no publishable key. Pass the repo-resolved env
 * (`loadRepoEnv()`), the same source app.config.ts reads, so a key in `.env*` or a
 * `T3CODE_`/`VITE_` alias keeps the real SDK.
 */
function shouldStubClerk(env) {
  return env.EXPO_PUBLIC_Z0LIVE === "1" && !env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim();
}

/** Wraps a Metro resolver; every other module (and every non-stubbed build) falls through. */
function withClerkStub(baseResolveRequest, env) {
  if (!shouldStubClerk(env)) return baseResolveRequest;
  return (context, moduleName, platform) => {
    const stub = Object.hasOwn(CLERK_STUBS, moduleName) ? CLERK_STUBS[moduleName] : undefined;
    if (stub) return { type: "sourceFile", filePath: path.join(STUB_DIR, stub) };
    return (baseResolveRequest ?? context.resolveRequest)(context, moduleName, platform);
  };
}

module.exports = { CLERK_STUBS, shouldStubClerk, withClerkStub };
