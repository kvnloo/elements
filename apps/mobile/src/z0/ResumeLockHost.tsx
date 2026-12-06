/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import {
  INITIAL_RESUME_LOCK,
  isContentCovered,
  reduceResumeLock,
  type ResumeLockState,
} from "@t3tools/z0-hermes/resume-lock";
import { useEffect, useReducer } from "react";
import { AppState, Pressable, StyleSheet, View } from "react-native";

import { authenticate, canAuthenticate } from "../../modules/z0-system-surfaces";
import { AppText as Text } from "../components/ui/AppText";
import { hermesStore } from "./hermes-store";

type Action =
  | { readonly type: "background" | "foreground"; readonly at: number }
  | { readonly type: "prompt-started" }
  | {
      readonly type: "prompt-result";
      readonly result: "success" | "cancelled" | "failed" | "unavailable";
    };

/** Covers the app after a long background, until biometric / device credential succeeds. */
export function ResumeLockHost() {
  const preference = hermesStore.useStore((s) => s.resumeLock);
  // A device without an enrolled credential never locks, so the owner cannot be shut out.
  const enabled = preference && canAuthenticate();
  const [state, dispatch] = useReducer(
    (prev: ResumeLockState, action: Action) => reduceResumeLock(prev, action, enabled),
    INITIAL_RESUME_LOCK,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the native AppState.
  useEffect(() => {
    if (!enabled) return;
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "background") dispatch({ type: "background", at: Date.now() });
      else if (next === "active") dispatch({ type: "foreground", at: Date.now() });
    });
    return () => sub.remove();
  }, [enabled]);

  const prompt = () => {
    dispatch({ type: "prompt-started" });
    void authenticate("Unlock").then((result) => dispatch({ type: "prompt-result", result }));
  };

  const covered = enabled && isContentCovered(state);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the native biometric sheet.
  useEffect(() => {
    if (covered && state.kind === "locked" && AppState.currentState === "active") {
      dispatch({ type: "prompt-started" });
      void authenticate("Unlock").then((result) => dispatch({ type: "prompt-result", result }));
    }
  }, [covered, state.kind]);

  if (!covered) return null;
  return (
    <View style={[StyleSheet.absoluteFill, styles.cover]} pointerEvents="auto">
      <Pressable onPress={prompt} accessibilityRole="button">
        <Text style={styles.label}>Locked. Tap to unlock.</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { backgroundColor: "#000", alignItems: "center", justifyContent: "center", zIndex: 9999 },
  label: { color: "#fff", fontSize: 16 },
});
