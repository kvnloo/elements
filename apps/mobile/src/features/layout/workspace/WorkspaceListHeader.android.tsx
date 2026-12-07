import { useGT } from "gt-react-native";
import { Z0_BRAND } from "@t3tools/z0-brand";
import { useEffect, useState } from "react";
import { useNavigation, useNavigationState } from "@react-navigation/native";
import { BackHandler, Keyboard } from "react-native";

import { Z0LIVE_ENABLED } from "../../../z0/flag";
import { setHomeDockFilter } from "../../../z0/dock/z0ShellDockStore";
import { AppBar } from "../../../components/ui/AppBar";
import { useWorkspaceConnectionState } from "../../../state/workspace";
import { useHardwareKeyboardCommand } from "../../keyboard/hardwareKeyboardCommands";
import { WorkspaceBrandTitle } from "./WorkspaceBrandTitle";
import { useWorkspaceTabControls, useWorkspaceTabsSelector } from "./WorkspaceTabsContext";
import {
  workspaceListFilterIcon,
  type WorkspaceListHeaderProps,
} from "./WorkspaceListHeader.types";

export function WorkspaceListHeader(props: WorkspaceListHeaderProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const workspace = useWorkspaceTabControls();
  const threadsSelected = useWorkspaceTabsSelector((state) => state.selectedTab === "threads");
  const isTabActive = workspace?.isTabActive;
  const homeFocused = useNavigationState((state) => state.routes[state.index]?.name === "Home");
  const listFocused = homeFocused && (workspace === null || threadsSelected === true);
  const connectionState = useWorkspaceConnectionState();
  const { search, sidebar } = props;
  const onSearchQueryChange = search.onChangeText;
  const [searchOpen, setSearchOpen] = useState(false);
  const searching = searchOpen || search.value.length > 0;
  const compactZ0Shell = Z0LIVE_ENABLED && workspace !== null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs thread filter menu items into bottom ThumbZoneDock when compact Z0 shell hides top header
  useEffect(() => {
    if (!compactZ0Shell) return;
    setHomeDockFilter({
      hasConnections: connectionState.hasConnections,
      customized: props.filter.customized,
      items: props.filter.items,
      onOpenEnvironments: props.onOpenEnvironments,
    });
  }, [
    compactZ0Shell,
    connectionState.hasConnections,
    props.filter.customized,
    props.filter.items,
    props.onOpenEnvironments,
  ]);
  const openSearch = () => {
    sidebar?.onRequestVisibility();
    setSearchOpen(true);
    return true;
  };
  useHardwareKeyboardCommand("focusSearch", openSearch);

  const closeSearch = () => {
    onSearchQueryChange("");
    setSearchOpen(false);
    Keyboard.dismiss();
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to BackHandler while searching to close search on Android back
  useEffect(() => {
    if (!searching || !listFocused) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      // Frozen Home screens can keep effects alive after a detail route opens.
      const state = navigation.getState();
      if (
        !state ||
        state.routes[state.index]?.name !== "Home" ||
        isTabActive?.("threads") === false
      )
        return false;
      if (Keyboard.isVisible()) Keyboard.dismiss();
      else closeSearch();
      return true;
    });
    return () => subscription.remove();
  }, [closeSearch, searching, listFocused, navigation, isTabActive]);

  if (compactZ0Shell || (Z0LIVE_ENABLED && !sidebar)) return null;

  return (
    <AppBar
      title={Z0_BRAND.name}
      titleContent={
        <WorkspaceBrandTitle
          accessibilityLabel={props.accessibilityLabel}
          onOpenEnvironments={props.onOpenEnvironments}
        />
      }
      // Z0LIVE folds search into the global composer (`@` chats and files): the bar has no field.
      search={
        Z0LIVE_ENABLED
          ? undefined
          : {
              value: search.value,
              onChangeText: onSearchQueryChange,
              placeholder: search.placeholder,
              accessibilityLabel: search.accessibilityLabel,
              active: searching,
              onOpen: openSearch,
              onClose: closeSearch,
            }
      }
      menus={
        connectionState.hasConnections
          ? [
              {
                title: gt`Filter threads`,
                icon: workspaceListFilterIcon(props.filter.customized),
                items: props.filter.items,
              },
            ]
          : undefined
      }
    />
  );
}
