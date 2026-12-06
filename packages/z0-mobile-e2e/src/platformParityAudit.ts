// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export interface PlatformParityViolation {
  readonly id: string;
  readonly severity: "critical" | "warning";
  readonly file: string;
  readonly detail: string;
}

export interface PlatformParityAuditReport {
  readonly score: number;
  readonly passed: boolean;
  readonly featureCount: number;
  readonly checks: ReadonlyArray<{
    readonly id: string;
    readonly passed: boolean;
    readonly detail: string;
  }>;
  readonly violations: ReadonlyArray<PlatformParityViolation>;
}

const ELEMENTAL_MATERIALS = ["water", "quartz", "slate", "basalt", "limestone"] as const;

interface ParityMatrixEntry {
  readonly id: string;
  readonly label: string;
  readonly status: "full" | "adapted";
  readonly androidImpl: string;
  readonly iosImpl: string;
}

function readUtf8(repoRoot: string, relPath: string): string | null {
  const full = NodePath.join(repoRoot, relPath);
  if (!NodeFS.existsSync(full)) return null;
  return NodeFS.readFileSync(full, "utf8");
}

export function runPlatformParityAudit(repoRoot: string): PlatformParityAuditReport {
  const checks: Array<{ readonly id: string; readonly passed: boolean; readonly detail: string }> =
    [];
  const violations: PlatformParityViolation[] = [];

  // 1. Declarative platform parity matrix exists and every entry resolves both platform implementations.
  const matrixRel = "packages/z0-mobile-e2e/platform-parity-matrix.json";
  const matrixRaw = readUtf8(repoRoot, matrixRel);
  let featureCount = 0;
  let matrixComplete = false;
  if (matrixRaw) {
    try {
      const parsed = JSON.parse(matrixRaw) as {
        readonly features?: ReadonlyArray<ParityMatrixEntry>;
      };
      const features = Array.isArray(parsed.features) ? parsed.features : [];
      featureCount = features.length;
      const missing: string[] = [];
      for (const entry of features) {
        if (!NodeFS.existsSync(NodePath.join(repoRoot, entry.androidImpl))) {
          missing.push(`${entry.id}:android(${entry.androidImpl})`);
        }
        if (!NodeFS.existsSync(NodePath.join(repoRoot, entry.iosImpl))) {
          missing.push(`${entry.id}:ios(${entry.iosImpl})`);
        }
      }
      matrixComplete = featureCount >= 10 && missing.length === 0;
      if (!matrixComplete) {
        violations.push({
          id: "parity-matrix-missing-impl",
          severity: "critical",
          file: matrixRel,
          detail:
            featureCount < 10
              ? `Expected at least 10 parity matrix features, found ${featureCount}`
              : `Missing platform files: ${missing.join(", ")}`,
        });
      }
    } catch {
      violations.push({
        id: "parity-matrix-invalid-json",
        severity: "critical",
        file: matrixRel,
        detail: "Failed to parse platform-parity-matrix.json",
      });
    }
  } else {
    violations.push({
      id: "parity-matrix-missing",
      severity: "critical",
      file: matrixRel,
      detail: "platform-parity-matrix.json not found",
    });
  }
  checks.push({
    id: "parity_matrix_entries_verified",
    passed: matrixComplete,
    detail: matrixComplete
      ? `All ${featureCount} iOS/Android parity matrix entries resolve cleanly`
      : "Parity matrix incomplete or missing implementation files",
  });

  // 2. z0live voice-peer.ts supports both iOS and Android without Android-only hard block.
  const voicePeerRel = "apps/mobile/src/z0/voice-peer.ts";
  const voicePeer = readUtf8(repoRoot, voicePeerRel) ?? "";
  const voicePeerSupportsBoth =
    voicePeer.includes('"ios"') &&
    voicePeer.includes("requestRecordingPermissionsAsync") &&
    !voicePeer.includes("Android-only");
  if (!voicePeerSupportsBoth) {
    violations.push({
      id: "voice-peer-ios-blocked",
      severity: "critical",
      file: voicePeerRel,
      detail: "voice-peer.ts must support iOS mic permission and WebRTC calls without blocking iOS",
    });
  }
  checks.push({
    id: "voice_peer_cross_platform",
    passed: voicePeerSupportsBoth,
    detail: voicePeerSupportsBoth
      ? "voice-peer.ts supports iOS and Android WebRTC + mic permissions"
      : "voice-peer.ts lacks iOS support or retains Android-only error",
  });

  // 3. call-service.ts configures iOS permissions & background call audio session.
  const callServiceRel = "apps/mobile/src/z0/call-service.ts";
  const callService = readUtf8(repoRoot, callServiceRel) ?? "";
  const callServiceReady =
    callService.includes("requestRecordingPermissionsAsync") &&
    callService.includes("setAudioModeAsync") &&
    callService.includes('Platform.OS === "ios"');
  if (!callServiceReady) {
    violations.push({
      id: "call-service-ios-audio",
      severity: "critical",
      file: callServiceRel,
      detail: "call-service.ts must handle iOS mic permissions and background call audio session",
    });
  }
  checks.push({
    id: "call_service_ios_audio_session",
    passed: callServiceReady,
    detail: callServiceReady
      ? "call-service.ts requests iOS mic permission and configures background call audio"
      : "call-service.ts missing iOS permission or audio session handler",
  });

  // 4. iOS Liquid Glass + ElementalUI surface & Pywal bridge present.
  const iosNativeGlassRel = "apps/mobile/src/z0/glass/native-window-glass.ios.ts";
  const iosGlassViewRel = "apps/mobile/src/z0/glass/Z0LiquidGlassView.ios.tsx";
  const iosNativeGlass = readUtf8(repoRoot, iosNativeGlassRel) ?? "";
  const iosGlassView = readUtf8(repoRoot, iosGlassViewRel) ?? "";
  const iosGlassBridgeReady =
    iosNativeGlass.includes("isWindowGlassAvailable = true") &&
    iosNativeGlass.includes("readDesktopColorsJson") &&
    iosNativeGlass.includes("saveDesktopColors") &&
    iosNativeGlass.includes("extractColorsFromImageUri") &&
    iosNativeGlass.includes("readBackdropPhotoUri");
  const missingIosMats = ELEMENTAL_MATERIALS.filter(
    (mat) => !iosGlassView.toLowerCase().includes(mat),
  );
  const iosGlassUiReady =
    iosGlassView.includes("expo-glass-effect") &&
    iosGlassView.includes("expo-blur") &&
    missingIosMats.length === 0;
  if (!iosGlassBridgeReady) {
    violations.push({
      id: "ios-window-glass-bridge",
      severity: "critical",
      file: iosNativeGlassRel,
      detail: "native-window-glass.ios.ts missing required glass/Pywal/backdrop exports",
    });
  }
  if (!iosGlassUiReady) {
    violations.push({
      id: "ios-liquid-glass-view",
      severity: "critical",
      file: iosGlassViewRel,
      detail: `Z0LiquidGlassView.ios.tsx missing GlassView/BlurView or materials=[${missingIosMats.join(",")}]`,
    });
  }
  checks.push({
    id: "ios_liquid_glass_and_pywal",
    passed: iosGlassBridgeReady && iosGlassUiReady,
    detail:
      iosGlassBridgeReady && iosGlassUiReady
        ? "iOS GlassView/BlurView + 5 ElementalUI materials + Pywal bridge complete"
        : "iOS Liquid Glass or Pywal bridge incomplete",
  });

  // 5. Native z0-window-glass Expo module exposes both apple and android platforms.
  const moduleCfgRel = "apps/mobile/modules/z0-window-glass/expo-module.config.json";
  const swiftModRel = "apps/mobile/modules/z0-window-glass/ios/T3WindowGlassModule.swift";
  const podspecRel = "apps/mobile/modules/z0-window-glass/ios/Z0WindowGlass.podspec";
  const moduleCfg = readUtf8(repoRoot, moduleCfgRel) ?? "";
  const swiftReady =
    moduleCfg.includes('"apple"') &&
    moduleCfg.includes('"android"') &&
    NodeFS.existsSync(NodePath.join(repoRoot, swiftModRel)) &&
    NodeFS.existsSync(NodePath.join(repoRoot, podspecRel));
  if (!swiftReady) {
    violations.push({
      id: "ios-native-window-glass-module",
      severity: "critical",
      file: moduleCfgRel,
      detail: "z0-window-glass must declare apple + android and ship Swift module + podspec",
    });
  }
  checks.push({
    id: "native_window_glass_multiplatform",
    passed: swiftReady,
    detail: swiftReady
      ? "z0-window-glass ships native Swift + Kotlin modules"
      : "Missing iOS native z0-window-glass module registration",
  });

  // 6. Side-by-side iOS packaging + custom TestFlight/EAS overrides.
  const appConfigRel = "apps/mobile/app.config.ts";
  const appConfig = readUtf8(repoRoot, appConfigRel) ?? "";
  const packagingReady =
    appConfig.includes("Z0CODE_IOS_BUNDLE_ID") &&
    appConfig.includes("Z0CODE_APPLE_TEAM_ID") &&
    appConfig.includes('isZ0liveSideBySideBuild\n      ? "com.t3tools.t3code.z0live"');
  if (!packagingReady) {
    violations.push({
      id: "ios-side-by-side-testflight-config",
      severity: "critical",
      file: appConfigRel,
      detail:
        "app.config.ts must support iOS side-by-side bundleId and Z0CODE_* TestFlight overrides",
    });
  }
  checks.push({
    id: "ios_side_by_side_and_testflight",
    passed: packagingReady,
    detail: packagingReady
      ? "app.config.ts supports side-by-side iOS bundle ID + Z0CODE_* TestFlight overrides"
      : "Missing iOS side-by-side or TestFlight env support",
  });

  const criticalCount = violations.filter((v) => v.severity === "critical").length;
  const warningCount = violations.filter((v) => v.severity === "warning").length;
  const score = Math.max(0, Math.round((100 - criticalCount * 20 - warningCount * 5) * 10) / 10);

  return {
    score,
    passed: criticalCount === 0 && score >= 95,
    featureCount,
    checks,
    violations,
  };
}
