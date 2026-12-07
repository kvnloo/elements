/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { useGT } from "gt-react-native";
import { memo, useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import {
  findAppBarMenuItem,
  menuActionsFromAppBarItems,
} from "../../components/ui/menuActionItems";
import type { WorkspaceTab } from "../../features/layout/workspace/workspace-tabs-state";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { z0Haptics } from "../gestures/z0Haptics";
import { z0ShellDockStore, type UsageDockView, type UsageDockWindow } from "./z0ShellDockStore";

const USAGE_VIEWS: ReadonlyArray<{ readonly id: UsageDockView; readonly label: string }> = [
  { id: "cost", label: "Cost" },
  { id: "tokens", label: "Tokens" },
  { id: "limits", label: "Limits" },
];

const USAGE_WINDOWS: ReadonlyArray<{ readonly id: UsageDockWindow; readonly label: string }> = [
  { id: "24h", label: "24h" },
  { id: "7d", label: "7d" },
  { id: "30d", label: "30d" },
  { id: "90d", label: "90d" },
];

/**
 * Bottom thumb-zone utility dock mounted above `Z0ShellComposer`.
 * Replaces unreachable top-bar Filter / Voice / Settings / Usage controls on compact screens
 * with crisp Plane C floating pills while keeping >= 44dp touch targets.
 */
export const ThumbZoneDock = memo(function ThumbZoneDock({
  selectedTab,
  callActive,
  onOpenVoice,
  onOpenSettings,
}: {
  readonly selectedTab: WorkspaceTab;
  readonly callActive: boolean;
  readonly onOpenVoice: () => void;
  readonly onOpenSettings: () => void;
}) {
  const gt = useGT();
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const dock = z0ShellDockStore.useStore((state) => state);
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";

  const filterActions = useMemo(
    () =>
      dock.homeFilter.hasConnections && dock.homeFilter.items.length > 0
        ? menuActionsFromAppBarItems(dock.homeFilter.items)
        : [],
    [dock.homeFilter.hasConnections, dock.homeFilter.items],
  );

  const windowActions = useMemo(
    () =>
      USAGE_WINDOWS.map((option) => ({
        id: option.id,
        title: option.label,
        state: dock.usage.window === option.id ? ("on" as const) : undefined,
      })),
    [dock.usage.window],
  );

  if (keyboardVisible) return null;

  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
  const primary = flattenThemeColor(theme["--color-primary"], screenBg);
  const dockBg = flattenThemeColor(theme["--color-card-alt"], dark ? "#161816" : "#f4f3ee");
  const dockBorder = themeColorWithAlpha(theme["--color-foreground"], dark ? 0.16 : 0.12);
  const rimHighlight = themeColorWithAlpha(theme["--color-foreground"], dark ? 0.24 : 0.16);
  const fg = theme["--color-foreground"];
  const muted = theme["--color-foreground-muted"];
  const activeInk = themeColorWithContrast(theme["--color-primary-foreground"], primary, 4.5);

  const capsuleStyle = {
    backgroundColor: dockBg,
    borderColor: dockBorder,
    borderTopColor: rimHighlight,
  };

  return (
    <View testID="z0-thumb-dock" pointerEvents="box-none" style={styles.host}>
      {selectedTab === "usage" && dock.usage.active ? (
        <View style={styles.usageLeftGroup}>
          <View style={[styles.segmentedCapsule, capsuleStyle]}>
            {USAGE_VIEWS.map((item) => {
              const selected = dock.usage.view === item.id;
              return (
                <Pressable
                  key={item.id}
                  testID={`z0-usage-dock-${item.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={item.label}
                  accessibilityState={{ selected }}
                  onPress={() => {
                    z0Haptics.tick();
                    dock.usage.onSelectView?.(item.id);
                  }}
                  style={({ pressed }) => [
                    styles.segmentBtn,
                    selected && { backgroundColor: primary },
                    { opacity: pressed ? 0.8 : 1 },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    className="text-xs font-t3-semibold"
                    style={{ color: selected ? activeInk : muted }}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {dock.usage.view !== "limits" ? (
            <Menu
              title={gt`Usage window`}
              accessibilityLabel={gt`Select usage window`}
              actions={windowActions}
              onPressAction={({ nativeEvent }) => {
                const next = USAGE_WINDOWS.find((w) => w.id === nativeEvent.event);
                if (next) {
                  z0Haptics.tick();
                  dock.usage.onSelectWindow?.(next.id);
                }
              }}
            >
              <View style={[styles.windowBtn, capsuleStyle]}>
                <Text className="text-xs font-t3-semibold tabular-nums" style={{ color: fg }}>
                  {dock.usage.window}
                </Text>
                <SymbolView name="chevron.down" size={11} tintColor={muted} type="monochrome" />
              </View>
            </Menu>
          ) : null}
        </View>
      ) : selectedTab === "threads" && filterActions.length > 0 ? (
        <Menu
          title={gt`Filter conversations`}
          accessibilityLabel={gt`Filter list`}
          actions={filterActions}
          onPressAction={({ nativeEvent }) => {
            z0Haptics.tick();
            findAppBarMenuItem(dock.homeFilter.items, nativeEvent.event)?.onPress();
          }}
        >
          <View testID="z0-dock-filter-button" style={[styles.iconCapsule, capsuleStyle]}>
            <SymbolView
              name={
                dock.homeFilter.customized
                  ? "line.3.horizontal.decrease.circle.fill"
                  : "line.3.horizontal.decrease"
              }
              size={18}
              tintColor={dock.homeFilter.customized ? primary : fg}
              type="monochrome"
            />
            {dock.homeFilter.customized ? (
              <View style={[styles.activeDot, { backgroundColor: primary }]} />
            ) : null}
          </View>
        </Menu>
      ) : (
        <View />
      )}

      <View style={[styles.utilityCapsule, capsuleStyle]}>
        <Pressable
          testID="z0-voice-button"
          accessibilityRole="button"
          accessibilityLabel={gt`Live voice`}
          onPress={() => {
            z0Haptics.tick();
            onOpenVoice();
          }}
          style={({ pressed }) => [
            styles.utilityBtn,
            callActive && { backgroundColor: themeColorWithAlpha("#34d399", 0.2) },
            { opacity: pressed ? 0.72 : 1 },
          ]}
        >
          <SymbolView
            name="headphones"
            size={18}
            tintColor={callActive ? "#34d399" : fg}
            type="monochrome"
          />
        </Pressable>

        <View style={[styles.divider, { backgroundColor: dockBorder }]} />

        <Pressable
          testID="z0-settings-button"
          accessibilityRole="button"
          accessibilityLabel={gt`Settings`}
          onPress={() => {
            z0Haptics.tick();
            onOpenSettings();
          }}
          style={({ pressed }) => [styles.utilityBtn, { opacity: pressed ? 0.72 : 1 }]}
        >
          <SymbolView name="gearshape" size={18} tintColor={fg} type="monochrome" />
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  host: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingBottom: 2,
    gap: 8,
  },
  usageLeftGroup: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minWidth: 0,
  },
  segmentedCapsule: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 22,
    borderWidth: 1,
    padding: 3,
    minHeight: 44,
    shadowColor: "#000",
    shadowOpacity: 0.22,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  segmentBtn: {
    minHeight: 38,
    minWidth: 48,
    paddingHorizontal: 10,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  windowBtn: {
    minHeight: 44,
    minWidth: 52,
    paddingHorizontal: 10,
    borderRadius: 22,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    shadowColor: "#000",
    shadowOpacity: 0.22,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  iconCapsule: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 12,
    borderRadius: 22,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    shadowColor: "#000",
    shadowOpacity: 0.22,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  activeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  utilityCapsule: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 2,
    minHeight: 44,
    shadowColor: "#000",
    shadowOpacity: 0.22,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  utilityBtn: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  divider: {
    width: StyleSheet.hairlineWidth,
    height: 20,
  },
});
