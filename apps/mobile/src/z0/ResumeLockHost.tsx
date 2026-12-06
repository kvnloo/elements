/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import {
  INITIAL_RESUME_LOCK,
  isContentCovered,
  reduceResumeLock,
  type ResumeLockEvent,
  type ResumeLockState,
} from "@t3tools/z0-hermes/resume-lock";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Pressable, StyleSheet, View } from "react-native";

import { authenticate, canAuthenticate } from "../../modules/z0-system-surfaces";
import { AppText as Text } from "../components/ui/AppText";
import { hermesStore } from "./hermes-store";

/**
 * Covers the app with an opaque lock after it has been backgrounded past the grace period and asks
 * for biometric / device credential. Mounted only for owners who turned the lock on; content stays
 * mounted underneath so resuming keeps scroll position and drafts.
 */
export function ResumeLockHost() {
  const enabledPref = hermesStore.useStore((s) => s.resumeLock);
  const [enabled, setEnabled] = useState(false);
  const [state, setState] = useState<ResumeLockState>(INITIAL_RESUME_LOCK);
  const stateRef = useRef(state);
  stateRef.current = state;

  // Re-checked whenever the preference flips: a device with no enrolled credential must not lock.
  useEffect(() => {
    setEnabled(enabledPref && canAuthenticate());
  }, [enabledPref]);

  const dispatch = useCallback(
    (event: ResumeLockEvent) => {
      setState((prev) => reduceResumeLock(prev, event, enabled));
    },
    [enabled],
  );

  const prompt = useCallback(async () => {
    if (stateRef.current.kind !== "locked") return;
    dispatch({ type: "prompt-started" });
    dispatch({ type: "prompt-result", result: await authenticate("Unlock") });
  }, [dispatch]);

  useEffect(() => {
    if (!enabled) return;
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "background") dispatch({ type: "background", at: Date.now() });
      else if (next === "active") dispatch({ type: "foreground", at: Date.now() });
    });
    return () => sub.remove();
  }, [enabled, dispatch]);

  const covered = enabled && isContentCovered(state);
  useEffect(() => {
    if (covered && state.kind === "locked" && AppState.currentState === "active") void prompt();
  }, [covered, state.kind, prompt]);

  if (!covered) return null;
  return (
    <View style={[StyleSheet.absoluteFill, styles.cover]} pointerEvents="auto">
      <Pressable onPress={() => void prompt()} accessibilityRole="button">
        <Text style={styles.label}>Locked — tap to unlock</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { backgroundColor: "#000", alignItems: "center", justifyContent: "center", zIndex: 9999 },
  label: { color: "#fff", fontSize: 16 },
});
