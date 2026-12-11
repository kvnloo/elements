const { withAndroidManifest } = require("expo/config-plugins");

// Opt-in profiling build (`Z0_PROFILEABLE=1`): lets non-root `adb shell` perfetto/heapprofd attach to a
// release APK. Adds the <profileable> child of <application>; never android:debuggable, which would
// change the runtime. Unset, the config is returned untouched so the default manifest is byte-identical.
module.exports = function withAndroidProfileable(config) {
  if (process.env.Z0_PROFILEABLE !== "1") return config;

  return withAndroidManifest(config, (nextConfig) => {
    const application = nextConfig.modResults.manifest.application?.[0];

    if (application == null) {
      throw new Error(
        "AndroidManifest.xml is missing the application element required for the profileable tag.",
      );
    }

    application.profileable = [{ $: { "android:shell": "true" } }];

    return nextConfig;
  });
};
