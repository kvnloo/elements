const { withMainActivity } = require("expo/config-plugins");

const IMPORT_LINE = "import expo.modules.z0windowglass.T3WindowGlassHost";
const CONFIGURE_CALL = "T3WindowGlassHost.configureWindow(this)";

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

/**
 * Configures MainActivity's window in onCreate (before and after super.onCreate) when window glass
 * is persisted enabled, so live wallpaper shines through without Activity.setTranslucent(true)
 * exposing the launcher underneath.
 */
module.exports = function withAndroidWindowGlass(config) {
  return withMainActivity(config, (nextConfig) => {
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
};
