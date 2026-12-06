import { StackActions, useFocusEffect, useNavigation } from "@react-navigation/native";
import { use, useCallback } from "react";
import { BackHandler, Keyboard, Platform } from "react-native";
import { returnToAndroidWorkspaceList } from "../../../lib/android-workspace-navigation";
import { ThreadWindowCloseContext } from "../../../z0/motion/threadWindowMorph";

export function useWorkspaceBackNavigation() {
  const navigation = useNavigation();
  const closeWindow = use(ThreadWindowCloseContext);
  return () => {
    const performBack = () => {
      if (Platform.OS === "android") returnToAndroidWorkspaceList(navigation);
      else if (navigation.canGoBack()) navigation.goBack();
      else navigation.dispatch(StackActions.replace("Home"));
    };
    if (closeWindow) closeWindow(performBack);
    else performBack();
  };
}

export function useAndroidWorkspaceBack() {
  const goBack = useWorkspaceBackNavigation();
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android") return;
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        if (Keyboard.isVisible()) Keyboard.dismiss();
        else goBack();
        return true;
      });
      return () => subscription.remove();
    }, [goBack]),
  );
  return goBack;
}
