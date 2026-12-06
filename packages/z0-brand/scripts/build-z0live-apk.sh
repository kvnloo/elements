#!/usr/bin/env bash
# Runs inside fleet-runner from the root of a kvnloo/z0code checkout.
# Builds the side-by-side elements Android APK (`com.t3tools.t3code.z0live`) with z0live + glass + A8 hardening.
set -euo pipefail

T3_CHANNEL="${T3_CHANNEL:-preview}"
export CI=1 EXPO_NO_TELEMETRY=1 EXPO_NO_DOTENV=1 EXPO_NO_GIT_STATUS=1
export APP_VARIANT="$T3_CHANNEL" T3CODE_MOBILE_UPDATES_ENABLED=0 MOBILE_VERSION_POLICY=appVersion
export EXPO_PUBLIC_Z0LIVE=1
export T3CODE_RELAY_URL="${T3CODE_RELAY_URL:-https://relay.t3.codes}"
export EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY="${EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY:-pk_live_Y2xlcmsudDMuY29kZXMk}"
export EXPO_PUBLIC_CLERK_JWT_TEMPLATE="${EXPO_PUBLIC_CLERK_JWT_TEMPLATE:-t3-relay}"
export EXPO_PUBLIC_CLERK_GOOGLE_WEB_CLIENT_ID="${EXPO_PUBLIC_CLERK_GOOGLE_WEB_CLIENT_ID:-833042137903-fa4j7fh4b4fh7ak7keq79k2sdenfp0k7.apps.googleusercontent.com}"
export EXPO_PUBLIC_CLERK_GOOGLE_IOS_CLIENT_ID="${EXPO_PUBLIC_CLERK_GOOGLE_IOS_CLIENT_ID:-833042137903-rgmk8a3ovglllsfs7gvf1urng49jveup.apps.googleusercontent.com}"
export EXPO_PUBLIC_CLERK_GOOGLE_ANDROID_CLIENT_ID="${EXPO_PUBLIC_CLERK_GOOGLE_ANDROID_CLIENT_ID:-833042137903-5guqq7e2mq52jurn0io46ihlidja7bnr.apps.googleusercontent.com}"
export EXPO_PUBLIC_CLERK_GOOGLE_IOS_URL_SCHEME="${EXPO_PUBLIC_CLERK_GOOGLE_IOS_URL_SCHEME:-com.googleusercontent.apps.833042137903-rgmk8a3ovglllsfs7gvf1urng49jveup}"

mkdir -p .fleet-tools
if [ ! -x .fleet-tools/node-v26.13.1-linux-x64/bin/node ]; then
  curl --fail --retry 3 -L https://nodejs.org/dist/v26.13.1/node-v26.13.1-linux-x64.tar.xz -o .fleet-tools/node.tar.xz
  tar -xJf .fleet-tools/node.tar.xz -C .fleet-tools
fi
export PATH="$PWD/.fleet-tools/node-v26.13.1-linux-x64/bin:$PATH"
if ! command -v pnpm >/dev/null 2>&1; then
  npm install --global pnpm@12.14.0
fi

pnpm install --no-frozen-lockfile --filter . --filter @t3tools/z0-brand --filter @t3tools/mobile...
mkdir -p android-result

node packages/z0-brand/scripts/apply-brand.mjs --check > android-result/brand-check.log 2>&1 || { cat android-result/brand-check.log; exit 1; }

tests="app.config.test.ts"
for t in \
  src/z0/call-context.test.ts \
  src/z0/glass/desktopColors.test.ts \
  src/z0/glass/windowGlass.test.ts \
  src/z0/glass/withAndroidWindowGlass.test.ts \
  src/lib/mobileTheme.test.ts \
  src/lib/nativeTheme.test.ts
do
  test -f "apps/mobile/$t" && tests="$tests $t"
done
(cd apps/mobile && ../../node_modules/.bin/vp test run $tests -t '^(?!.*APP_VARIANT="nightly").*$') > android-result/mobile-unit.log 2>&1 || { cat android-result/mobile-unit.log; exit 1; }
for t in apps/mobile/src/z0/openui/openUiMarkdown.node-test.ts packages/z0-openui/src/openUiCharts.node-test.ts; do
  test -f "$t" && { node --test "$t" >> android-result/mobile-unit.log 2>&1 || { cat android-result/mobile-unit.log; exit 1; }; }
done

pnpm --filter @t3tools/mobile generate
if [ ! -x .fleet-tools/wabt/bin/wasm2c ]; then
  curl --fail --retry 3 -L https://github.com/WebAssembly/wabt/releases/download/1.0.42/wabt-1.0.42-linux-x64.tar.gz -o .fleet-tools/wabt.tar.gz
  mkdir -p .fleet-tools/wabt
  tar -xzf .fleet-tools/wabt.tar.gz -C .fleet-tools/wabt --strip-components=1
fi
export WASM2C="$PWD/.fleet-tools/wabt/bin/wasm2c"
pnpm --filter @t3tools/mobile generate:highlights
pnpm --filter @t3tools/mobile typecheck > android-result/mobile-typecheck.log 2>&1 || { cat android-result/mobile-typecheck.log; exit 1; }

export JAVA_HOME="${JAVA_HOME_17_X64:-${JAVA_HOME:-/usr/lib/jvm/temurin-17-jdk-amd64}}"
export ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/android-sdk}}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
if ! test -d "$ANDROID_HOME/cmdline-tools"; then
  mkdir -p "$ANDROID_HOME/cmdline-tools"
  curl --fail --retry 3 -L https://dl.google.com/android/repository/commandlinetools-linux-13114758_latest.zip -o .fleet-tools/android-cli.zip
  unzip -q .fleet-tools/android-cli.zip -d "$ANDROID_HOME/cmdline-tools"
  mv "$ANDROID_HOME/cmdline-tools/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"
fi
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"
set +o pipefail
yes | sdkmanager --licenses >/dev/null
set -o pipefail

export Z0LIVE_SIDE_BY_SIDE="${Z0LIVE_SIDE_BY_SIDE:-1}"
export Z0CODE_ANDROID_VERSION_CODE="${Z0CODE_ANDROID_VERSION_CODE:-2026120503}"
export T3CODE_MOBILE_VERSION="${T3CODE_MOBILE_VERSION:-2.4.0-elements.staging}"

cd apps/mobile
pnpm exec expo prebuild --platform android --no-install
cd android
./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a --no-daemon --max-workers=4 -Dorg.gradle.jvmargs='-Xmx6g -XX:MaxMetaspaceSize=2g' > ../../../android-result/android-build.log 2>&1 || { tail -n 160 ../../../android-result/android-build.log; exit 1; }
cd ../../..
cp apps/mobile/android/app/build/outputs/apk/release/*.apk android-result/z0code-z0live.apk
sha256sum android-result/z0code-z0live.apk > android-result/SHA256SUMS
