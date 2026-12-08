import { useGT } from "gt-react-native";
import type { RefObject } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";

import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { z0Haptics } from "../gestures/z0Haptics";
import { rowPressOrigin, type WindowOrigin } from "../motion/threadWindowMorph";
import { ATTACHED_BAR_ENTERING, ATTACHED_BAR_EXITING } from "./attachedBarMotion";
import type { AttachedThreadTarget } from "./attachedThreadStore";

interface AttachedTargetBarProps {
  readonly attached: AttachedThreadTarget;
  readonly flexDirection: "row" | "row-reverse";
  readonly dark: boolean;
  readonly primary: string;
  readonly primaryText: string;
  readonly barBorder: string;
  readonly iconMuted: string;
  readonly dockOriginRef: RefObject<WindowOrigin | undefined>;
  readonly onToggleAttachedPreview?: () => void;
  readonly onOpenAttached?: (target: AttachedThreadTarget, origin?: WindowOrigin) => void;
  readonly onDetachAttached?: () => void;
}

/** Row above the editor showing the thread the composer is attached to: tap previews/expands, X detaches. */
export function AttachedTargetBar({
  attached,
  flexDirection,
  dark,
  primary,
  primaryText,
  barBorder,
  iconMuted,
  dockOriginRef,
  onToggleAttachedPreview,
  onOpenAttached,
  onDetachAttached,
}: AttachedTargetBarProps) {
  const gt = useGT();
  return (
    <Animated.View
      entering={ATTACHED_BAR_ENTERING}
      exiting={ATTACHED_BAR_EXITING}
      testID="attached-composer-target-bar"
      style={{
        minHeight: 46,
        flexDirection: flexDirection,
        alignItems: "center",
        paddingHorizontal: 8,
        gap: 6,
        backgroundColor: themeColorWithAlpha(primary, dark ? 0.14 : 0.08),
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: barBorder,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          attached.previewOpen ? gt`Open full thread` : gt`Preview attached thread`
        }
        onPress={(event) => {
          z0Haptics.tick();
          if (!attached.previewOpen && onToggleAttachedPreview) {
            onToggleAttachedPreview();
          } else {
            onOpenAttached?.(
              attached,
              rowPressOrigin(event.nativeEvent, 44) ?? dockOriginRef.current,
            );
          }
        }}
        style={({ pressed }) => ({
          flex: 1,
          minWidth: 0,
          minHeight: 44,
          flexDirection: flexDirection,
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 4,
          opacity: pressed ? 0.72 : 1,
        })}
      >
        <View
          testID="attached-composer-icon"
          style={{
            width: 28,
            height: 28,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: themeColorWithAlpha(primary, 0.45),
            backgroundColor: themeColorWithAlpha(primary, dark ? 0.2 : 0.14),
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {attached.providerDriver ? (
            <ProviderIcon
              provider={attached.providerDriver}
              iconUrl={attached.providerIconUrl}
              size={15}
            />
          ) : (
            <SymbolView name="bubble.left" size={14} tintColor={primaryText} type="monochrome" />
          )}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            className="text-xs font-t3-semibold text-foreground"
          >
            {attached.title}
          </Text>
          <Text
            numberOfLines={1}
            className="text-[10px] font-t3-medium"
            style={{ color: primaryText }}
          >
            {attached.previewOpen ? gt`Attached · tap to expand` : gt`Attached · tap to preview`}
          </Text>
        </View>
        <SymbolView
          name={attached.previewOpen ? "arrow.up.left.and.arrow.down.right" : "eye"}
          size={13}
          tintColor={primaryText}
          type="monochrome"
        />
      </Pressable>
      <Pressable
        testID="attached-composer-detach"
        accessibilityRole="button"
        accessibilityLabel={gt`Detach from thread`}
        onPress={() => {
          z0Haptics.tick();
          onDetachAttached?.();
        }}
        style={({ pressed }) => ({
          width: 44,
          height: 44,
          alignItems: "center",
          justifyContent: "center",
          opacity: pressed ? 0.68 : 1,
        })}
      >
        <SymbolView name="xmark" size={14} tintColor={iconMuted} type="monochrome" />
      </Pressable>
    </Animated.View>
  );
}
