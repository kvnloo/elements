import { useLayoutEffect, useRef, type ReactNode } from "react";
import { View, useWindowDimensions } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useMessages } from "gt-react-native";

import { NativeWorkspaceTabActivityContext } from "../../../native/v5-workspace-context";
import { Z0ShellComposer } from "../../../z0/composer/Z0ShellComposer";
import { GelNav } from "../../../z0/nav/GelNav";
import { GesturePager, type GesturePagerRef } from "../../../z0/nav/GesturePager";
import { WORKSPACE_TAB_LABELS } from "./navigation-tabs";
import type { WorkspaceTab } from "./workspace-tabs-state";

/** GelNav shows exactly three pages; the shell is offered only when three tabs are enabled. */
export const Z0_SHELL_PAGES = 3;

export function z0ShellTabs(enabled: readonly WorkspaceTab[]): readonly WorkspaceTab[] | null {
  return enabled.length >= Z0_SHELL_PAGES ? enabled.slice(0, Z0_SHELL_PAGES) : null;
}

/**
 * Dash's MainScreen shape: GelNav on top, GesturePager under it, both driven by one shared
 * `progress`. Pages mount lazily and stay mounted, so a visited tab keeps its scroll and state.
 */
export function Z0WorkspaceShell(props: {
  readonly tabs: readonly WorkspaceTab[];
  readonly selected: WorkspaceTab;
  readonly onSelect: (tab: WorkspaceTab) => void;
  readonly renderTab: (tab: WorkspaceTab) => ReactNode;
}) {
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const pagerRef = useRef<GesturePagerRef>(null);
  const index = Math.max(0, props.tabs.indexOf(props.selected));
  const progress = useSharedValue(index);
  const labels = props.tabs.map((tab) => m(WORKSPACE_TAB_LABELS[tab])) as unknown as [
    string,
    string,
    string,
  ];

  return (
    <View className="flex-1" testID="z0-workspace-shell">
      <View style={{ paddingTop: insets.top }}>
        <GelNav
          labels={labels}
          tab={index}
          progress={progress}
          onTab={(next) => pagerRef.current?.setPage(next)}
        />
      </View>
      <GesturePager
        ref={pagerRef}
        style={{ flex: 1 }}
        page={index}
        pageWidth={width}
        progress={progress}
        onPageSelected={(next) => {
          const tab = props.tabs[next];
          if (tab && tab !== props.selected) props.onSelect(tab);
        }}
      >
        {props.tabs.map((tab) => (
          <ShellPage key={tab} active={tab === props.selected}>
            {props.renderTab(tab)}
          </ShellPage>
        ))}
      </GesturePager>
      <Z0ShellComposer />
    </View>
  );
}

function ShellPage(props: { readonly active: boolean; readonly children: ReactNode }) {
  const activeRef = useRef(props.active);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed active flag for cleanups, as WorkspaceTabPanes does
  useLayoutEffect(() => {
    activeRef.current = props.active;
  }, [props.active]);
  return (
    <NativeWorkspaceTabActivityContext
      value={{ active: props.active, isActive: () => activeRef.current }}
    >
      <View className="flex-1">{props.children}</View>
    </NativeWorkspaceTabActivityContext>
  );
}
