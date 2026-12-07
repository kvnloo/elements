/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated surface; English-only. */
import { useState } from "react";
import { PanResponder, Pressable, StyleSheet, Text, View } from "react-native";

import { Z0InkView } from "../../../modules/z0-ink";
import { turboLane } from "../turboLane";
import { padStore } from "./padStore";

/** Drags move the shared pointer by the finger's delta; a release that barely moved is a tap. */
function createTrackpad() {
  let last = { x: 0, y: 0 };
  return PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      last = { x: 0, y: 0 };
    },
    onPanResponderMove: (_event, gesture) => {
      const dx = gesture.dx - last.x;
      const dy = gesture.dy - last.y;
      last = { x: gesture.dx, y: gesture.dy };
      padStore.set((state) => ({ ...state, x: state.x + dx, y: state.y + dy }));
    },
    onPanResponderRelease: (_event, gesture) => {
      if (Math.abs(gesture.dx) < 4 && Math.abs(gesture.dy) < 4)
        padStore.set((state) => ({ ...state, taps: state.taps + 1 }));
    },
  });
}

/**
 * Root of Z0MiniAppActivity (bubble, adjacent window or DeX/freeform window). It mounts outside
 * the app's navigation, theme and i18n providers, so it uses plain React Native views only.
 * Trackpad drags, taps and S-Pen strokes land in padStore, which the main window reads.
 */
export function Z0MiniApp() {
  const turbo = turboLane.useStore((on) => on);
  const pad = padStore.useStore((state) => state);
  const [trackpad] = useState(createTrackpad);

  return (
    <View style={styles.root}>
      <Text style={styles.title}>z0 mini app</Text>
      <Pressable
        accessibilityRole="switch"
        accessibilityState={{ checked: turbo }}
        onPress={() => turboLane.set((on) => !on)}
        style={[styles.button, turbo && styles.buttonOn]}
      >
        <Text style={styles.text}>{`Mini turbo: ${turbo ? "on" : "off"}`}</Text>
      </Pressable>
      <View
        accessibilityLabel={`Trackpad, pointer ${Math.round(pad.x)}, ${Math.round(pad.y)}, taps ${pad.taps}`}
        style={styles.pad}
        {...trackpad.panHandlers}
      >
        <Text style={styles.hint}>Trackpad: drag to move, tap to click</Text>
      </View>
      <View style={styles.pad}>
        <Text style={styles.hint}>{`S-Pen ink pad: ${pad.strokes} strokes`}</Text>
        <Z0InkView
          style={StyleSheet.absoluteFill}
          onStroke={() => padStore.set((state) => ({ ...state, strokes: state.strokes + 1 }))}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0e1113", padding: 16, gap: 12 },
  title: { color: "#f2f4f5", fontSize: 18, fontWeight: "700" },
  text: { color: "#f2f4f5", fontSize: 15 },
  hint: { color: "#9aa4ab", fontSize: 13 },
  button: {
    minHeight: 48,
    justifyContent: "center",
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#3a4349",
  },
  buttonOn: { backgroundColor: "#1f4d3a", borderColor: "#3fbf8a" },
  pad: {
    flex: 1,
    minHeight: 96,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#3a4349",
  },
});
