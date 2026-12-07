const { withAppBuildGradle } = require("expo/config-plugins");

// Prebuild signs release with the debug key. Play needs the upload key, so route the
// release build through Z0CODE_ANDROID_KEYSTORE* read by Gradle at build time (nothing secret
// lands in the generated project). Without the variable the output stays unchanged.
const RELEASE_SIGNING = `        release {
            storeFile file(System.getenv("Z0CODE_ANDROID_KEYSTORE"))
            storePassword System.getenv("Z0CODE_ANDROID_KEYSTORE_PASSWORD")
            keyAlias System.getenv("Z0CODE_ANDROID_KEY_ALIAS")
            keyPassword System.getenv("Z0CODE_ANDROID_KEY_PASSWORD")
        }
`;

function applyReleaseSigning(gradle) {
  if (gradle.includes('System.getenv("Z0CODE_ANDROID_KEYSTORE")')) return gradle;
  const debugBlock = /(signingConfigs \{\n        debug \{[\s\S]*?\n        \}\n)/;
  const releaseBuildType =
    /(release \{\n(?:\s*\/\/[^\n]*\n)*\s*)signingConfig signingConfigs\.debug/;
  if (!debugBlock.test(gradle) || !releaseBuildType.test(gradle)) {
    throw new Error("withAndroidReleaseSigning: app/build.gradle layout changed");
  }
  return gradle
    .replace(debugBlock, `$1${RELEASE_SIGNING}`)
    .replace(releaseBuildType, "$1signingConfig signingConfigs.release");
}

module.exports = function withAndroidReleaseSigning(config) {
  if (!process.env.Z0CODE_ANDROID_KEYSTORE) return config;
  return withAppBuildGradle(config, (nextConfig) => {
    nextConfig.modResults.contents = applyReleaseSigning(nextConfig.modResults.contents);
    return nextConfig;
  });
};
module.exports.applyReleaseSigning = applyReleaseSigning;
