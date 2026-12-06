/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import { useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useReduceMotionEnabled } from "../../lib/appState";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
import { SliderRow } from "../../components/ui/SliderRow";
import { Z0LiquidGlassView } from "./Z0LiquidGlassView";
import { PYWAL_PRESETS, desktopColorsToJson } from "./desktopColors";
import {
  clearBackdropPhotoUri,
  isSystemWallpaperSupported,
  readBackdropPhotoUri,
  subscribeBackdropPhotoUri,
} from "./native-window-glass";
import { colorWithAlphaHex, type ElementalMaterial, type WindowGlassMode } from "./windowGlass";

const GLASS_PRESETS: ReadonlyArray<{
  readonly mode: WindowGlassMode;
  readonly label: string;
  readonly blur: string;
}> = [
  { mode: "off", label: "Solid", blur: "Theme surface" },
  { mode: "clear", label: "Tinted", blur: "Live wallpaper window" },
  { mode: "frosted", label: "Frost", blur: "GPU frosted blur" },
  { mode: "milk", label: "Blurry", blur: "Deep wallpaper blur" },
  { mode: "smoke", label: "Smoke", blur: "Cinema dark veil" },
  { mode: "prism", label: "Liquid Glass", blur: "Animated refraction + blur" },
];

const MATERIAL_OPTIONS: ReadonlyArray<{
  readonly id: ElementalMaterial;
  readonly label: string;
}> = [
  { id: "none", label: "None" },
  { id: "water", label: "Water" },
  { id: "quartz", label: "Quartz" },
  { id: "slate", label: "Slate" },
  { id: "basalt", label: "Basalt" },
  { id: "limestone", label: "Limestone" },
];

const STRENGTH_OPTIONS: ReadonlyArray<{
  readonly label: string;
  readonly value: number;
}> = [
  { label: "Light", value: 0.35 },
  { label: "Balanced", value: 0.65 },
  { label: "Deep", value: 0.9 },
];

async function pickWallpaperImageAndExtract(
  extractImageWallpaperColors: (uri: string) => Promise<boolean>,
): Promise<"extracted" | "cancelled" | "failed"> {
  try {
    const picker = await import("expo-image-picker");
    const result = await picker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      selectionLimit: 1,
      quality: 0.7,
    });
    if (result.canceled || !result.assets[0]?.uri) return "cancelled";
    const ok = await extractImageWallpaperColors(result.assets[0].uri);
    return ok ? "extracted" : "failed";
  } catch {
    return "failed";
  }
}

async function readSystemWallpaperSafe(
  extractSystemWallpaperColors: () => Promise<boolean>,
): Promise<boolean> {
  try {
    return await extractSystemWallpaperColors();
  } catch {
    return false;
  }
}

function PillOption({
  label,
  selected,
  disabled,
  accent,
  borderColor,
  textColor,
  onPress,
}: {
  readonly label: string;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly accent: string;
  readonly borderColor: string;
  readonly textColor: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: 44,
        minWidth: 44,
        justifyContent: "center",
        borderRadius: 999,
        borderWidth: 1,
        borderColor: selected ? accent : borderColor,
        backgroundColor: selected ? colorWithAlphaHex(accent, 0.2) : "transparent",
        paddingHorizontal: 14,
        paddingVertical: 10,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text
        style={{
          color: selected ? accent : textColor,
          fontSize: 13,
          fontWeight: selected ? "700" : "500",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** Cross-platform Liquid Glass, ElementalUI textures, and Pywal wallpaper color matching. */
export function WindowGlassAppearanceSection() {
  const {
    isReady,
    themeId,
    themeAppearance,
    themeVariables,
    desktopColorPalettes,
    windowGlass,
    windowGlassMaterial,
    windowGlassIntensity,
    windowGlassBlurStrength,
    windowGlassAvailable,
    windowGlassBlurSupported,
    setWindowGlass,
    setWindowGlassMaterial,
    setWindowGlassIntensity,
    setWindowGlassBlurStrength,
    applyDesktopColorsJson,
    extractSystemWallpaperColors,
    extractImageWallpaperColors,
    matchMyScreenOptIn,
    setMatchMyScreenOptIn,
  } = useAppearancePreferences();
  const reducedMotion = useReduceMotionEnabled();
  const [pywalNote, setPywalNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const backdropPhotoUri = useSyncExternalStore(
    subscribeBackdropPhotoUri,
    readBackdropPhotoUri,
    readBackdropPhotoUri,
  );

  if (!windowGlassAvailable) return null;

  const primary = themeVariables["--color-primary"];
  const foreground = themeVariables["--color-foreground"];
  const muted = themeVariables["--color-foreground-muted"];
  const border = themeVariables["--color-border"];
  const cardBg = themeVariables["--color-grouped-card"];
  const activePalette = desktopColorPalettes?.[themeAppearance] ?? null;

  const activePresetInfo = GLASS_PRESETS.find((p) => p.mode === windowGlass) ?? GLASS_PRESETS[0]!;

  const showPickFrame =
    isSystemWallpaperSupported && !windowGlassBlurSupported && !backdropPhotoUri;
  const blurStatus = !isSystemWallpaperSupported
    ? "Blur strength tunes the native glass."
    : windowGlassBlurSupported
      ? "Window blur active."
      : backdropPhotoUri
        ? "GPU blur active on your wallpaper frame."
        : "OneUI blocks live-wallpaper blur — pick a wallpaper frame for true GPU blur, or adjust Frosted Diffusion.";

  const handleMatchPhoto = () => {
    if (busy) return;
    setBusy(true);
    setPywalNote(null);
    void pickWallpaperImageAndExtract(extractImageWallpaperColors).then((outcome) => {
      setBusy(false);
      if (outcome === "extracted") setPywalNote("Matched colors from selected image.");
      else if (outcome === "failed") setPywalNote("Could not extract colors from that image.");
    });
  };

  const handleReadSystemWallpaper = () => {
    if (busy) return;
    setBusy(true);
    setPywalNote(null);
    void readSystemWallpaperSafe(extractSystemWallpaperColors).then((ok) => {
      setBusy(false);
      setPywalNote(
        ok
          ? "Matched system wallpaper colors."
          : "Live wallpaper reports black seed colors. Pick a frame image or preset below.",
      );
    });
  };

  return (
    <SettingsSection title="Liquid Glass & Pywal">
      <View className="gap-4 px-4 py-3">
        {/* Live Plane-B RenderEffect + AGSL optical preview over synthetic wallpaper bands */}
        <View
          style={{
            height: 86,
            borderRadius: 20,
            overflow: "hidden",
            borderWidth: 1,
            borderColor: border,
            justifyContent: "center",
            alignItems: "center",
            backgroundColor: cardBg,
          }}
        >
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                flexDirection: "row",
                opacity: 0.72,
              },
            ]}
          >
            <View style={{ flex: 1, backgroundColor: primary }} />
            <View
              style={{ flex: 1, backgroundColor: activePalette?.secondaryContainer ?? "#5990d9" }}
            />
            <View style={{ flex: 1, backgroundColor: activePalette?.surface ?? "#181f23" }} />
            <View style={{ flex: 1, backgroundColor: activePalette?.tertiary ?? "#e75e78" }} />
          </View>
          {windowGlass !== "off" ? (
            <Z0LiquidGlassView
              kind="lens"
              preset={windowGlass}
              material={windowGlassMaterial}
              appearance={themeAppearance}
              intensity={windowGlassIntensity}
              blurRadius={24}
              cornerRadius={22}
              tintColor={colorWithAlphaHex(cardBg, 0.45)}
              accentColor={primary}
              reduceMotion={reducedMotion}
              captureBackdrop={false}
              pointerEvents="none"
              style={{ width: "86%", height: 54 }}
            />
          ) : null}
          <View
            pointerEvents="none"
            style={{
              paddingHorizontal: 14,
              paddingVertical: 6,
              borderRadius: 999,
              backgroundColor:
                windowGlass === "off"
                  ? colorWithAlphaHex(cardBg, 0.92)
                  : colorWithAlphaHex(cardBg, 0.25),
            }}
          >
            <Text style={{ color: foreground, fontSize: 12, fontWeight: "600" }}>
              {activePresetInfo.label} · {activePresetInfo.blur}
              {windowGlass !== "off" && windowGlassMaterial !== "none"
                ? ` · ${windowGlassMaterial}`
                : ""}
            </Text>
          </View>
        </View>

        {/* Glass presets */}
        <View className="gap-2">
          <Text style={{ color: muted, fontSize: 12, fontWeight: "600" }}>GLASS MODE</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {GLASS_PRESETS.map((item) => (
              <PillOption
                key={item.mode}
                label={item.label}
                selected={windowGlass === item.mode}
                disabled={!isReady}
                accent={primary}
                borderColor={border}
                textColor={foreground}
                onPress={() => setWindowGlass(item.mode)}
              />
            ))}
          </View>
          <Text style={{ color: muted, fontSize: 12 }}>
            {windowGlass === "off"
              ? isSystemWallpaperSupported
                ? "Opaque theme surface (launcher hidden)."
                : "Opaque theme surface."
              : isSystemWallpaperSupported
                ? windowGlassBlurSupported
                  ? "Window blur active."
                  : backdropPhotoUri
                    ? "GPU blur active on your wallpaper frame."
                    : "Translucent window over the live wallpaper."
                : "Native iOS Liquid Glass, UIKit blur, and ElementalUI surfaces active."}
          </Text>
        </View>

        {windowGlass !== "off" ? (
          <>
            {/* ElementalUI material layer */}
            <View className="gap-2">
              <Text style={{ color: muted, fontSize: 12, fontWeight: "600" }}>
                ELEMENTALUI TEXTURE
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {MATERIAL_OPTIONS.map((item) => (
                  <PillOption
                    key={item.id}
                    label={item.label}
                    selected={windowGlassMaterial === item.id}
                    disabled={!isReady}
                    accent={primary}
                    borderColor={border}
                    textColor={foreground}
                    onPress={() => setWindowGlassMaterial(item.id)}
                  />
                ))}
              </View>
            </View>

            {/* Glass optical strength */}
            <View className="gap-2">
              <Text style={{ color: muted, fontSize: 12, fontWeight: "600" }}>GLASS DEPTH</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {STRENGTH_OPTIONS.map((item) => (
                  <PillOption
                    key={item.label}
                    label={item.label}
                    selected={Math.abs(windowGlassIntensity - item.value) < 0.08}
                    disabled={!isReady}
                    accent={primary}
                    borderColor={border}
                    textColor={foreground}
                    onPress={() => setWindowGlassIntensity(item.value)}
                  />
                ))}
              </View>
            </View>

            {windowGlass !== "clear" ? (
              <View className="gap-2">
                <View style={{ borderRadius: 14, borderWidth: 1, borderColor: border }}>
                  <SliderRow
                    icon="textformat.size"
                    label="Blur strength"
                    valueLabel={`${Math.round(windowGlassBlurStrength * 100)}%`}
                    min={0}
                    max={1}
                    step={0.05}
                    value={windowGlassBlurStrength}
                    disabled={!isReady}
                    onChange={setWindowGlassBlurStrength}
                  />
                </View>
                <Text style={{ color: muted, fontSize: 12 }}>{blurStatus}</Text>
                {showPickFrame ? (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    <PillOption
                      label="Pick Wallpaper Frame"
                      selected={false}
                      disabled={!isReady || busy}
                      accent={primary}
                      borderColor={border}
                      textColor={foreground}
                      onPress={handleMatchPhoto}
                    />
                  </View>
                ) : null}
              </View>
            ) : null}
          </>
        ) : null}

        {/* Pywal wallpaper color matching & curated presets */}
        <View className="gap-2">
          <Text style={{ color: muted, fontSize: 12, fontWeight: "600" }}>
            PYWAL WALLPAPER COLORS {themeId === "desktop" ? "(ACTIVE)" : ""}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <PillOption
              label={matchMyScreenOptIn ? "Match My Screen: On" : "Match My Screen: Off"}
              selected={matchMyScreenOptIn}
              disabled={!isReady}
              accent={primary}
              borderColor={border}
              textColor={foreground}
              onPress={() => setMatchMyScreenOptIn(!matchMyScreenOptIn)}
            />
            <PillOption
              label="Match Photo / Wallpaper"
              selected={false}
              disabled={!isReady || busy}
              accent={primary}
              borderColor={border}
              textColor={foreground}
              onPress={handleMatchPhoto}
            />
            {isSystemWallpaperSupported ? (
              <PillOption
                label="Read System Wallpaper"
                selected={false}
                disabled={!isReady || busy}
                accent={primary}
                borderColor={border}
                textColor={foreground}
                onPress={handleReadSystemWallpaper}
              />
            ) : backdropPhotoUri ? (
              <PillOption
                label="Clear Backdrop Photo"
                selected={false}
                disabled={!isReady || busy}
                accent={primary}
                borderColor={border}
                textColor={foreground}
                onPress={() => {
                  clearBackdropPhotoUri();
                  setPywalNote("Cleared backdrop photo.");
                }}
              />
            ) : null}
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {PYWAL_PRESETS.map((preset) => {
              const active =
                themeId === "desktop" &&
                activePalette?.surface.toLowerCase() === preset.colors.surface.toLowerCase() &&
                activePalette?.primary.toLowerCase() === preset.colors.primary.toLowerCase();
              return (
                <Pressable
                  key={preset.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  disabled={!isReady}
                  onPress={() => {
                    const ok = applyDesktopColorsJson(desktopColorsToJson(preset.colors));
                    setPywalNote(
                      ok
                        ? `Applied Pywal preset "${preset.name}".`
                        : "Could not save Pywal preset.",
                    );
                  }}
                  style={{
                    minHeight: 44,
                    minWidth: 44,
                    justifyContent: "center",
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: active ? primary : border,
                    backgroundColor: active ? colorWithAlphaHex(primary, 0.18) : "transparent",
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                  }}
                >
                  <View
                    style={{
                      width: 12,
                      height: 12,
                      borderRadius: 6,
                      backgroundColor: preset.colors.primary,
                      borderWidth: 1,
                      borderColor: preset.colors.surface,
                    }}
                  />
                  <Text
                    style={{
                      color: active ? primary : foreground,
                      fontSize: 12,
                      fontWeight: active ? "700" : "500",
                    }}
                  >
                    {preset.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {activePalette ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}>
              {[
                { role: "surface", hex: activePalette.surface },
                { role: "container", hex: activePalette.surfaceContainer },
                { role: "primary", hex: activePalette.primary },
                { role: "tertiary", hex: activePalette.tertiary },
                { role: "onSurface", hex: activePalette.onSurface },
              ].map((swatch) => (
                <View
                  key={swatch.role}
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: 9,
                    backgroundColor: swatch.hex,
                    borderWidth: 1,
                    borderColor: border,
                  }}
                />
              ))}
              <Text style={{ color: muted, fontSize: 11 }}>Synced · {activePalette.primary}</Text>
            </View>
          ) : null}
          {pywalNote ? <Text style={{ color: muted, fontSize: 12 }}>{pywalNote}</Text> : null}
        </View>
      </View>
    </SettingsSection>
  );
}
