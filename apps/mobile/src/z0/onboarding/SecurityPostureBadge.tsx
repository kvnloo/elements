/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import type { EnvironmentId, SecurityCanaryProbe, SecurityCanaryResult } from "@t3tools/contracts";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useHardwareBack } from "../../lib/backHandler";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { z0Haptics } from "../gestures/z0Haptics";
import { SPARK_GOLD_DARK, SPARK_GOLD_LIGHT, formatSparkRelativeAge } from "../sparks/sparksHelpers";
import { useLaunchVisualOnboarding } from "./Z0OnboardingLauncher";

function postureLabel(posture: SecurityCanaryResult["effectivePosture"]): string {
  switch (posture) {
    case "local-vault":
      return "Local vault";
    case "strict-zero-trust":
      return "Strict zero-trust";
    case "balanced-vaulted":
      return "Balanced vaulted";
    case "full-auto-scoped":
      return "Scoped automation";
  }
}

function isCanaryHealthy(canary: SecurityCanaryResult): boolean {
  return (
    canary.totalCount > 0 &&
    canary.passedCount === canary.totalCount &&
    canary.secretStoreEncrypted &&
    canary.browserCookieImportBlocked
  );
}

function ProbeRow({
  probe,
  foreground,
  muted,
  gold,
  warning,
  danger,
  border,
  surface,
}: {
  readonly probe: SecurityCanaryProbe;
  readonly foreground: string;
  readonly muted: string;
  readonly gold: string;
  readonly warning: string;
  readonly danger: string;
  readonly border: string;
  readonly surface: string;
}) {
  const tone =
    probe.status === "pass"
      ? gold
      : probe.status === "warn"
        ? warning
        : probe.status === "fail"
          ? danger
          : muted;
  const statusText =
    probe.status === "pass"
      ? "Pass"
      : probe.status === "warn"
        ? "Warn"
        : probe.status === "fail"
          ? "Fail"
          : "Skipped";
  return (
    <View
      style={{
        borderRadius: 14,
        borderWidth: 1,
        borderColor: border,
        backgroundColor: surface,
        paddingHorizontal: 14,
        paddingVertical: 11,
        gap: 4,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <Text style={{ flex: 1, fontSize: 15, fontWeight: "600", color: foreground }}>
          {probe.label}
        </Text>
        <Text style={{ fontSize: 12, fontWeight: "600", color: tone }}>{statusText}</Text>
      </View>
      <Text style={{ fontSize: 13, lineHeight: 18, color: muted }}>{probe.detail}</Text>
    </View>
  );
}

/**
 * Quiet tap-to-inspect mechanical Security Posture HUD backed by `security.canary`.
 * Gracefully hides on older servers that do not yet expose `security.canary`.
 */
export function SecurityPostureBadge(props: { readonly environmentId: EnvironmentId | null }) {
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const { launchOnboarding, launching, canLaunch } = useLaunchVisualOnboarding(props.environmentId);
  const query = useEnvironmentQuery(
    props.environmentId === null
      ? null
      : serverEnvironment.securityCanary({ environmentId: props.environmentId, input: {} }),
  );

  useHardwareBack(inspectorOpen, () => {
    setInspectorOpen(false);
    return true;
  });

  const canary = query.data;
  if (!canary) return null;

  const dark = themeAppearance === "dark";
  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
  const cardBg = flattenThemeColor(theme["--color-grouped-card"], screenBg);
  const sheetBg = flattenThemeColor(theme["--color-card-alt"], dark ? "#161618" : "#f7f7f8");
  const secondaryBg = flattenThemeColor(theme["--color-secondary"], sheetBg);
  const border = theme["--color-border"];
  const foreground = themeColorWithContrast(theme["--color-foreground"], sheetBg, 4.5);
  const cardFg = themeColorWithContrast(theme["--color-foreground"], cardBg, 4.5);
  const muted = themeColorWithContrast(theme["--color-foreground-muted"], sheetBg, 3.2);
  const cardMuted = themeColorWithContrast(theme["--color-foreground-muted"], cardBg, 3.2);
  const gold = dark ? SPARK_GOLD_DARK : SPARK_GOLD_LIGHT;
  const goldFg = dark ? "#111111" : "#ffffff";
  const warning = theme["--color-warning-foreground"] || "#d97706";
  const danger = theme["--color-danger-foreground"] || "#dc2626";

  const healthy = isCanaryHealthy(canary);
  const badgeTone = healthy ? gold : warning;
  const badgeText = healthy
    ? `Vaulted · Canary ${canary.passedCount}/${canary.totalCount}`
    : `Check vault · ${canary.passedCount}/${canary.totalCount}`;
  const checkedAge = formatSparkRelativeAge(canary.checkedAt);

  return (
    <>
      <Pressable
        testID="security-posture-badge"
        accessibilityRole="button"
        accessibilityLabel={`${badgeText}. Inspect live security posture`}
        onPress={() => {
          z0Haptics.tick();
          setInspectorOpen(true);
        }}
        style={({ pressed }) => ({
          minHeight: 48,
          borderRadius: 16,
          borderWidth: 1,
          borderColor: healthy
            ? themeColorWithAlpha(gold, 0.55)
            : themeColorWithAlpha(warning, 0.6),
          backgroundColor: cardBg,
          paddingHorizontal: 14,
          paddingVertical: 10,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          opacity: pressed ? 0.78 : 1,
        })}
      >
        <SymbolView
          name={healthy ? { ios: "lock.fill", android: "lock" } : "exclamationmark.triangle"}
          size={16}
          tintColor={badgeTone}
          type="monochrome"
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: "600", color: cardFg }}>
            {badgeText}
          </Text>
          <Text numberOfLines={1} style={{ fontSize: 12, color: cardMuted }}>
            {postureLabel(canary.effectivePosture)}
            {checkedAge ? ` · checked ${checkedAge}` : ""}
          </Text>
        </View>
        <SymbolView name="chevron.right" size={14} tintColor={cardMuted} type="monochrome" />
      </Pressable>

      {inspectorOpen ? (
        <OverlayPortal>
          <View
            testID="security-posture-inspector"
            collapsable={false}
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              justifyContent: "flex-end",
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close security posture"
              onPress={() => setInspectorOpen(false)}
              style={{
                position: "absolute",
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
                backgroundColor: dark ? "rgba(0, 0, 0, 0.58)" : "rgba(0, 0, 0, 0.3)",
              }}
            />
            <View
              accessibilityViewIsModal
              style={{
                backgroundColor: sheetBg,
                borderTopLeftRadius: 24,
                borderTopRightRadius: 24,
                borderTopWidth: 1,
                borderLeftWidth: 1,
                borderRightWidth: 1,
                borderColor: border,
                maxHeight: "82%",
                paddingTop: 10,
                paddingBottom: Math.max(insets.bottom, 16) + 8,
              }}
            >
              <View
                style={{
                  width: 36,
                  height: 4,
                  borderRadius: 2,
                  backgroundColor: themeColorWithAlpha(foreground, 0.22),
                  alignSelf: "center",
                  marginBottom: 10,
                }}
              />
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingHorizontal: 18,
                  paddingBottom: 12,
                  borderBottomWidth: 1,
                  borderBottomColor: border,
                  gap: 10,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 17, fontWeight: "700", color: foreground }}>
                    Security posture
                  </Text>
                  <Text style={{ fontSize: 12, color: muted }}>
                    {postureLabel(canary.effectivePosture)} · {canary.platform} ·{" "}
                    {canary.defaultRuntimeMode}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Refresh security canary"
                  onPress={() => {
                    z0Haptics.tick();
                    query.refresh();
                  }}
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <SymbolView
                    name="arrow.clockwise"
                    size={16}
                    tintColor={foreground}
                    type="monochrome"
                  />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close security posture"
                  onPress={() => setInspectorOpen(false)}
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: secondaryBg,
                  }}
                >
                  <SymbolView name="xmark" size={15} tintColor={foreground} type="monochrome" />
                </Pressable>
              </View>

              <ScrollView
                contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 14, gap: 10 }}
                showsVerticalScrollIndicator={false}
              >
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {[
                    {
                      label: canary.secretStoreEncrypted ? "Vault encrypted" : "Vault unencrypted",
                      ok: canary.secretStoreEncrypted,
                    },
                    {
                      label: canary.browserCookieImportBlocked
                        ? "Cookie import blocked"
                        : "Cookie import open",
                      ok: canary.browserCookieImportBlocked,
                    },
                    {
                      label: canary.sentinelProxyReady
                        ? "Sentinel proxy ready"
                        : "Sentinel proxy inactive",
                      ok: canary.sentinelProxyReady,
                    },
                  ].map((flag) => (
                    <View
                      key={flag.label}
                      style={{
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: flag.ok ? themeColorWithAlpha(gold, 0.65) : warning,
                        backgroundColor: secondaryBg,
                        paddingHorizontal: 11,
                        paddingVertical: 6,
                      }}
                    >
                      <Text
                        style={{ fontSize: 12, fontWeight: "600", color: flag.ok ? gold : warning }}
                      >
                        {flag.label}
                      </Text>
                    </View>
                  ))}
                </View>

                {canary.probes.map((probe) => (
                  <ProbeRow
                    key={probe.id}
                    probe={probe}
                    foreground={foreground}
                    muted={muted}
                    gold={gold}
                    warning={warning}
                    danger={danger}
                    border={border}
                    surface={secondaryBg}
                  />
                ))}

                {canLaunch ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Open guided security and Sparks setup"
                    disabled={launching}
                    onPress={() => {
                      setInspectorOpen(false);
                      void launchOnboarding();
                    }}
                    style={({ pressed }) => ({
                      marginTop: 6,
                      minHeight: 46,
                      borderRadius: 14,
                      backgroundColor: gold,
                      alignItems: "center",
                      justifyContent: "center",
                      paddingHorizontal: 16,
                      opacity: launching ? 0.55 : pressed ? 0.82 : 1,
                    })}
                  >
                    <Text style={{ fontSize: 15, fontWeight: "700", color: goldFg }}>
                      {launching ? "Opening guided setup…" : "Review trust boundary in chat"}
                    </Text>
                  </Pressable>
                ) : null}
              </ScrollView>
            </View>
          </View>
        </OverlayPortal>
      ) : null}
    </>
  );
}
