# iOS TestFlight & Friend-Testing Playbook (elements)

This guide covers how to test `elements` on iOS right now with zero Apple Developer fee, and how to turn on 1-tap public TestFlight links for friends as soon as your Apple Developer Program membership is active.

## 1. Right Now ($0, Before Joining Apple Developer Program)

Apple requires an active Apple Developer Program membership ($99/yr) to upload builds to App Store Connect or generate TestFlight links. Until you enroll, you still have three zero-cost ways to test:

- **Your own iPhone via Xcode Personal Team (free Apple ID, 7-day signing):**

  ```bash
  cd apps/mobile
  EXPO_PUBLIC_Z0LIVE=1 \
  T3CODE_IOS_PERSONAL_TEAM=1 \
  T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=com.kvnloo.z0code.dev \
  vp run ios:release
  ```

- **Local iOS Simulator (free, unlimited testing on your Mac):**

  ```bash
  cd apps/mobile
  EXPO_PUBLIC_Z0LIVE=1 Z0LIVE_SIDE_BY_SIDE=1 vp run ios:dev
  ```

- **Friends on Android (available immediately, no store account required):**
  Send the release APK directly (`com.t3tools.t3code.z0live`) for 1-tap install and testing on Android phones.

- **Optional technical stopgap for friends on iOS without TestFlight:**
  An unsigned or ad-hoc simulator/IPA artifact can be sideloaded on up to 3 devices via **AltStore** or **SideStore** with the friend's own free Apple ID, though every tester must refresh the 7-day certificate.

---

## 2. 15-Minute TestFlight Public Link Setup (After Enrolling at developer.apple.com)

Once your Apple Developer account ($99/yr) is approved:

1. **Register a unique iOS Bundle ID & App in App Store Connect:**
   - In Apple Developer Portal -> Certificates, Identifiers & Profiles, register your App ID (for example `com.kvnloo.z0code`).
   - In App Store Connect -> Apps -> New App, create the iOS app record using that exact Bundle ID.
2. **Bind your fork to your own Expo / EAS project:**
   - Run `npx eas login` and `npx eas init` inside `apps/mobile/` (with `Z0CODE_EXPO_OWNER` matching your Expo account or org).
3. **Set your fork TestFlight environment variables (do not commit secrets):**

   ```bash
   export Z0CODE_IOS_BUNDLE_ID="com.kvnloo.z0code"
   export Z0CODE_APPLE_TEAM_ID="<YOUR_10_CHAR_TEAM_ID>"
   export Z0CODE_EAS_PROJECT_ID="<YOUR_EAS_PROJECT_UUID>"
   export Z0CODE_EXPO_OWNER="<YOUR_EXPO_USERNAME>"
   ```

   Update `submit.production.ios.ascAppId` (or pass `--asc-app-id` / update in your fork env) to your new App Store Connect numeric Apple ID before submitting.

4. **Build and upload the TestFlight binary in one command:**

   ```bash
   cd apps/mobile
   eas build --profile z0code-testflight --platform ios --auto-submit
   ```

5. **Create the zero-friction Public Link for friends:**
   - Open App Store Connect -> your app -> **TestFlight** -> **External Testing** -> create a group (e.g., `Friends Beta`).
   - Add the uploaded build (first external build gets a quick Beta App Review, typically approved within a few hours).
   - Toggle **Enable Public Link** and copy the `https://testflight.apple.com/join/...` URL. Up to 10,000 friends can install without collecting Apple ID emails or device UDIDs beforehand.

---

## 3. Zero-Friction Friend Onboarding Checklist

Once a friend taps your TestFlight public link (or installs the Android APK):

1. Open Apple's **TestFlight** app -> tap **Accept / Install**.
2. Open **elements** -> connect by scanning the QR code printed by `t3` on their computer (or pasting their tailnet/server pairing link).
3. _(Optional)_ To use realtime `z0live` voice calls, pair via `z0live pair t3code` or tap the **Live** toggle on the bottom composer microphone button.
4. Open **Settings -> Appearance -> Liquid Glass & Pywal** to pick a Liquid Glass preset, ElementalUI material, curated Pywal palette, or **Match Photo / Wallpaper** theme.
