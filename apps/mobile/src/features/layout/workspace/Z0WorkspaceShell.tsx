import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { View, useWindowDimensions } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { useMessages } from "gt-react-native";

import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { NativeWorkspaceTabActivityContext } from "../../../native/v5-workspace-context";
import { Z0ShellComposer } from "../../../z0/composer/Z0ShellComposer";
import { ElementsIsland, type IslandStatusSummary } from "../../../z0/island/ElementsIsland";
import { GesturePager, type GesturePagerRef } from "../../../z0/nav/GesturePager";
import { NAVIGATION_TAB_ICONS, WORKSPACE_TAB_LABELS } from "./navigation-tabs";
import type { WorkspaceTab } from "./workspace-tabs-state";

/** ElementsIsland shows exactly three pages; the shell is offered only when three tabs are enabled. */
export const Z0_SHELL_PAGES = 3;

const OFFSCREEN_PAGE_MOUNT_DELAY_MS = 2500;

export function z0ShellTabs(enabled: readonly WorkspaceTab[]): readonly WorkspaceTab[] | null {
  return enabled.length >= Z0_SHELL_PAGES ? enabled.slice(0, Z0_SHELL_PAGES) : null;
}

/**
 * Dash's MainScreen shape: cutout-aware ElementsIsland at the top, GesturePager under it,
 * bottom thumb-zone dock + permanent composer, all driven smoothly at native 120fps.
 */
export function Z0WorkspaceShell(props: {
  readonly tabs: readonly WorkspaceTab[];
  readonly selected: WorkspaceTab;
  readonly onSelect: (tab: WorkspaceTab) => void;
  readonly renderTab: (tab: WorkspaceTab) => ReactNode;
  readonly headerBar?: ReactNode;
  readonly islandStatus?: IslandStatusSummary;
  readonly bottomOverlay?: ReactNode;
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
}) {
  const m = useMessages();
  const { width } = useWindowDimensions();
  const pagerRef = useRef<GesturePagerRef>(null);
  const index = Math.max(0, props.tabs.indexOf(props.selected));
  const progress = useSharedValue(index);
  const labels = props.tabs.map((tab) => m(WORKSPACE_TAB_LABELS[tab])) as unknown as [
    string,
    string,
    string,
  ];
  const icons = props.tabs.map((tab) => NAVIGATION_TAB_ICONS[tab]) as unknown as [
    AppSymbolName,
    AppSymbolName,
    AppSymbolName,
  ];

  return (
    <View className="flex-1 bg-screen" testID="z0-workspace-shell">
      <View className="bg-header">
        <ElementsIsland
          labels={labels}
          icons={icons}
          tab={index}
          progress={progress}
          status={props.islandStatus}
          onTab={(next) => pagerRef.current?.setPage(next)}
        />
        {props.headerBar}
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
      {props.bottomOverlay}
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
  // Off-screen pages mount after the visible one has painted, so cold start renders one page
  // instead of three.
  const [offscreenReady, setOffscreenReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setOffscreenReady(true), OFFSCREEN_PAGE_MOUNT_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <NativeWorkspaceTabActivityContext
      value={{ active: props.active, isActive: () => activeRef.current }}
    >
      <View className="flex-1">{props.active || offscreenReady ? props.children : null}</View>
    </NativeWorkspaceTabActivityContext>
  );
}
