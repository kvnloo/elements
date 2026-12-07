/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { useRef, useState, type ComponentRef, type ReactNode } from "react";
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutRectangle,
} from "react-native";

import { z0Haptics } from "../gestures/z0Haptics";
import { GLASS_MODES, glassSurfaceStyle, useGlassColorMode } from "./glassV2";

export interface Z0GlassPopoverItem {
  readonly id: string;
  readonly title: string;
  readonly checked?: boolean;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
}

const MENU_WIDTH = 188;
const ROW_HEIGHT = 48;
const TAIL = 10;
const GAP = 8;
const EDGE = 12;

/** Pure placement: opens above the trigger when it sits in the lower half, else below. */
export function placePopover(
  anchor: LayoutRectangle,
  window: { readonly width: number; readonly height: number },
  itemCount: number,
): { left: number; top: number; above: boolean; tailLeft: number; height: number } {
  const height = itemCount * ROW_HEIGHT + 8;
  const above = anchor.y + anchor.height / 2 > window.height / 2;
  const centerX = anchor.x + anchor.width / 2;
  const left = Math.min(Math.max(centerX - MENU_WIDTH / 2, EDGE), window.width - MENU_WIDTH - EDGE);
  const top = above ? anchor.y - GAP - TAIL - height : anchor.y + anchor.height + GAP + TAIL;
  const tailLeft = Math.min(Math.max(centerX - left - TAIL, 16), MENU_WIDTH - 16 - TAIL * 2);
  return { left, top, above, tailLeft, height };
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
}) {
  const mode = useGlassColorMode();
  const tokens = GLASS_MODES[mode];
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
  const placed = anchor ? placePopover(anchor, window, props.items.length) : null;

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
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="Dismiss" />
        {placed ? (
          <View
            pointerEvents="box-none"
            style={{ position: "absolute", left: placed.left, top: placed.top, width: MENU_WIDTH }}
          >
            <View
              accessibilityViewIsModal
              style={[
                styles.card,
                glassSurfaceStyle(mode),
                { height: placed.height, width: MENU_WIDTH },
              ]}
            >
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
                    item.checked && { backgroundColor: `${tokens.accent}26` },
                    pressed && { backgroundColor: `${tokens.accent}40` },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.label,
                      { color: item.destructive ? "#ff8a80" : tokens.ink },
                      item.checked && { color: tokens.accentText, fontWeight: "700" },
                    ]}
                  >
                    {item.title}
                  </Text>
                  {item.checked ? (
                    <Text style={{ color: tokens.accentText, fontSize: 16 }}>✓</Text>
                  ) : null}
                </Pressable>
              ))}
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
  tail: { position: "absolute", width: TAIL * 2, height: TAIL * 2, transform: [{ rotate: "45deg" }] },
});
