// @effect-diagnostics nodeBuiltinImport:off -- compiles temporary MainActivity fixtures on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { compileModsAsync } from "expo/config-plugins";
import { afterEach, describe, expect, it } from "vite-plus/test";

import withAndroidTabletOrientation from "../../../plugins/withAndroidTabletOrientation.cjs";
import withAndroidWindowDisplayMetrics from "../../../plugins/withAndroidWindowDisplayMetrics.cjs";
import withAndroidWindowGlass from "../../../modules/z0-window-glass/plugin/withAndroidWindowGlass.cjs";

const MAIN_ACTIVITY = `package com.t3tools.t3code

import android.os.Build
import android.os.Bundle

import com.facebook.react.ReactActivity

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // setTheme(R.style.AppTheme);
    super.onCreate(null)
  }

  override fun getMainComponentName(): String = "main"
}
`;

const projectRoots: string[] = [];

afterEach(() => {
  for (const root of projectRoots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

async function runPlugins(contents: string) {
  const projectRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "window-glass-plugin-"));
  projectRoots.push(projectRoot);
  const activityPath = NodePath.join(
    projectRoot,
    "android/app/src/main/java/com/t3tools/t3code/MainActivity.kt",
  );
  NodeFS.mkdirSync(NodePath.dirname(activityPath), { recursive: true });
  NodeFS.writeFileSync(activityPath, contents);
  const manifestPath = NodePath.join(projectRoot, "android/app/src/main/AndroidManifest.xml");
  NodeFS.writeFileSync(
    manifestPath,
    `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application>
    <activity android:name=".MainActivity" android:screenOrientation="portrait" />
  </application>
</manifest>
`,
  );

  // Match app.config.ts plugin registration order (reverse execution order in Expo).
  let config = withAndroidTabletOrientation({ name: "T3 Code", slug: "t3code" });
  config = withAndroidWindowDisplayMetrics(config);
  config = withAndroidWindowGlass(config);
  await compileModsAsync(config, {
    projectRoot,
    platforms: ["android"],
  });
  return {
    activity: NodeFS.readFileSync(activityPath, "utf8"),
    manifest: NodeFS.readFileSync(manifestPath, "utf8"),
  };
}

describe("withAndroidWindowGlass", () => {
  it("configures T3WindowGlassHost before and after super.onCreate and stays idempotent", async () => {
    const once = await runPlugins(MAIN_ACTIVITY);
    const twice = await runPlugins(once.activity);

    expect(once.activity).toContain("import expo.modules.z0windowglass.T3WindowGlassHost");
    expect(once.activity).toMatch(
      /applyTabletOrientation\(\)\s+[\s\S]*T3WindowGlassHost\.configureWindow\(this\)\s+super\.onCreate\(null\)\s+T3WindowGlassHost\.configureWindow\(this\)/,
    );
    expect(twice.activity).toBe(once.activity);

    expect(once.manifest).toContain('android:allowBackup="false"');
    expect(once.manifest).toContain('xmlns:tools="http://schemas.android.com/tools"');
    expect(once.manifest).toContain(
      '<uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" tools:node="remove"/>',
    );
    expect(once.manifest).toContain(
      '<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" tools:node="remove"/>',
    );
    expect(once.manifest).toContain(
      '<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" tools:node="remove"/>',
    );
  });
});
