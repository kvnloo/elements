import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { compileModsAsync } from "expo/config-plugins";
import { afterEach, describe, expect, it } from "vite-plus/test";

import withAndroidProfileable from "./withAndroidProfileable.cjs";

const MANIFEST = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:name=".MainApplication">
    <activity android:name=".MainActivity" android:exported="true" />
  </application>
</manifest>`;

const projectRoots: string[] = [];
const originalProfileable = process.env.Z0_PROFILEABLE;

afterEach(() => {
  for (const root of projectRoots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
  if (originalProfileable === undefined) delete process.env.Z0_PROFILEABLE;
  else process.env.Z0_PROFILEABLE = originalProfileable;
});

async function prebuildManifest() {
  const projectRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "profileable-"));
  projectRoots.push(projectRoot);
  const manifestPath = NodePath.join(projectRoot, "android/app/src/main/AndroidManifest.xml");
  NodeFS.mkdirSync(NodePath.dirname(manifestPath), { recursive: true });
  NodeFS.writeFileSync(manifestPath, MANIFEST);

  await compileModsAsync(withAndroidProfileable({ name: "T3 Code", slug: "t3code" }), {
    projectRoot,
    platforms: ["android"],
  });
  return NodeFS.readFileSync(manifestPath, "utf8");
}

describe("withAndroidProfileable", () => {
  it("returns the config untouched unless Z0_PROFILEABLE=1", async () => {
    delete process.env.Z0_PROFILEABLE;
    const config = { name: "T3 Code", slug: "t3code" };
    expect(withAndroidProfileable(config)).toBe(config);
    expect(await prebuildManifest()).toBe(MANIFEST);

    process.env.Z0_PROFILEABLE = "0";
    expect(withAndroidProfileable(config)).toBe(config);
    expect(await prebuildManifest()).toBe(MANIFEST);
  });

  it("adds <profileable android:shell> and never android:debuggable when Z0_PROFILEABLE=1", async () => {
    process.env.Z0_PROFILEABLE = "1";
    const manifest = await prebuildManifest();

    expect(manifest).toMatch(/<profileable android:shell="true"\s*\/>/);
    expect(manifest).not.toContain("debuggable");
    // The element is a child of <application>, not an attribute on it.
    expect(manifest).toMatch(/<application[^>]*>[\s\S]*<profileable[\s\S]*<\/application>/);
  });
});
