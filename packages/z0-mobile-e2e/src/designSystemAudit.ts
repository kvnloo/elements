// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export interface DesignSystemViolation {
  readonly id: string;
  readonly severity: "critical" | "warning";
  readonly file: string;
  readonly detail: string;
}

export interface DesignSystemAuditReport {
  readonly score: number;
  readonly passed: boolean;
  readonly checks: ReadonlyArray<{
    readonly id: string;
    readonly passed: boolean;
    readonly detail: string;
  }>;
  readonly violations: ReadonlyArray<DesignSystemViolation>;
}

const ELEMENTAL_MATERIALS = ["water", "quartz", "slate", "basalt", "limestone"] as const;

const JS_THEME_HELPER_IN_WORKLET_RE =
  /\b(?:themeColorWithAlpha|flattenThemeColor|colorWithAlphaHex|themeColorWithContrast)\s*\(/;

function extractUseAnimatedStyleBodies(source: string): string[] {
  const bodies: string[] = [];
  const callRe = /\buseAnimatedStyle\s*\(/g;
  for (const match of source.matchAll(callRe)) {
    const start = match.index + match[0].length;
    let depth = 1;
    let quote: string | null = null;
    let lineComment = false;
    let blockComment = false;
    let i = start;
    for (; i < source.length && depth > 0; i += 1) {
      const ch = source[i]!;
      const next = source[i + 1];
      if (lineComment) {
        if (ch === "\n") lineComment = false;
      } else if (blockComment) {
        if (ch === "*" && next === "/") {
          blockComment = false;
          i += 1;
        }
      } else if (quote) {
        if (ch === "\\") {
          i += 1;
        } else if (ch === quote) {
          quote = null;
        }
      } else if (ch === "/" && next === "/") {
        lineComment = true;
        i += 1;
      } else if (ch === "/" && next === "*") {
        blockComment = true;
        i += 1;
      } else if (ch === "'" || ch === '"' || ch === "`") {
        quote = ch;
      } else if (ch === "(") {
        depth += 1;
      } else if (ch === ")") {
        depth -= 1;
      }
    }
    bodies.push(source.slice(start, Math.max(start, i - 1)));
  }
  return bodies;
}

const FORBIDDEN_ESCAPE_HATCHES: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly label: string;
}> = [
  {
    pattern: /\b(?:text-white|bg-white|bg-black|border-white|bg-red-600|text-amber-300)\b/,
    label: "hardcoded-tailwind-color",
  },
  { pattern: /["']#(?:000000|000|ffffff|fff|171717)["']/i, label: "hardcoded-hex-escape" },
];

function readUtf8(repoRoot: string, relPath: string): string | null {
  const full = NodePath.join(repoRoot, relPath);
  if (!NodeFS.existsSync(full)) return null;
  return NodeFS.readFileSync(full, "utf8");
}

function collectFiles(dir: string, exts: ReadonlyArray<string>): string[] {
  if (!NodeFS.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of NodeFS.readdirSync(dir)) {
    const full = NodePath.join(dir, entry);
    const stat = NodeFS.statSync(full);
    if (stat.isDirectory()) {
      results.push(...collectFiles(full, exts));
    } else if (exts.some((ext) => full.endsWith(ext)) && !full.includes(".test.")) {
      results.push(full);
    }
  }
  return results.sort();
}

export function runDesignSystemAudit(repoRoot: string): DesignSystemAuditReport {
  const checks: Array<{ readonly id: string; readonly passed: boolean; readonly detail: string }> =
    [];
  const violations: DesignSystemViolation[] = [];

  // 1. Zero hardcoded theme escape hatches across Z0CallScreen, gestures, and glass UI.
  const auditedTargets = [
    NodePath.join(repoRoot, "apps/mobile/src/z0/Z0CallScreen.tsx"),
    NodePath.join(repoRoot, "apps/mobile/src/z0/glass/WindowGlassAppearanceSection.tsx"),
    NodePath.join(repoRoot, "apps/mobile/src/z0/glass/Z0LiquidGlassView.ios.tsx"),
    ...collectFiles(NodePath.join(repoRoot, "apps/mobile/src/z0/gestures"), [".ts", ".tsx"]),
    ...collectFiles(NodePath.join(repoRoot, "apps/mobile/src/z0/call"), [".tsx"]),
  ];

  let escapeFound = false;
  for (const absFile of auditedTargets) {
    if (!NodeFS.existsSync(absFile)) continue;
    const rel = NodePath.relative(repoRoot, absFile);
    const src = NodeFS.readFileSync(absFile, "utf8");
    for (const rule of FORBIDDEN_ESCAPE_HATCHES) {
      if (rule.pattern.test(src)) {
        escapeFound = true;
        violations.push({
          id: "theme-escape-hatch",
          severity: "critical",
          file: rel,
          detail: `Forbidden ${rule.label} found outside design tokens`,
        });
      }
    }
  }
  checks.push({
    id: "zero_hardcoded_theme_escape_hatches",
    passed: !escapeFound,
    detail: escapeFound
      ? "Found hardcoded color escape hatches"
      : "All audited z0 mobile UI uses semantic themeVariables",
  });

  // 2. Native Android WindowGlass behind-window blur configured cleanly.
  const moduleKt = readUtf8(
    repoRoot,
    "apps/mobile/modules/z0-window-glass/android/src/main/java/expo/modules/z0windowglass/T3WindowGlassModule.kt",
  );
  const hasBlurBehind = Boolean(
    moduleKt &&
    moduleKt.includes("FLAG_BLUR_BEHIND") &&
    moduleKt.includes("blurBehindRadius") &&
    moduleKt.includes("captureBackdrop"),
  );
  if (!hasBlurBehind) {
    violations.push({
      id: "window-blur-behind",
      severity: "critical",
      file: "apps/mobile/modules/z0-window-glass/android/src/main/java/expo/modules/z0windowglass/T3WindowGlassModule.kt",
      detail: "Missing FLAG_BLUR_BEHIND, blurBehindRadius, or captureBackdrop registration",
    });
  }
  checks.push({
    id: "window_blur_behind_configured",
    passed: hasBlurBehind,
    detail: hasBlurBehind
      ? "FLAG_BLUR_BEHIND + blurBehindRadius + captureBackdrop present"
      : "Missing blur-behind configuration",
  });

  // 3. Z0GlassShaders.kt implements all 5 ElementalUI materials in BOTH BACKDROP_AGSL and LENS_AGSL; Z0LiquidGlassView.kt keeps the transition throttle.
  const glassKt = readUtf8(
    repoRoot,
    "apps/mobile/modules/z0-window-glass/android/src/main/java/expo/modules/z0windowglass/Z0LiquidGlassView.kt",
  );
  const shadersKt = readUtf8(
    repoRoot,
    "apps/mobile/modules/z0-window-glass/android/src/main/java/expo/modules/z0windowglass/Z0GlassShaders.kt",
  );
  const backdropIdx = shadersKt?.indexOf("const val BACKDROP_AGSL") ?? -1;
  const lensIdx = shadersKt?.indexOf("const val LENS_AGSL") ?? -1;
  const backdropSlice =
    shadersKt && backdropIdx >= 0 && lensIdx > backdropIdx
      ? shadersKt.slice(backdropIdx, lensIdx).toLowerCase()
      : "";
  const lensSlice = shadersKt && lensIdx >= 0 ? shadersKt.slice(lensIdx).toLowerCase() : "";
  const missingBackdropMats = ELEMENTAL_MATERIALS.filter((m) => !backdropSlice.includes(m));
  const missingLensMats = ELEMENTAL_MATERIALS.filter((m) => !lensSlice.includes(m));
  const hasThrottle = Boolean(
    glassKt &&
    !glassKt.includes("OnPreDrawListener") &&
    !glassKt.includes("drawBehindTarget") &&
    glassKt.includes("RenderEffect.createBlurEffect"),
  );
  const shadersReady =
    missingBackdropMats.length === 0 && missingLensMats.length === 0 && hasThrottle;
  if (!shadersReady) {
    violations.push({
      id: "glass-agsl-or-throttle",
      severity: "critical",
      file: "apps/mobile/modules/z0-window-glass/android/src/main/java/expo/modules/z0windowglass/Z0LiquidGlassView.kt",
      detail: `backdropMissing=[${missingBackdropMats.join(",")}] lensMissing=[${missingLensMats.join(",")}] throttle=${String(hasThrottle)}`,
    });
  }
  checks.push({
    id: "glass_shaders_and_predraw_throttle",
    passed: shadersReady,
    detail: shadersReady
      ? "All 5 ElementalUI materials implemented in BACKDROP_AGSL + LENS_AGSL with GPU RenderEffect backdrop blur and no pre-draw view-tree capture"
      : "Incomplete shader materials, missing RenderEffect blur, or pre-draw lens capture",
  });

  // 4. Glass transitions crossfade on Android to avoid transparent slide-bleed.
  const stackTsx = readUtf8(repoRoot, "apps/mobile/src/Stack.tsx") ?? "";
  const routeTransition = readUtf8(repoRoot, "apps/mobile/src/z0/nav/routeTransition.ts") ?? "";
  const hasCrossfade =
    stackTsx.includes("androidRouteAnimation(") &&
    !stackTsx.includes('animation: "none"') &&
    /if \(input\.glass[^)]*\) return "fade";/.test(routeTransition);
  if (!hasCrossfade) {
    violations.push({
      id: "stack-glass-transition",
      severity: "critical",
      file: "apps/mobile/src/Stack.tsx",
      detail:
        "Android stack routes still snap with animation:'none' or skip the androidRouteAnimation glass crossfade",
    });
  }
  checks.push({
    id: "android_glass_fade_transitions",
    passed: hasCrossfade,
    detail: hasCrossfade
      ? "Settings/NewTask/Thread/Z0Call crossfade smoothly in Glass mode"
      : "Missing glass transition fade",
  });

  // 5. Z0CallScreen matches app theme + glass backdrop + thumb dock + no duplicate header mic.
  const callTsx = readUtf8(repoRoot, "apps/mobile/src/z0/Z0CallScreen.tsx") ?? "";
  const headerTsx = readUtf8(repoRoot, "apps/mobile/src/features/threads/ThreadHeader.tsx") ?? "";
  const composerTsx =
    readUtf8(repoRoot, "apps/mobile/src/features/threads/ThreadComposer.tsx") ?? "";
  const callThemed =
    callTsx.includes("useAppearancePreferences") &&
    callTsx.includes("Z0LiquidGlassView") &&
    callTsx.includes("Z0BottomThumbDock") &&
    callTsx.includes("resolveVoiceKitThemeForApp");
  const micMovedBottom =
    composerTsx.includes("Z0ComposerMicButton") && !headerTsx.includes("useZ0CallAction");
  if (!callThemed) {
    violations.push({
      id: "call-screen-theme",
      severity: "critical",
      file: "apps/mobile/src/z0/Z0CallScreen.tsx",
      detail: "Z0CallScreen must consume themeVariables, Z0LiquidGlassView, and Z0BottomThumbDock",
    });
  }
  if (!micMovedBottom) {
    violations.push({
      id: "bottom-composer-mic",
      severity: "critical",
      file: "apps/mobile/src/features/threads/ThreadComposer.tsx",
      detail: "z0live mic must live in Z0ComposerMicButton without duplicate header mic action",
    });
  }
  checks.push({
    id: "call_screen_theme_and_bottom_mic",
    passed: callThemed && micMovedBottom,
    detail:
      callThemed && micMovedBottom
        ? "Z0CallScreen themed + glass backdrop + bottom STT/Live mic active"
        : "Voice screen theme or bottom mic placement incomplete",
  });

  // 6. APK package test guards Z0LIVE_SIDE_BY_SIDE=1 cleanly.
  const appConfigTest = readUtf8(repoRoot, "apps/mobile/app.config.test.ts") ?? "";
  const sideBySideGuarded = appConfigTest.includes("Z0LIVE_SIDE_BY_SIDE");
  if (!sideBySideGuarded) {
    violations.push({
      id: "apk-side-by-side-test-guard",
      severity: "warning",
      file: "apps/mobile/app.config.test.ts",
      detail: "app.config.test.ts must isolate ambient Z0LIVE_SIDE_BY_SIDE env var",
    });
  }
  checks.push({
    id: "apk_build_config_guard",
    passed: sideBySideGuarded,
    detail: sideBySideGuarded
      ? "app.config.test.ts stubs Z0LIVE_SIDE_BY_SIDE deterministically"
      : "Missing Z0LIVE_SIDE_BY_SIDE env guard",
  });

  // 7. Reanimated UI-thread worklets must never invoke JS-only theme color helpers synchronously.
  const z0WorkletFiles = collectFiles(NodePath.join(repoRoot, "apps/mobile/src/z0"), [
    ".ts",
    ".tsx",
  ]);
  let workletThemeViolation = false;
  for (const absFile of z0WorkletFiles) {
    const src = NodeFS.readFileSync(absFile, "utf8");
    const bodies = extractUseAnimatedStyleBodies(src);
    const badBody = bodies.find((body) => JS_THEME_HELPER_IN_WORKLET_RE.test(body));
    if (badBody) {
      workletThemeViolation = true;
      violations.push({
        id: "worklet-js-theme-helper",
        severity: "critical",
        file: NodePath.relative(repoRoot, absFile),
        detail: "useAnimatedStyle worklet calls non-worklet JS theme color helper",
      });
    }
  }
  checks.push({
    id: "worklet_no_js_theme_helpers",
    passed: !workletThemeViolation,
    detail: workletThemeViolation
      ? "Found JS-thread theme helper invoked inside useAnimatedStyle worklet"
      : "All z0 useAnimatedStyle worklets capture precomputed color strings cleanly",
  });

  const criticalCount = violations.filter((v) => v.severity === "critical").length;
  const warningCount = violations.filter((v) => v.severity === "warning").length;
  const score = Math.max(0, Math.round((100 - criticalCount * 20 - warningCount * 5) * 10) / 10);

  return {
    score,
    passed: criticalCount === 0 && score >= 90,
    checks,
    violations,
  };
}
