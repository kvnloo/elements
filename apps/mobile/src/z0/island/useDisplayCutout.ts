import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { readDisplayCutout } from "../../../modules/z0-system-surfaces";
import { resolveIslandCutoutGeometry, type IslandCutoutGeometry } from "./islandGeometry";

export function useDisplayCutout(hasLiveWing = false): IslandCutoutGeometry {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  return resolveIslandCutoutGeometry({
    reading: readDisplayCutout(),
    safeTopInset: insets.top,
    windowWidth: width,
    hasLiveWing,
  });
}
