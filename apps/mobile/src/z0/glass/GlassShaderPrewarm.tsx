import { useEffect, useState } from "react";
import { Platform, StyleSheet } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { GLASS_PREWARM_FRAMES, GLASS_PREWARM_IDLE_MS, glassPrewarmGuard } from "./glassPrewarm";
import { Z0LiquidGlassView } from "./Z0LiquidGlassView";

/**
 * Draws the owner's lens glass once, in a 1 dp view at near-zero opacity with motion off, after the
 * launch has settled and a short idle window has passed. It compiles the AGSL program and blur effect that
 * ReachabilityHeader's first swipe would otherwise compile. Unmounts after a few frames, so idle
 * redraws stay at zero. It reserves no layout space.
 */
export function GlassShaderPrewarm() {
  const { windowGlass, windowGlassMaterial, windowGlassIntensity, windowGlassAvailable } =
    useAppearancePreferences();
  const eligible = Platform.OS === "android" && windowGlassAvailable && windowGlass !== "off";
  const [mounted, setMounted] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits out the first-paint settle, then claims the one-shot warm-up
  useEffect(() => {
    if (!eligible) return;
    const timer = setTimeout(() => {
      if (glassPrewarmGuard.claim()) setMounted(true);
    }, GLASS_PREWARM_IDLE_MS);
    return () => clearTimeout(timer);
  }, [eligible]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- unmounts the warm-up view after it has drawn
  useEffect(() => {
    if (!mounted) return;
    let frames = 0;
    let handle = requestAnimationFrame(function tick() {
      frames += 1;
      if (frames >= GLASS_PREWARM_FRAMES) setMounted(false);
      else handle = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(handle);
  }, [mounted]);

  if (!mounted) return null;
  return (
    <Z0LiquidGlassView
      kind="lens"
      preset={windowGlass}
      material={windowGlassMaterial}
      intensity={windowGlassIntensity}
      blurRadius={18}
      cornerRadius={0}
      reduceMotion
      pointerEvents="none"
      style={styles.probe}
    />
  );
}

const styles = StyleSheet.create({
  probe: { position: "absolute", top: 0, left: 0, width: 1, height: 1, opacity: 0.01 },
});
