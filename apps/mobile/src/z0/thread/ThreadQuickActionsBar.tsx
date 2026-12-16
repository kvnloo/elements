/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { useGT, useMessages } from "gt-react-native";
import { memo, useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { findAppBarMenuItem } from "../../components/ui/menuActionItems";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../../features/layout/AdaptiveWorkspaceLayout";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import type { ThreadInspectorMode } from "../../features/threads/thread-inspector-navigation";
import {
  threadTerminalMenu,
  useThreadGitMenuDefinition,
  type ThreadGitControlsProps,
} from "../../features/threads/ThreadGitControls";
import { flattenThemeColor } from "../../lib/mobileTheme";
import { ATTACHED_BAR_ENTERING, ATTACHED_BAR_EXITING } from "../composer/attachedBarMotion";
import { DOCK_CAPSULE, resolveDockColors } from "../dock/dockTokens";
import { useZ0Handedness } from "../gestures/useZ0Handedness";
import { z0Haptics } from "../gestures/z0Haptics";
import { Z0GlassPopover, type Z0GlassPopoverItem } from "../glass/Z0GlassPopover";

function flattenAppBarMenuItems(
  items: ReadonlyArray<AppBarMenuItem>,
): ReadonlyArray<Z0GlassPopoverItem> {
  const out: Z0GlassPopoverItem[] = [];
  for (const item of items) {
    if ("items" in item) {
      out.push(...flattenAppBarMenuItems(item.items));
    } else {
      out.push({
        id: item.id,
        title: item.title,
        checked: item.selected,
        destructive: item.destructive,
        disabled: item.disabled,
      });
    }
  }
  return out;
}

/**
 * Thumb-zone quick action pill strip rendered right above ThreadComposer under Z0LIVE.
 * Moves `[Files] [Git] [Run] [Auto-rename]` from unreachable top-right corner down to the user's
 * thumb, mirroring cleanly for left-handed mode and replacing native Material menus with
 * `Z0GlassPopover`.
 */
export const ThreadQuickActionsBar = memo(function ThreadQuickActionsBar({
  hasThreadCwd,
  inspectorMode,
  gitControls,
  onOpenFilesInspector,
  onRegenerateTitle,
  isRegeneratingTitle,
  keyboardVisible,
}: {
  readonly hasThreadCwd: boolean;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly gitControls: ThreadGitControlsProps;
  readonly onOpenFilesInspector: () => void;
  readonly onRegenerateTitle?: () => void;
  readonly isRegeneratingTitle?: boolean;
  readonly keyboardVisible: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const handed = useZ0Handedness();
  const { toggleAuxiliaryPane } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(gitControls);
  const terminalMenu = threadTerminalMenu(gitControls, m);
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";

  const gitItems = useMemo(() => (gitMenu ? flattenAppBarMenuItems(gitMenu.items) : []), [gitMenu]);
  const terminalItems = useMemo(
    () => (terminalMenu ? flattenAppBarMenuItems(terminalMenu.items) : []),
    [terminalMenu],
  );

  if (keyboardVisible || (!hasThreadCwd && !gitMenu && !terminalMenu && !onRegenerateTitle)) {
    return null;
  }

  // Same surface, hairline and rim as the main ThumbZoneDock.
  const dockColors = resolveDockColors(theme, dark);
  const pillBg = dockColors.background;
  const primary = flattenThemeColor(theme["--color-primary"], pillBg);
  const fg = theme["--color-foreground"];
  const muted = theme["--color-foreground-muted"];
  const border = dockColors.border;
  const rimHighlight = dockColors.rim;
  const filesVisible = inspectorMode === "files" && panes.auxiliaryPaneVisible;

  return (
    // The keyboard unmounts the strip; the exit slides it down instead of cutting it.
    <Animated.View
      testID="z0-thread-quick-actions"
      entering={ATTACHED_BAR_ENTERING}
      exiting={ATTACHED_BAR_EXITING}
      style={[styles.row, { flexDirection: handed.layout.flexDirection }]}
    >
      {hasThreadCwd ? (
        <Pressable
          testID="z0-thread-action-files"
          accessibilityRole="button"
          accessibilityLabel={filesVisible ? gt`Close files` : gt`Open files`}
          disabled={!gitControls.canOpenFiles}
          onPress={() => {
            z0Haptics.tick();
            if (filesVisible) toggleAuxiliaryPane();
            else onOpenFilesInspector();
          }}
          style={({ pressed }) => [
            styles.pill,
            {
              backgroundColor: pillBg,
              borderColor: filesVisible ? primary : border,
              borderTopColor: filesVisible ? primary : rimHighlight,
              opacity: !gitControls.canOpenFiles ? 0.45 : pressed ? 0.78 : 1,
            },
          ]}
        >
          <SymbolView
            name="folder"
            size={15}
            tintColor={filesVisible ? primary : fg}
            type="monochrome"
          />
          <Text className="text-xs font-t3-medium" style={{ color: filesVisible ? primary : fg }}>
            {gt`Files`}
          </Text>
        </Pressable>
      ) : null}

      {gitMenu && gitItems.length > 0 ? (
        <Z0GlassPopover
          title={gitMenu.title}
          accessibilityLabel={gitMenu.title}
          testID="z0-thread-action-git"
          width={224}
          items={gitItems}
          onSelect={(id) => {
            z0Haptics.tick();
            findAppBarMenuItem(gitMenu.items, id)?.onPress();
          }}
        >
          <View
            style={[
              styles.pill,
              {
                backgroundColor: pillBg,
                borderColor: border,
                borderTopColor: rimHighlight,
              },
            ]}
          >
            <SymbolView name={gitMenu.icon} size={15} tintColor={fg} type="monochrome" />
            <Text className="text-xs font-t3-medium" style={{ color: fg }}>
              {gitMenu.status ?? gt`Git`}
            </Text>
          </View>
        </Z0GlassPopover>
      ) : null}

      {terminalMenu && terminalItems.length > 0 ? (
        <Z0GlassPopover
          title={terminalMenu.title}
          accessibilityLabel={terminalMenu.title}
          testID="z0-thread-action-terminal"
          width={224}
          items={terminalItems}
          onSelect={(id) => {
            z0Haptics.tick();
            findAppBarMenuItem(terminalMenu.items, id)?.onPress();
          }}
        >
          <View
            style={[
              styles.pill,
              {
                backgroundColor: pillBg,
                borderColor: border,
                borderTopColor: rimHighlight,
              },
            ]}
          >
            <SymbolView name={terminalMenu.icon} size={15} tintColor={muted} type="monochrome" />
            <Text className="text-xs font-t3-medium" style={{ color: fg }}>
              {gt`Run`}
            </Text>
          </View>
        </Z0GlassPopover>
      ) : null}

      {onRegenerateTitle ? (
        <Pressable
          testID="z0-thread-action-auto-rename"
          accessibilityRole="button"
          accessibilityLabel="Auto-rename with LLM"
          disabled={isRegeneratingTitle}
          onPress={() => {
            z0Haptics.tick();
            onRegenerateTitle();
          }}
          style={({ pressed }) => [
            styles.pill,
            {
              backgroundColor: pillBg,
              borderColor: border,
              borderTopColor: rimHighlight,
              opacity: isRegeneratingTitle ? 0.5 : pressed ? 0.78 : 1,
            },
          ]}
        >
          <SymbolView name="arrow.clockwise" size={14} tintColor={primary} type="monochrome" />
          <Text className="text-xs font-t3-medium" style={{ color: fg }}>
            {isRegeneratingTitle ? "Renaming…" : "Auto-rename"}
          </Text>
        </Pressable>
      ) : null}
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    columnGap: 8,
    rowGap: 6,
    paddingHorizontal: 12,
    paddingBottom: 6,
  },
  pill: {
    ...DOCK_CAPSULE,
    minHeight: 45,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
});
