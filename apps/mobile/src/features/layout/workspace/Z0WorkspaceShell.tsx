import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { View, useWindowDimensions } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { useMessages } from "gt-react-native";

import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { NativeWorkspaceTabActivityContext } from "../../../native/v5-workspace-context";
import { armMemProbePeriodic, armMemProbeSettle } from "../../../z0/memProbe";
import { Z0ShellComposer } from "../../../z0/composer/Z0ShellComposer";
import { ElementsIsland, type IslandStatusSummary } from "../../../z0/island/ElementsIsland";
import { GesturePager, type GesturePagerRef } from "../../../z0/nav/GesturePager";
import { Z0RowWheelOverlay } from "../../../z0/gestures/Z0RowWheelOverlay";
import { Z0ThreadPreviewOverlay } from "../../../z0/thread/Z0ThreadPreviewOverlay";
import { Z0SwipePageContext } from "../../../z0/swipe/swipeMode";
import { NAVIGATION_TAB_ICONS, WORKSPACE_TAB_LABELS } from "./navigation-tabs";
import type { WorkspaceTab } from "./workspace-tabs-state";

/** ElementsIsland shows exactly three pages; the shell is offered only when three tabs are enabled. */
export const Z0_SHELL_PAGES = 3;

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
  // EXPO_PUBLIC_Z0_MEMPROBE=1 profiling builds only: one Hermes sample 12s after the shell mounts, then one every 10s.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- arms and cancels an opt-in profiling timer, no state
  useEffect(() => armMemProbeSettle(), []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- arms and cancels an opt-in profiling interval, no state
  useEffect(() => armMemProbePeriodic(), []);
  const index = Math.max(0, props.tabs.indexOf(props.selected));
  const progress = useSharedValue(index);
  // Lazy-mount: a tab's subtree is built on first selection, then kept so swiping back is instant.
  // Cold Home therefore never builds the offscreen Pulls/Usage trees. Adding the selected tab during
  // render is the documented derived-state pattern (re-renders immediately, no extra paint).
  const [mounted, setMounted] = useState<ReadonlySet<WorkspaceTab>>(
    () => new Set([props.selected]),
  );
  if (!mounted.has(props.selected)) setMounted(new Set([...mounted, props.selected]));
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
      <View className="flex-1">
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
          {props.tabs.map((tab, page) => (
            <ShellPage key={tab} active={tab === props.selected} page={page}>
              {mounted.has(tab) ? props.renderTab(tab) : null}
            </ShellPage>
          ))}
        </GesturePager>
        {props.bottomOverlay}
        <Z0ThreadPreviewOverlay />
        <Z0RowWheelOverlay />
      </View>
      <Z0ShellComposer />
    </View>
  );
}

// Page 0 fails rightward pans in GesturePager, so only its rows may claim the card swipe.
const FIRST_PAGE = { onFirstPage: true } as const;
const LATER_PAGE = { onFirstPage: false } as const;

function ShellPage(props: {
  readonly active: boolean;
  readonly page: number;
  readonly children: ReactNode;
}) {
  const activeRef = useRef(props.active);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed active flag for cleanups, as WorkspaceTabPanes does
  useLayoutEffect(() => {
    activeRef.current = props.active;
  }, [props.active]);
  return (
    <NativeWorkspaceTabActivityContext
      value={{ active: props.active, isActive: () => activeRef.current }}
    >
      <Z0SwipePageContext value={props.page === 0 ? FIRST_PAGE : LATER_PAGE}>
        <View className="flex-1">{props.children}</View>
      </Z0SwipePageContext>
    </NativeWorkspaceTabActivityContext>
  );
}
