/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { z0Haptics } from "../gestures/z0Haptics";

interface HomeFilterButtonProps {
  readonly filterCount: number;
  readonly usesLargeControls: boolean;
  readonly primary: string;
  readonly primaryFg: string;
  readonly iconMuted: string;
  readonly onPress: () => void;
}

/** Left-slot filter toggle with an active-count badge. */
export function HomeFilterButton({
  filterCount,
  usesLargeControls,
  primary,
  primaryFg,
  iconMuted,
  onPress,
}: HomeFilterButtonProps) {
  return (
    <Pressable
      testID="home-filter-button"
      accessibilityRole="button"
      accessibilityLabel={filterCount > 0 ? `Filters (${filterCount} active)` : "Filter threads"}
      onPress={() => {
        z0Haptics.tick();
        onPress();
      }}
      style={({ pressed }) => ({
        width: 44,
        minHeight: 44,
        height: usesLargeControls ? 44 : 40,
        alignItems: "center",
        justifyContent: "center",
        marginLeft: 4,
        opacity: pressed ? 0.65 : 1,
      })}
    >
      <View
        style={{
          width: 34,
          height: 34,
          borderRadius: 17,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: filterCount > 0 ? themeColorWithAlpha(primary, 0.2) : "transparent",
          borderWidth: filterCount > 0 ? 1 : 0,
          borderColor: filterCount > 0 ? primary : "transparent",
        }}
      >
        <SymbolView
          name={
            filterCount > 0
              ? "line.3.horizontal.decrease.circle.fill"
              : "line.3.horizontal.decrease"
          }
          size={18}
          tintColor={filterCount > 0 ? primary : iconMuted}
          type="monochrome"
        />
        {filterCount > 0 ? (
          <View
            style={{
              position: "absolute",
              top: -3,
              right: -3,
              minWidth: 16,
              height: 16,
              borderRadius: 8,
              paddingHorizontal: 3,
              backgroundColor: primary,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: 10, fontWeight: "700", color: primaryFg }}>{filterCount}</Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}
