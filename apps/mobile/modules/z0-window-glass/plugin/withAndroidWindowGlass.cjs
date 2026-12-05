const { withAndroidManifest, withMainActivity } = require("expo/config-plugins");

const IMPORT_LINE = "import expo.modules.z0windowglass.T3WindowGlassHost";
const CONFIGURE_CALL = "T3WindowGlassHost.configureWindow(this)";
const TOOLS_NAMESPACE = "http://schemas.android.com/tools";
const REMOVED_PERMISSIONS = [
  "android.permission.SYSTEM_ALERT_WINDOW",
  "android.permission.READ_EXTERNAL_STORAGE",
  "android.permission.WRITE_EXTERNAL_STORAGE",
];

function insertAfter(contents, anchor, insertion, description) {
  const index = contents.indexOf(anchor);
  if (index === -1) {
    throw new Error(
      `withAndroidWindowGlass: could not find ${description} in MainActivity — the Expo template changed; update the plugin anchors.`,
    );
  }
  const end = index + anchor.length;
  return contents.slice(0, end) + insertion + contents.slice(end);
}

function applyManifestSecurityHardening(manifest) {
  manifest.$ ??= {};
  manifest.$["xmlns:tools"] ??= TOOLS_NAMESPACE;

  const application = manifest.application?.[0];
  if (application) {
    application.$ ??= {};
    application.$["android:allowBackup"] = "false";
  }

  manifest["uses-permission"] ??= [];
  for (const name of REMOVED_PERMISSIONS) {
    const existing = manifest["uses-permission"].find(
      (entry) => entry?.$?.["android:name"] === name,
    );
    if (existing) {
      existing.$["tools:node"] = "remove";
    } else {
      manifest["uses-permission"].push({
        $: {
          "android:name": name,
          "tools:node": "remove",
        },
      });
    }
  }
}

/**
 * Configures MainActivity's window in onCreate (before and after super.onCreate) when window glass
 * is persisted enabled, and hardens AndroidManifest backup/permission defaults (A8 security).
 */
module.exports = function withAndroidWindowGlass(config) {
  config = withMainActivity(config, (nextConfig) => {
    let contents = nextConfig.modResults.contents;
    if (nextConfig.modResults.language !== "kt") {
      throw new Error("withAndroidWindowGlass: MainActivity must be Kotlin.");
    }
    if (!contents.includes(IMPORT_LINE)) {
      contents = insertAfter(
        contents,
        "import android.os.Bundle",
        `\n${IMPORT_LINE}`,
        "the android.os.Bundle import",
      );
    }
    if (!contents.includes(CONFIGURE_CALL)) {
      const superMatch = /^([ \t]*)super\.onCreate\([^\n]*\)/m.exec(contents);
      if (!superMatch) {
        throw new Error(
          "withAndroidWindowGlass: could not find super.onCreate(...) in MainActivity — the Expo template changed; update the plugin anchors.",
        );
      }
      const indent = superMatch[1] ?? "    ";
      const superCall = superMatch[0];
      const replacement = `${indent}${CONFIGURE_CALL}\n${superCall}\n${indent}${CONFIGURE_CALL}`;
      contents =
        contents.slice(0, superMatch.index) +
        replacement +
        contents.slice(superMatch.index + superCall.length);
    }
    nextConfig.modResults.contents = contents;
    return nextConfig;
  });

  return withAndroidManifest(config, (nextConfig) => {
    applyManifestSecurityHardening(nextConfig.modResults.manifest);
    return nextConfig;
  });
};
