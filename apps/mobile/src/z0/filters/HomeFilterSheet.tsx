/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import type { EnvironmentId } from "@t3tools/contracts";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useHardwareBack } from "../../lib/backHandler";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { z0Haptics } from "../gestures/z0Haptics";
import {
  HOME_STATUS_FILTERS,
  type HomeStatusFilter,
} from "./homeFilterStore";

export interface FilterFacetOption {
  readonly id: string;
  readonly label: string;
  readonly count: number;
}

export interface HomeFilterSheetProps {
  readonly open: boolean;
  readonly totalMatchingCount: number;
  readonly devices: ReadonlyArray<FilterFacetOption>;
  readonly harnesses: ReadonlyArray<FilterFacetOption>;
  readonly bots: ReadonlyArray<FilterFacetOption>;
  readonly projects: ReadonlyArray<FilterFacetOption>;
  readonly selectedDeviceId: EnvironmentId | null;
  readonly selectedHarness: string | null;
  readonly selectedBot: string | null;
  readonly selectedStatus: HomeStatusFilter;
  readonly selectedProjectKey: string | null;
  readonly onSelectDevice: (id: EnvironmentId | null) => void;
  readonly onSelectHarness: (harness: string | null) => void;
  readonly onSelectBot: (bot: string | null) => void;
  readonly onSelectStatus: (status: HomeStatusFilter) => void;
  readonly onSelectProject: (key: string | null) => void;
  readonly onResetAll: () => void;
  readonly onClose: () => void;
}

function FilterChip({
  label,
  count,
  selected,
  primary,
  primaryFg,
  surface,
  border,
  foreground,
  muted,
  onPress,
}: {
  readonly label: string;
  readonly count?: number;
  readonly selected: boolean;
  readonly primary: string;
  readonly primaryFg: string;
  readonly surface: string;
  readonly border: string;
  readonly foreground: string;
  readonly muted: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={() => {
        z0Haptics.tick();
        onPress();
      }}
      style={({ pressed }) => ({
        minHeight: 38,
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: selected ? primary : border,
        backgroundColor: selected ? primary : surface,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        opacity: pressed ? 0.78 : 1,
      })}
    >
      <Text
        numberOfLines={1}
        style={{
          fontSize: 13,
          fontWeight: selected ? "700" : "500",
          color: selected ? primaryFg : foreground,
        }}
      >
        {label}
      </Text>
      {count !== undefined ? (
        <Text
          style={{
            fontSize: 11,
            fontWeight: "600",
            color: selected ? themeColorWithAlpha(primaryFg, 0.85) : muted,
          }}
        >
          {count}
        </Text>
      ) : null}
    </Pressable>
  );
}

/**
 * Opaque Plane-C bottom Filter Sheet anchored from the bottom-left Filter button.
 * Lets Kevin slice the unified Home feed by Device, Harness, Bot (Hermes profile), Status, and Project
 * with zero underlying text bleed.
 */
export function HomeFilterSheet(props: HomeFilterSheetProps) {
  const insets = useSafeAreaInsets();
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();

  useHardwareBack(props.open, () => {
    props.onClose();
    return true;
  });

  if (!props.open) return null;

  const dark = themeAppearance === "dark";
  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
  // Strictly opaque Plane C overlay surface — never translucent.
  const sheetBg = flattenThemeColor(theme["--color-card-alt"], dark ? "#161618" : "#f7f7f8");
  const chipBg = flattenThemeColor(theme["--color-secondary"], sheetBg);
  const border = theme["--color-border"];
  const foreground = themeColorWithContrast(theme["--color-foreground"], sheetBg, 4.5);
  const muted = themeColorWithContrast(theme["--color-foreground-muted"], sheetBg, 3.2);
  const primary = flattenThemeColor(theme["--color-primary"], screenBg);
  const primaryFg = themeColorWithContrast(theme["--color-primary-foreground"], primary, 4.5);
  const primaryText = themeColorWithContrast(theme["--color-primary-text"], sheetBg, 4.5);

  const hasAnyFilter =
    props.selectedDeviceId !== null ||
    props.selectedHarness !== null ||
    props.selectedBot !== null ||
    props.selectedStatus !== "all" ||
    props.selectedProjectKey !== null;

  return (
    <OverlayPortal>
      <View
        testID="home-filter-sheet"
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
          accessibilityLabel="Close filters"
          onPress={props.onClose}
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: dark ? "rgba(0, 0, 0, 0.56)" : "rgba(0, 0, 0, 0.28)",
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
            maxHeight: "76%",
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
            }}
          >
            <View>
              <Text style={{ fontSize: 16, fontWeight: "700", color: foreground }}>
                Filters · {props.totalMatchingCount}{" "}
                {props.totalMatchingCount === 1 ? "chat" : "chats"}
              </Text>
              <Text style={{ fontSize: 12, color: muted }}>
                Filter by device, harness, bot, status, or project
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {hasAnyFilter ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Reset all filters"
                  onPress={() => {
                    z0Haptics.tick();
                    props.onResetAll();
                  }}
                  style={{ minHeight: 36, justifyContent: "center", paddingHorizontal: 10 }}
                >
                  <Text style={{ fontSize: 13, fontWeight: "700", color: primaryText }}>Reset</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close filter sheet"
                onPress={props.onClose}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: chipBg,
                }}
              >
                <SymbolView name="xmark" size={14} tintColor={foreground} type="monochrome" />
              </Pressable>
            </View>
          </View>

          <ScrollView
            contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 14, gap: 16 }}
            showsVerticalScrollIndicator={false}
          >
            {props.devices.length > 0 ? (
              <View style={{ gap: 8 }}>
                <Text style={{ fontSize: 11, fontWeight: "700", letterSpacing: 0.7, color: muted }}>
                  DEVICE
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  <FilterChip
                    label="All devices"
                    selected={props.selectedDeviceId === null}
                    primary={primary}
                    primaryFg={primaryFg}
                    surface={chipBg}
                    border={border}
                    foreground={foreground}
                    muted={muted}
                    onPress={() => props.onSelectDevice(null)}
                  />
                  {props.devices.map((device) => (
                    <FilterChip
                      key={device.id}
                      label={device.label}
                      count={device.count}
                      selected={String(props.selectedDeviceId ?? "") === device.id}
                      primary={primary}
                      primaryFg={primaryFg}
                      surface={chipBg}
                      border={border}
                      foreground={foreground}
                      muted={muted}
                      onPress={() =>
                        props.onSelectDevice(
                          String(props.selectedDeviceId ?? "") === device.id
                            ? null
                            : (device.id as EnvironmentId),
                        )
                      }
                    />
                  ))}
                </View>
              </View>
            ) : null}

            {props.harnesses.length > 0 ? (
              <View style={{ gap: 8 }}>
                <Text style={{ fontSize: 11, fontWeight: "700", letterSpacing: 0.7, color: muted }}>
                  HARNESS
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  <FilterChip
                    label="All harnesses"
                    selected={props.selectedHarness === null}
                    primary={primary}
                    primaryFg={primaryFg}
                    surface={chipBg}
                    border={border}
                    foreground={foreground}
                    muted={muted}
                    onPress={() => props.onSelectHarness(null)}
                  />
                  {props.harnesses.map((harness) => (
                    <FilterChip
                      key={harness.id}
                      label={harness.label}
                      count={harness.count}
                      selected={props.selectedHarness === harness.id}
                      primary={primary}
                      primaryFg={primaryFg}
                      surface={chipBg}
                      border={border}
                      foreground={foreground}
                      muted={muted}
                      onPress={() =>
                        props.onSelectHarness(
                          props.selectedHarness === harness.id ? null : harness.id,
                        )
                      }
                    />
                  ))}
                </View>
              </View>
            ) : null}

            {props.bots.length > 0 ? (
              <View style={{ gap: 8 }}>
                <Text style={{ fontSize: 11, fontWeight: "700", letterSpacing: 0.7, color: muted }}>
                  BOT / HERMES PROFILE
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  <FilterChip
                    label="All bots"
                    selected={props.selectedBot === null}
                    primary={primary}
                    primaryFg={primaryFg}
                    surface={chipBg}
                    border={border}
                    foreground={foreground}
                    muted={muted}
                    onPress={() => props.onSelectBot(null)}
                  />
                  {props.bots.map((bot) => (
                    <FilterChip
                      key={bot.id}
                      label={bot.label}
                      count={bot.count}
                      selected={props.selectedBot === bot.id}
                      primary={primary}
                      primaryFg={primaryFg}
                      surface={chipBg}
                      border={border}
                      foreground={foreground}
                      muted={muted}
                      onPress={() =>
                        props.onSelectBot(props.selectedBot === bot.id ? null : bot.id)
                      }
                    />
                  ))}
                </View>
              </View>
            ) : null}

            <View style={{ gap: 8 }}>
              <Text style={{ fontSize: 11, fontWeight: "700", letterSpacing: 0.7, color: muted }}>
                STATUS
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {HOME_STATUS_FILTERS.map((item) => (
                  <FilterChip
                    key={item.id}
                    label={item.label}
                    selected={props.selectedStatus === item.id}
                    primary={primary}
                    primaryFg={primaryFg}
                    surface={chipBg}
                    border={border}
                    foreground={foreground}
                    muted={muted}
                    onPress={() => props.onSelectStatus(item.id)}
                  />
                ))}
              </View>
            </View>

            {props.projects.length > 0 ? (
              <View style={{ gap: 8 }}>
                <Text style={{ fontSize: 11, fontWeight: "700", letterSpacing: 0.7, color: muted }}>
                  PROJECT
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  <FilterChip
                    label="All projects"
                    selected={props.selectedProjectKey === null}
                    primary={primary}
                    primaryFg={primaryFg}
                    surface={chipBg}
                    border={border}
                    foreground={foreground}
                    muted={muted}
                    onPress={() => props.onSelectProject(null)}
                  />
                  {props.projects.slice(0, 16).map((project) => (
                    <FilterChip
                      key={project.id}
                      label={project.label}
                      count={project.count}
                      selected={props.selectedProjectKey === project.id}
                      primary={primary}
                      primaryFg={primaryFg}
                      surface={chipBg}
                      border={border}
                      foreground={foreground}
                      muted={muted}
                      onPress={() =>
                        props.onSelectProject(
                          props.selectedProjectKey === project.id ? null : project.id,
                        )
                      }
                    />
                  ))}
                </View>
              </View>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </OverlayPortal>
  );
}
