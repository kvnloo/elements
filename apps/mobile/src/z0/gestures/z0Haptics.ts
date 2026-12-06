/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import * as Haptics from "expo-haptics";
import { Platform } from "react-native";

export const z0Haptics = {
  tick(reducedMotion = false): void {
    if (reducedMotion || Platform.OS === "web") return;
    void Haptics.selectionAsync().catch(() => {});
  },
  detent(reducedMotion = false): void {
    if (reducedMotion || Platform.OS === "web") return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  },
  confirm(reducedMotion = false): void {
    if (reducedMotion || Platform.OS === "web") return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  },
  softError(reducedMotion = false): void {
    if (reducedMotion || Platform.OS === "web") return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
  },
} as const;
