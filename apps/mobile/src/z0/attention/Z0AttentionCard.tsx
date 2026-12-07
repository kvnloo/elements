/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import {
  attentionClaims,
  attentionProgress,
  commitAttention,
  nextAttentionArm,
  type AttentionArm,
} from "@t3tools/z0-gestures/attention-swipe";
import { useState } from "react";
import { AccessibilityInfo, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { useResolveClassNames } from "uniwind";

import { AppText as Text } from "../../components/ui/AppText";
import { PullRequestDiffStats } from "../../features/pull-requests/PullRequestPresentation";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useReduceMotionEnabled } from "../../lib/appState";
import { colorWithAlphaHex } from "../glass/windowGlass";
import { z0Haptics } from "../gestures/z0Haptics";
import { criticalProgress } from "../nav/pagerMotion";
import type { AttentionSummary } from "./attentionModel";

const RETURN_MS = 160;
const FAIL_OFFSET_X: [number, number] = [-10, 1e5];

export interface Z0AttentionCardProps {
  readonly summary: AttentionSummary;
  readonly canApprove: boolean;
  readonly canCast: boolean;
  /** Resolves to a short receipt, or null to say nothing (a cancelled prompt). */
  readonly onApprove: () => Promise<string | null>;
  readonly onCast: () => Promise<string>;
}

function colorString(resolved: unknown, fallback: string): string {
  return typeof resolved === "string" && resolved.length > 0 ? resolved : fallback;
}

function checksLabel(checks: AttentionSummary["pullRequest"]): string | null {
  switch (checks?.checks) {
    case "passing":
      return "CI green";
    case "failing":
      return "CI red";
    case "pending":
      return "CI running";
    default:
      return null;
  }
}

/**
 * The one glanceable decision card above the composer: approval banner, PR state, CI badge and
 * diff size. Swipe right approves behind a fingerprint; swipe up casts the thread to Ripple.
 */
export function Z0AttentionCard(props: Z0AttentionCardProps) {
  const reducedMotion = useReduceMotionEnabled();
  const { themeVariables } = useAppearancePreferences();
  const foreground = themeVariables["--color-foreground"];
  const muted = themeVariables["--color-foreground-muted"];
  const primary = themeVariables["--color-primary"];
  const warning = colorString(useResolveClassNames("text-warning-foreground").color, primary);
  const danger = colorString(useResolveClassNames("text-danger-foreground").color, warning);
  const success = colorString(useResolveClassNames("text-adaptive-emerald-600-400").color, primary);
  const card = themeVariables["--color-card"];
  const border = themeVariables["--color-border"];
  const [receipt, setReceipt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { summary } = props;
  const pr = summary.pullRequest;
  const accent =
    summary.tone === "decide"
      ? warning
      : summary.tone === "broken"
        ? danger
        : summary.tone === "waiting"
          ? primary
          : success;
  const canApprove = props.canApprove && !busy;
  const canCast = props.canCast && !busy;

  const run = (action: AttentionArm) => {
    if (action === "none" || busy) return;
    setBusy(true);
    const task = action === "approve" ? props.onApprove() : props.onCast();
    void task
      .catch(() => "Something went wrong")
      .then((text) => {
        setBusy(false);
        setReceipt(text);
        if (text === null) return;
        if (text === "Approved" || text === "Cast to Ripple") z0Haptics.confirm(reducedMotion);
        else z0Haptics.softError(reducedMotion);
        AccessibilityInfo.announceForAccessibility(text);
      });
  };
  const armHaptic = () => z0Haptics.detent(reducedMotion);

  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const armed = useSharedValue<AttentionArm>("none");
  const blocked = useSharedValue(false);

  const pan = usePanGesture({
    enabled: canApprove || canCast,
    activeOffsetX: [-1e5, 14],
    activeOffsetY: [-14, 1e5],
    failOffsetX: FAIL_OFFSET_X,
    onBegin: (event) => {
      blocked.set(!attentionClaims(event.absoluteX));
    },
    onUpdate: (event) => {
      if (blocked.get()) return;
      const previous = armed.get();
      const next = nextAttentionArm(
        previous,
        event.translationX,
        event.translationY,
        canApprove,
        canCast,
      );
      if (next !== previous) {
        armed.set(next);
        if (next !== "none") runOnJS(armHaptic)();
      }
      x.set(canApprove ? Math.max(0, Math.min(event.translationX, 180)) : 0);
      y.set(canCast ? Math.min(0, Math.max(event.translationY, -140)) : 0);
    },
    onDeactivate: (event) => {
      const action =
        blocked.get() || event.canceled
          ? "none"
          : commitAttention(
              armed.get(),
              event.translationX,
              event.translationY,
              event.velocityX,
              event.velocityY,
              canApprove,
              canCast,
            );
      armed.set("none");
      x.set(withTiming(0, { duration: RETURN_MS, easing: criticalProgress }));
      y.set(withTiming(0, { duration: RETURN_MS, easing: criticalProgress }));
      if (action !== "none") runOnJS(run)(action);
    },
  });

  const moving = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }, { translateY: y.get() }],
  }));
  const approveHint = useAnimatedStyle(() => ({
    opacity: attentionProgress(x.get(), 0).approve,
  }));
  const castHint = useAnimatedStyle(() => ({ opacity: attentionProgress(0, y.get()).cast }));

  const checks = checksLabel(pr);
  const hint = busy
    ? "Working…"
    : (receipt ??
      [canApprove ? "Swipe right to approve" : null, canCast ? "Swipe up to cast" : null]
        .filter(Boolean)
        .join(" · "));

  return (
    <View testID="z0-attention-card">
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          inset: 0,
          borderRadius: 18,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 18,
        }}
      >
        <Animated.View style={approveHint}>
          <SymbolView
            name="person.fill.checkmark"
            size={22}
            tintColor={success}
            type="monochrome"
          />
        </Animated.View>
        <Animated.View style={castHint}>
          <SymbolView name="desktopcomputer" size={22} tintColor={primary} type="monochrome" />
        </Animated.View>
      </View>
      <GestureDetector gesture={pan}>
        <Animated.View
          accessible
          accessibilityRole="summary"
          accessibilityLabel={[summary.headline, pr?.title, checks].filter(Boolean).join(". ")}
          accessibilityActions={[
            ...(canApprove ? [{ name: "approve", label: "Approve with fingerprint" }] : []),
            ...(canCast ? [{ name: "cast", label: "Cast to Ripple" }] : []),
          ]}
          onAccessibilityAction={(event) => {
            const name = event.nativeEvent.actionName;
            if (name === "approve" || name === "cast") run(name);
          }}
          style={[
            {
              borderRadius: 18,
              borderWidth: 1,
              borderColor: colorWithAlphaHex(accent, 0.45),
              backgroundColor: card,
              paddingHorizontal: 14,
              paddingVertical: 10,
              gap: 6,
            },
            moving,
          ]}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: accent }} />
            <Text
              numberOfLines={1}
              style={{ flex: 1, color: foreground, fontSize: 15, fontWeight: "700" }}
            >
              {summary.headline}
            </Text>
            {summary.approvals > 0 ? (
              <SymbolView
                name="exclamationmark.shield"
                size={16}
                tintColor={warning}
                type="monochrome"
              />
            ) : null}
          </View>
          {pr ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {pr.isDraft ? <Badge text="Draft" color={muted} border={border} /> : null}
              {pr.review === "approved" ? (
                <Badge text="Reviewed" color={success} border={border} />
              ) : null}
              <Text numberOfLines={1} style={{ flex: 1, color: muted, fontSize: 12 }}>
                {pr.title}
              </Text>
              {pr.diff ? (
                <PullRequestDiffStats additions={pr.diff.additions} deletions={pr.diff.deletions} />
              ) : null}
              {pr.diff?.files != null ? (
                <Text style={{ color: muted, fontSize: 12 }}>{`${pr.diff.files} files`}</Text>
              ) : null}
            </View>
          ) : null}
          {hint ? (
            <Text numberOfLines={1} style={{ color: muted, fontSize: 11 }}>
              {hint}
            </Text>
          ) : null}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

function Badge(props: { readonly text: string; readonly color: string; readonly border: string }) {
  return (
    <View
      style={{
        borderRadius: 8,
        borderWidth: 1,
        borderColor: props.border,
        paddingHorizontal: 6,
        paddingVertical: 1,
      }}
    >
      <Text style={{ color: props.color, fontSize: 11, fontWeight: "600" }}>{props.text}</Text>
    </View>
  );
}
