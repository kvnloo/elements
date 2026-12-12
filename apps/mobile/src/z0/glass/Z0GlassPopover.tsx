/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutRectangle,
} from "react-native";

import { useZ0Handedness } from "../gestures/useZ0Handedness";
import { z0Haptics } from "../gestures/z0Haptics";
import { overlaySurfaceStyle, useOverlayTokens } from "./themedOverlay";
import {
  placePopover,
  POPOVER_ROW_HEIGHT as ROW_HEIGHT,
  POPOVER_TAIL as TAIL,
} from "./popoverPlacement";

export { placePopover } from "./popoverPlacement";

/** Dim backdrop behind the menu; the same scrim `Z0ThreadPreviewOverlay` lays under its window. */
export const POPOVER_SCRIM = "rgba(0,0,0,0.42)";

export interface Z0GlassPopoverItem {
  readonly id: string;
  readonly title: string;
  readonly checked?: boolean;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
}

/**
 * Fork-owned glass menu: deep tinted ink, accent rim, tail pointing at the trigger. Replaces the
 * native Material menu, which rendered as a flat grey box with no rim (Kevin 28448).
 */
export function Z0GlassPopover(props: {
  readonly title: string;
  readonly items: ReadonlyArray<Z0GlassPopoverItem>;
  readonly onSelect: (id: string) => void;
  readonly children: ReactNode;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
  readonly width?: number;
  /** Opens once on mount; the EXPO_PUBLIC_SHOWCASE harness captures the popover without a tap. */
  readonly autoOpen?: boolean;
}) {
  const tokens = useOverlayTokens();
  const handed = useZ0Handedness();
  const window = useWindowDimensions();
  const triggerRef = useRef<ComponentRef<typeof Pressable>>(null);
  const [anchor, setAnchor] = useState<LayoutRectangle | null>(null);

  const open = () => {
    z0Haptics.tick();
    triggerRef.current?.measureInWindow((x, y, width, height) => {
      setAnchor({ x, y, width, height });
    });
  };
  const close = () => setAnchor(null);
  const { autoOpen } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the trigger after layout so the showcase popover can open without a tap
  useEffect(() => {
    if (!autoOpen) return;
    const timer = setTimeout(() => {
      triggerRef.current?.measureInWindow((x, y, width, height) => {
        setAnchor({ x, y, width, height });
      });
    }, 400);
    return () => clearTimeout(timer);
  }, [autoOpen]);
  const placed = anchor
    ? placePopover(anchor, window, props.items.length, {
        width: props.width,
        thumbSide: handed.side,
      })
    : null;

  return (
    <>
      <Pressable
        ref={triggerRef}
        collapsable={false}
        testID={props.testID}
        accessibilityRole="button"
        accessibilityLabel={props.accessibilityLabel ?? props.title}
        onPress={open}
      >
        {props.children}
      </Pressable>
      <Modal transparent visible={placed !== null} animationType="fade" onRequestClose={close}>
        <Pressable
          style={[StyleSheet.absoluteFill, { backgroundColor: POPOVER_SCRIM }]}
          onPress={close}
          accessibilityLabel="Dismiss"
        />
        {placed ? (
          <View
            pointerEvents="box-none"
            style={{
              position: "absolute",
              left: placed.left,
              top: placed.top,
              width: placed.width,
            }}
          >
            <View
              accessibilityViewIsModal
              style={[
                styles.card,
                overlaySurfaceStyle(tokens),
                { height: placed.height, width: placed.width },
              ]}
            >
              <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
                {props.items.map((item) => (
                  <Pressable
                    key={item.id}
                    accessibilityRole="menuitem"
                    accessibilityLabel={item.title}
                    accessibilityState={{ checked: item.checked, disabled: item.disabled }}
                    disabled={item.disabled}
                    onPress={() => {
                      close();
                      props.onSelect(item.id);
                    }}
                    style={({ pressed }) => [
                      styles.row,
                      { flexDirection: handed.layout.flexDirection },
                      item.disabled && { opacity: 0.45 },
                      item.checked && { backgroundColor: `${tokens.accent}26` },
                      pressed && { backgroundColor: `${tokens.accent}40` },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.label,
                        { color: item.destructive ? tokens.danger : tokens.ink },
                        item.checked && { fontWeight: "700" },
                      ]}
                    >
                      {item.title}
                    </Text>
                    {item.checked ? (
                      <Text style={{ color: tokens.ink, fontSize: 16 }}>✓</Text>
                    ) : null}
                  </Pressable>
                ))}
              </ScrollView>
            </View>
            <View
              pointerEvents="none"
              style={[
                styles.tail,
                {
                  left: placed.tailLeft,
                  backgroundColor: tokens.tint,
                  borderColor: `${tokens.rimA}8c`,
                },
                placed.above
                  ? { bottom: -TAIL / 2 - 1, borderRightWidth: 1, borderBottomWidth: 1 }
                  : { top: -TAIL / 2 - 1, borderLeftWidth: 1, borderTopWidth: 1 },
              ]}
            />
          </View>
        ) : null}
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 18, paddingVertical: 4, overflow: "hidden" },
  row: {
    height: ROW_HEIGHT,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: 14,
    marginHorizontal: 4,
  },
  label: { fontSize: 15, fontWeight: "500", flexShrink: 1 },
  tail: {
    position: "absolute",
    width: TAIL * 2,
    height: TAIL * 2,
    transform: [{ rotate: "45deg" }],
  },
});
