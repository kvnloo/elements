import { useGT, useMessages } from "gt-react-native";
import { memo } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import {
  findAppBarMenuItem,
  menuActionsFromAppBarItems,
} from "../../components/ui/menuActionItems";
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
import { flattenThemeColor, themeColorWithAlpha } from "../../lib/mobileTheme";
import { z0Haptics } from "../gestures/z0Haptics";

/**
 * Thumb-zone quick action pill strip rendered right above ThreadComposer under Z0LIVE.
 * Moves `[Files] [Git] [Terminal]` from unreachable top-right corner down to the user's thumb.
 */
export const ThreadQuickActionsBar = memo(function ThreadQuickActionsBar({
  hasThreadCwd,
  inspectorMode,
  gitControls,
  onOpenFilesInspector,
  keyboardVisible,
}: {
  readonly hasThreadCwd: boolean;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly gitControls: ThreadGitControlsProps;
  readonly onOpenFilesInspector: () => void;
  readonly keyboardVisible: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { toggleAuxiliaryPane } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(gitControls);
  const terminalMenu = threadTerminalMenu(gitControls, m);
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";

  if (keyboardVisible || (!hasThreadCwd && !gitMenu && !terminalMenu)) {
    return null;
  }

  const pillBg = flattenThemeColor(theme["--color-card-alt"], dark ? "#161816" : "#f4f3ee");
  const primary = flattenThemeColor(theme["--color-primary"], pillBg);
  const fg = theme["--color-foreground"];
  const muted = theme["--color-foreground-muted"];
  const border = themeColorWithAlpha(fg, dark ? 0.16 : 0.12);
  const rimHighlight = themeColorWithAlpha(fg, dark ? 0.24 : 0.14);
  const filesVisible = inspectorMode === "files" && panes.auxiliaryPaneVisible;

  return (
    <View testID="z0-thread-quick-actions" style={styles.row}>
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

      {gitMenu ? (
        <Menu
          title={gitMenu.title}
          accessibilityLabel={gitMenu.title}
          actions={menuActionsFromAppBarItems(gitMenu.items)}
          onPressAction={({ nativeEvent }) => {
            z0Haptics.tick();
            findAppBarMenuItem(gitMenu.items, nativeEvent.event)?.onPress();
          }}
        >
          <View
            testID="z0-thread-action-git"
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
        </Menu>
      ) : null}

      {terminalMenu ? (
        <Menu
          title={terminalMenu.title}
          accessibilityLabel={terminalMenu.title}
          actions={menuActionsFromAppBarItems(terminalMenu.items)}
          onPressAction={({ nativeEvent }) => {
            z0Haptics.tick();
            findAppBarMenuItem(terminalMenu.items, nativeEvent.event)?.onPress();
          }}
        >
          <View
            testID="z0-thread-action-terminal"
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
        </Menu>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 6,
  },
  pill: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 22,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    shadowColor: "#000",
    shadowOpacity: 0.16,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
});
