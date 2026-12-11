import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

/**
 * Pins the SDK facts behind the single bounded Clerk theming exception (tek ruling, t_4de0eb61):
 * the native sign-in sheet is themed at build time from clerk-theme.json, with light + dark
 * palettes, and exposes no runtime `appearance`/`theme` prop. If a Clerk upgrade adds one, the
 * "no runtime prop" test fails and the exception must be retired in favour of a runtime theme.
 */
const require = NodeModule.createRequire(import.meta.url);
const nativeRoot = NodePath.dirname(
  require.resolve("@clerk/expo-native-components/package.json", {
    paths: [NodePath.dirname(require.resolve("@clerk/expo/package.json"))],
  }),
);
const read = (rel: string) => NodeFS.readFileSync(NodePath.join(nativeRoot, rel), "utf8");
const appRoot = new URL("../../../", import.meta.url);

describe("clerk sign-in sheet theming (SDK evidence)", () => {
  it("AuthView's native props expose no runtime theme/appearance prop", () => {
    const props = read("dist/specs/NativeClerkAuthView.d.ts");
    expect(props).not.toMatch(/appearance|theme/i);
    expect(read("dist/AuthView.d.ts")).not.toMatch(/appearance|theme/i);
  });

  it("native sides read the theme once from build-time assets", () => {
    expect(read("android/src/main/java/expo/modules/clerk/ClerkExpoModule.kt")).toMatch(
      /open\("clerk_theme\.json"\)[\s\S]*Clerk\.customTheme = parseClerkTheme/,
    );
    expect(read("ios/ClerkNativeBridge.swift")).toMatch(
      /forInfoDictionaryKey: "ClerkTheme"[\s\S]*darkColors/,
    );
    expect(read("app.plugin.js")).toMatch(/Embed theme in Info\.plist[\s\S]*clerk_theme\.json/);
  });

  it("app.config wires clerk-theme.json and it carries light and dark palettes", () => {
    const config = NodeFS.readFileSync(new URL("app.config.ts", appRoot), "utf8");
    expect(config).toMatch(/\["@clerk\/expo", \{ theme: "\.\/clerk-theme\.json"/);
    const theme = JSON.parse(NodeFS.readFileSync(new URL("clerk-theme.json", appRoot), "utf8")) as {
      colors: Record<string, string>;
      darkColors: Record<string, string>;
    };
    for (const key of ["background", "foreground", "primary", "input", "border"]) {
      expect(theme.colors[key], key).toMatch(/^#[0-9a-f]{6}$/i);
      expect(theme.darkColors[key], key).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
});
