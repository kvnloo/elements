import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import Animated, { FadeInDown, FadeOut } from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { dismissReceipt, useSwipeReceipt } from "./swipeReceipt";

/** The 5s undo / re-time receipt, docked directly above the composer. */
export function SwipeReceiptBar() {
  const gt = useGT();
  const receipt = useSwipeReceipt();
  if (receipt === null) return null;
  const run = (action: () => void) => {
    dismissReceipt();
    action();
  };
  return (
    <Animated.View
      key={receipt.id}
      entering={FadeInDown.duration(120)}
      exiting={FadeOut.duration(120)}
      testID="z0-swipe-receipt"
      accessibilityLiveRegion="polite"
      style={{
        alignItems: "center",
        backgroundColor: "rgba(12, 13, 11, 0.874)",
        borderColor: "rgba(236, 232, 223, 0.16)",
        borderRadius: 18,
        borderWidth: 1,
        flexDirection: "row",
        gap: 10,
        marginBottom: 8,
        marginHorizontal: 12,
        minHeight: 40,
        paddingHorizontal: 14,
      }}
    >
      <Text className="text-sm font-t3-medium text-foreground">{receipt.text}</Text>
      <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
        {receipt.retimes.map((choice) => (
          <Pressable
            key={choice.id}
            accessibilityRole="button"
            accessibilityLabel={choice.label}
            hitSlop={6}
            onPress={() => run(choice.apply)}
            style={{ paddingHorizontal: 6, paddingVertical: 8 }}
          >
            <Text className="text-sm text-foreground-muted">{choice.label}</Text>
          </Pressable>
        ))}
      </View>
      {receipt.undo ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Undo`}
          hitSlop={8}
          onPress={() => {
            const { undo } = receipt;
            if (undo) run(undo);
          }}
          style={{ paddingHorizontal: 6, paddingVertical: 8 }}
        >
          <Text className="text-sm font-t3-medium" style={{ color: "rgb(230, 210, 178)" }}>
            {gt`Undo`}
          </Text>
        </Pressable>
      ) : null}
    </Animated.View>
  );
}
