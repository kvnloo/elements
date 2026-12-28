import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  ProjectId,
  ThreadId,
  ThreadIntelHealthSignal,
  ThreadIntelLens,
  ThreadIntelTopicInsightsResult,
  ThreadIntelTopicThread,
} from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useHardwareBack } from "../../lib/backHandler";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeVariable,
} from "../../lib/mobileTheme";
import { MOBILE_TYPOGRAPHY } from "../../lib/typography";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOverlayTokens } from "../glass/themedOverlay";
import { z0Haptics } from "../gestures/z0Haptics";
import { SPARK_GOLD_DARK, SPARK_GOLD_LIGHT } from "../sparks/sparksHelpers";
import {
  buildMobileFilteredBrief,
  closeMobileTopicInsights,
  shouldAutoStartMobileTopicInsights,
  useMobileThreadIntelStore,
} from "./mobileThreadIntelStore";

type MobilePmTab = "priorities" | "diamonds" | "consolidate" | "threads";

const LENSES: ReadonlyArray<{ readonly id: ThreadIntelLens; readonly label: string }> = [
  { id: "pm_overview", label: msg("Overview") },
  { id: "diamonds", label: msg("Diamonds") },
  { id: "consolidate", label: msg("Consolidate") },
  { id: "reprioritize", label: msg("Prioritize") },
];

/** Theme token each health signal reads its colour from (never a local palette). */
const HEALTH_META: Readonly<
  Record<ThreadIntelHealthSignal, { readonly label: string; readonly token: MobileThemeVariable }>
> = {
  on_track: { label: msg("On Track"), token: "--color-primary-text" },
  ready_to_consolidate: { label: msg("Ready to Merge"), token: "--color-update-foreground" },
  fragmented: { label: msg("Fragmented"), token: "--color-warning-foreground" },
  stalled: { label: msg("Needs Unblocking"), token: "--color-danger-foreground" },
};

const TIER_TOKEN: Readonly<Record<string, MobileThemeVariable>> = {
  P0: "--color-danger-foreground",
  P1: "--color-warning-foreground",
};
const TIER_TOKEN_DEFAULT: MobileThemeVariable = "--color-update-foreground";

export interface Z0TopicInsightsSheetProps {
  readonly fallbackEnvironmentId: EnvironmentId | null;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  readonly onPinThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  readonly onSettleThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  readonly onLaunchPromptThread: (input: {
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId | null;
    readonly prompt: string;
    readonly title: string;
  }) => void;
}

/**
 * Full Plane-C opaque Topic PM & Diamonds Studio sheet for mobile.
 * Lets the user pull every thread on a topic, manipulate context checkboxes, pin P0s, settle
 * duplicates, surface diamonds in the rough, and launch consolidated threads in 1 tap.
 */
export function Z0TopicInsightsSheet(props: Z0TopicInsightsSheetProps) {
  const store = useMobileThreadIntelStore();
  if (!store.topicSheetOpen) return null;
  return (
    <Z0TopicInsightsSheetInner
      key={store.topicRequest?.requestNonce ?? 0}
      {...props}
      request={store.topicRequest}
    />
  );
}

function Z0TopicInsightsSheetInner(
  props: Z0TopicInsightsSheetProps & {
    readonly request: import("./mobileThreadIntelStore").MobileTopicInsightsRequest | null;
  },
) {
  const insets = useSafeAreaInsets();
  const request = props.request;
  const environmentId = request?.environmentId ?? props.fallbackEnvironmentId;
  const gt = useGT();
  const messages = useMessages();
  const canRunInsights = useAtomValue(
    serverEnvironment.threadIntelTopicInsights.permissionAtom(environmentId ?? null),
  );
  const runInsights = useAtomCommand(serverEnvironment.threadIntelTopicInsights, {
    reportFailure: false,
  });
  const synthesizeFailedMessage = gt`Could not synthesize topic.`;
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();

  const initialLens = request?.lens ?? "pm_overview";
  const initialTopic = request?.topic ?? "";
  const [topic, setTopic] = useState(initialTopic);
  const [lens, setLens] = useState<ThreadIntelLens>(initialLens);
  const [includeSettled, setIncludeSettled] = useState(true);
  const [activeTab, setActiveTab] = useState<MobilePmTab>(
    initialLens === "diamonds"
      ? "diamonds"
      : initialLens === "consolidate"
        ? "consolidate"
        : "priorities",
  );
  const canAutoStart = shouldAutoStartMobileTopicInsights({
    topic: initialTopic,
    environmentId,
    canRunInsights,
  });
  const [loading, setLoading] = useState(canAutoStart);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ThreadIntelTopicInsightsResult | null>(null);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [excludedIds, setExcludedIds] = useState<ReadonlySet<string>>(new Set());
  const seqRef = useRef(0);
  const autoStartedRef = useRef(false);

  useHardwareBack(true, () => {
    closeMobileTopicInsights();
    return true;
  });

  const execute = async (opts: {
    readonly topicText: string;
    readonly nextLens: ThreadIntelLens;
    readonly nextSettled: boolean;
    readonly includeThreadIds?: ReadonlyArray<ThreadId> | undefined;
    readonly excludeThreadIds?: ReadonlyArray<ThreadId> | undefined;
  }) => {
    const clean = opts.topicText.trim();
    if (!environmentId || !canRunInsights || clean.length < 2) return;
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    const outcome = await runInsights({
      environmentId,
      input: {
        topic: clean,
        lens: opts.nextLens,
        includeSettled: opts.nextSettled,
        ...(request?.projectIds && request.projectIds.length > 0
          ? { projectIds: [...request.projectIds] }
          : {}),
        ...(opts.includeThreadIds && opts.includeThreadIds.length > 0
          ? { includeThreadIds: [...opts.includeThreadIds] }
          : {}),
        ...(opts.excludeThreadIds && opts.excludeThreadIds.length > 0
          ? { excludeThreadIds: [...opts.excludeThreadIds] }
          : {}),
      },
    });
    if (seq !== seqRef.current) return;
    setLoading(false);
    if (outcome._tag === "Failure") {
      if (!isAtomCommandInterrupted(outcome)) {
        const failure = squashAtomCommandFailure(outcome);
        setError(
          failure instanceof Error
            ? failure.message
            : typeof failure === "object" && failure !== null && "message" in failure
              ? String((failure as { message: unknown }).message)
              : synthesizeFailedMessage,
        );
      }
      return;
    }
    setResult(outcome.value);
    setSelectedIds(new Set(outcome.value.threads.map((t) => t.threadId)));
    if (opts.nextLens === "diamonds") setActiveTab("diamonds");
    else if (opts.nextLens === "consolidate") setActiveTab("consolidate");
    else setActiveTab("priorities");
  };

  const runInitialAnalysis = useEffectEvent(() => {
    if (seqRef.current > 0) return;
    if (topic.trim().length < 2 || !environmentId || !canRunInsights) {
      setLoading(false);
      return;
    }
    void execute({
      topicText: topic,
      nextLens: lens,
      nextSettled: includeSettled,
      includeThreadIds: request?.includeThreadIds,
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- launches initial topic analysis RPC once permission and environment are ready, and clears eager loading if permission revokes before start
  useEffect(() => {
    if (!canAutoStart) {
      if (seqRef.current === 0) {
        setLoading(false);
      }
      return;
    }
    if (autoStartedRef.current || seqRef.current > 0) {
      return;
    }
    let cancelled = false;
    let started = false;
    autoStartedRef.current = true;
    queueMicrotask(() => {
      if (cancelled || seqRef.current > 0) return;
      started = true;
      runInitialAnalysis();
    });
    return () => {
      cancelled = true;
      if (!started && seqRef.current === 0) {
        autoStartedRef.current = false;
      }
    };
  }, [canAutoStart]);

  const threadById = new Map<string, ThreadIntelTopicThread>(
    (result?.threads ?? []).map((t) => [t.threadId, t]),
  );

  const dark = themeAppearance === "dark";
  const overlay = useOverlayTokens();
  const sheetBg = overlay.tint;
  const cardBg = flattenThemeColor(theme["--color-secondary"], sheetBg);
  const border = overlay.rimA;
  const fg = overlay.ink;
  const muted = themeColorWithContrast(theme["--color-foreground-muted"], sheetBg, 3.2);
  const primary = overlay.accent;
  const primaryFg = overlay.onAccent;
  const dangerFg = overlay.danger;
  const toneColor = (token: MobileThemeVariable) =>
    themeColorWithContrast(theme[token], sheetBg, 4.5);
  const gold = dark ? SPARK_GOLD_DARK : SPARK_GOLD_LIGHT;

  const selectedCount = selectedIds.size;
  const totalCount = result?.threads.length ?? 0;
  const hasContextEdits = totalCount > 0 && selectedCount < totalCount;

  const toggleThread = (threadId: string) => {
    z0Haptics.tick();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(threadId)) next.delete(threadId);
      else next.add(threadId);
      return next;
    });
  };

  const handleResynthesize = () => {
    if (!result) return;
    z0Haptics.tick();
    const nextExcluded = new Set(excludedIds);
    for (const t of result.threads) {
      if (!selectedIds.has(t.threadId)) nextExcluded.add(t.threadId);
    }
    setExcludedIds(nextExcluded);
    const keepIds = result.threads
      .filter((t) => selectedIds.has(t.threadId))
      .map((t) => t.threadId);
    void execute({
      topicText: topic,
      nextLens: lens,
      nextSettled: includeSettled,
      includeThreadIds: keepIds,
      excludeThreadIds: [...nextExcluded] as ThreadId[],
    });
  };

  const firstProjectId = (ids: ReadonlyArray<ThreadId>): ProjectId | null => {
    for (const id of ids) {
      const found = threadById.get(id);
      if (found) return found.projectId;
    }
    return result?.threads[0]?.projectId ?? null;
  };

  const launchPrompt = (prompt: string, title: string, ids: ReadonlyArray<ThreadId>) => {
    if (!environmentId) return;
    z0Haptics.tick();
    closeMobileTopicInsights();
    props.onLaunchPromptThread({
      environmentId,
      projectId: firstProjectId(ids),
      prompt,
      title,
    });
  };

  const openThread = (threadId: ThreadId) => {
    if (!environmentId) return;
    z0Haptics.tick();
    closeMobileTopicInsights();
    props.onOpenThread(environmentId, threadId);
  };

  const settleMany = (ids: ReadonlyArray<ThreadId>) => {
    if (!environmentId) return;
    z0Haptics.tick();
    for (const id of ids) props.onSettleThread(environmentId, id);
  };

  const pinMany = (ids: ReadonlyArray<ThreadId>) => {
    if (!environmentId) return;
    z0Haptics.tick();
    for (const id of ids) props.onPinThread(environmentId, id);
  };

  return (
    <OverlayPortal>
      <View
        testID="z0-topic-insights-sheet"
        collapsable={false}
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          justifyContent: "flex-end",
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Close Topic PM studio`}
          onPress={closeMobileTopicInsights}
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: overlay.scrim,
          }}
        />
        <View
          accessibilityViewIsModal
          style={{
            backgroundColor: sheetBg,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            borderTopWidth: 1,
            borderLeftWidth: 1,
            borderRightWidth: 1,
            borderColor: border,
            height: "90%",
            paddingTop: 10,
            paddingBottom: Math.max(insets.bottom, 12),
          }}
        >
          {/* Grabber + Title */}
          <View style={{ alignItems: "center", paddingBottom: 8 }}>
            <View
              style={{
                width: 40,
                minHeight: 4,
                borderRadius: 2,
                backgroundColor: themeColorWithAlpha(fg, 0.22),
              }}
            />
          </View>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 16,
              paddingBottom: 10,
            }}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text
                style={{
                  fontSize: MOBILE_TYPOGRAPHY.headline.fontSize,
                  fontWeight: "700",
                  color: fg,
                }}
              >
                {gt`Topic PM & Diamonds`}
              </Text>
              <Text style={{ fontSize: MOBILE_TYPOGRAPHY.caption.fontSize, color: muted }}>
                {canRunInsights
                  ? gt`Consolidate threads, manipulate context, and reprioritize`
                  : gt`This connection cannot run AI analysis on this environment.`}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Close`}
              onPress={closeMobileTopicInsights}
              style={({ pressed }) => ({
                minWidth: 44,
                minHeight: 44,
                borderRadius: 22,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.65 : 1,
              })}
            >
              <SymbolView name="xmark" size={18} tintColor={muted} type="monochrome" />
            </Pressable>
          </View>

          {/* Topic Input + Run */}
          <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingBottom: 10 }}>
            <TextInput
              value={topic}
              onChangeText={setTopic}
              placeholder={gt`Topic (e.g. voice, search, diamonds)…`}
              placeholderTextColor={muted}
              returnKeyType="search"
              onSubmitEditing={() => {
                setExcludedIds(new Set());
                void execute({
                  topicText: topic,
                  nextLens: lens,
                  nextSettled: includeSettled,
                });
              }}
              style={{
                flex: 1,
                minHeight: 44,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: border,
                backgroundColor: cardBg,
                paddingHorizontal: 12,
                fontSize: MOBILE_TYPOGRAPHY.footnote.fontSize,
                color: fg,
              }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Analyze topic`}
              disabled={loading || topic.trim().length < 2 || !environmentId || !canRunInsights}
              onPress={() => {
                z0Haptics.tick();
                setExcludedIds(new Set());
                void execute({
                  topicText: topic,
                  nextLens: lens,
                  nextSettled: includeSettled,
                });
              }}
              style={({ pressed }) => ({
                minHeight: 44,
                minWidth: 78,
                borderRadius: 12,
                paddingHorizontal: 12,
                backgroundColor: primary,
                alignItems: "center",
                justifyContent: "center",
                opacity: loading || topic.trim().length < 2 ? 0.5 : pressed ? 0.8 : 1,
              })}
            >
              {loading ? (
                <AppActivityIndicator size="small" />
              ) : (
                <Text
                  style={{
                    fontSize: MOBILE_TYPOGRAPHY.label.fontSize,
                    fontWeight: "700",
                    color: primaryFg,
                  }}
                >
                  {gt({ context: "verb, runs analysis" })`Analyze`}
                </Text>
              )}
            </Pressable>
          </View>

          {/* Focus Lens Pills + Settled Toggle + Re-synthesize */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingBottom: 10,
              gap: 6,
              alignItems: "center",
            }}
            style={{ flexGrow: 0 }}
          >
            {LENSES.map((item) => {
              const active = lens === item.id;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  onPress={() => {
                    z0Haptics.tick();
                    setLens(item.id);
                    if (topic.trim().length >= 2 && environmentId) {
                      void execute({
                        topicText: topic,
                        nextLens: item.id,
                        nextSettled: includeSettled,
                        excludeThreadIds: [...excludedIds] as ThreadId[],
                      });
                    }
                  }}
                  style={{
                    minHeight: 36,
                    paddingHorizontal: 12,
                    borderRadius: 18,
                    borderWidth: 1,
                    borderColor: active ? primary : border,
                    backgroundColor: active ? themeColorWithAlpha(primary, 0.18) : cardBg,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text
                    style={{
                      fontSize: MOBILE_TYPOGRAPHY.caption.fontSize,
                      fontWeight: active ? "700" : "500",
                      color: active ? fg : muted,
                    }}
                  >
                    {messages(item.label)}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                z0Haptics.tick();
                const next = !includeSettled;
                setIncludeSettled(next);
                if (result) {
                  void execute({
                    topicText: topic,
                    nextLens: lens,
                    nextSettled: next,
                    excludeThreadIds: [...excludedIds] as ThreadId[],
                  });
                }
              }}
              style={{
                minHeight: 36,
                paddingHorizontal: 12,
                borderRadius: 18,
                borderWidth: 1,
                borderColor: includeSettled ? themeColorWithAlpha(gold, 0.6) : border,
                backgroundColor: includeSettled ? themeColorWithAlpha(gold, 0.14) : cardBg,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  fontSize: MOBILE_TYPOGRAPHY.caption.fontSize,
                  fontWeight: "600",
                  color: fg,
                }}
              >
                {includeSettled ? gt`Settled: On` : gt`Settled: Off`}
              </Text>
            </Pressable>
            {hasContextEdits ? (
              <Pressable
                accessibilityRole="button"
                disabled={loading || selectedCount === 0}
                onPress={handleResynthesize}
                style={{
                  minHeight: 36,
                  paddingHorizontal: 12,
                  borderRadius: 18,
                  backgroundColor: primary,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                }}
              >
                <SymbolView
                  name="arrow.clockwise"
                  size={12}
                  tintColor={primaryFg}
                  type="monochrome"
                />
                <Text
                  style={{
                    fontSize: MOBILE_TYPOGRAPHY.caption.fontSize,
                    fontWeight: "700",
                    color: primaryFg,
                  }}
                >
                  {gt`Re-run (${{ count: selectedCount }})`}
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>

          {/* Main Scrollable Content */}
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24, gap: 12 }}
          >
            {error ? (
              <View
                style={{
                  borderRadius: 12,
                  padding: 12,
                  backgroundColor: themeColorWithAlpha(dangerFg, 0.14),
                }}
              >
                <Text style={{ fontSize: MOBILE_TYPOGRAPHY.label.fontSize, color: dangerFg }}>
                  {error}
                </Text>
              </View>
            ) : null}

            {loading && !result ? (
              <View style={{ alignItems: "center", paddingVertical: 48, gap: 10 }}>
                <AppActivityIndicator size="large" />
                <Text
                  style={{
                    fontSize: MOBILE_TYPOGRAPHY.label.fontSize,
                    color: muted,
                    textAlign: "center",
                  }}
                >
                  {gt`Scanning threads for “${{ topic }}” and surfacing diamonds…`}
                </Text>
              </View>
            ) : null}

            {result ? (
              <>
                {/* Executive Pulse Card */}
                <View
                  style={{
                    borderRadius: 16,
                    borderWidth: 1,
                    borderColor: border,
                    backgroundColor: cardBg,
                    padding: 14,
                    gap: 8,
                  }}
                >
                  <View
                    style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}
                  >
                    <View
                      style={{
                        borderRadius: 999,
                        paddingHorizontal: 9,
                        paddingVertical: 3,
                        backgroundColor: themeColorWithAlpha(
                          toneColor(HEALTH_META[result.healthSignal].token),
                          0.18,
                        ),
                      }}
                    >
                      <Text
                        style={{
                          fontSize: MOBILE_TYPOGRAPHY.micro.fontSize,
                          fontWeight: "700",
                          color: toneColor(HEALTH_META[result.healthSignal].token),
                        }}
                      >
                        {messages(HEALTH_META[result.healthSignal].label)}
                      </Text>
                    </View>
                    <Text style={{ fontSize: MOBILE_TYPOGRAPHY.micro.fontSize, color: muted }}>
                      {gt`${{ selected: selectedCount }}/${{ total: result.threads.length }} in context · ${{ scanned: result.totalThreadsScanned }} scanned`}
                    </Text>
                  </View>
                  <Text
                    style={{
                      fontSize: MOBILE_TYPOGRAPHY.label.fontSize,
                      lineHeight: 19,
                      color: fg,
                    }}
                  >
                    {result.executiveSummary}
                  </Text>
                </View>

                {/* 4 Segmented Tabs */}
                <View style={{ flexDirection: "row", gap: 6 }}>
                  {(
                    [
                      { id: "priorities", label: `P0-P2 (${result.priorities.length})` },
                      {
                        id: "diamonds",
                        label: gt`Diamonds (${{ count: result.diamonds.length }})`,
                      },
                      {
                        id: "consolidate",
                        label: gt`Merge (${{ count: result.consolidations.length }})`,
                      },
                      { id: "threads", label: gt`Pool (${{ count: result.threads.length }})` },
                    ] as const
                  ).map((tab) => {
                    const selected = activeTab === tab.id;
                    return (
                      <Pressable
                        key={tab.id}
                        accessibilityRole="button"
                        onPress={() => {
                          z0Haptics.tick();
                          setActiveTab(tab.id);
                        }}
                        style={{
                          flex: 1,
                          minHeight: 40,
                          borderRadius: 10,
                          backgroundColor: selected ? primary : cardBg,
                          borderWidth: selected ? 0 : 1,
                          borderColor: border,
                          alignItems: "center",
                          justifyContent: "center",
                          paddingHorizontal: 4,
                        }}
                      >
                        <Text
                          numberOfLines={1}
                          style={{
                            fontSize: MOBILE_TYPOGRAPHY.micro.fontSize,
                            fontWeight: "700",
                            color: selected ? primaryFg : muted,
                          }}
                        >
                          {tab.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {/* Priorities Tab */}
                {activeTab === "priorities"
                  ? result.priorities.map((item) => (
                      <View
                        key={`${item.rank}-${item.title}`}
                        style={{
                          borderRadius: 14,
                          borderWidth: 1,
                          borderColor: border,
                          backgroundColor: cardBg,
                          padding: 12,
                          gap: 6,
                        }}
                      >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                          <View
                            style={{
                              borderRadius: 6,
                              paddingHorizontal: 6,
                              paddingVertical: 2,
                              backgroundColor: themeColorWithAlpha(
                                toneColor(TIER_TOKEN[item.tier] ?? TIER_TOKEN_DEFAULT),
                                0.2,
                              ),
                            }}
                          >
                            <Text
                              style={{
                                fontSize: MOBILE_TYPOGRAPHY.micro.fontSize,
                                fontWeight: "700",
                                color: fg,
                              }}
                            >
                              {item.tier}
                            </Text>
                          </View>
                          <Text
                            style={{
                              flex: 1,
                              fontSize: MOBILE_TYPOGRAPHY.footnote.fontSize,
                              fontWeight: "700",
                              color: fg,
                            }}
                          >
                            {item.title}
                          </Text>
                        </View>
                        <Text style={{ fontSize: MOBILE_TYPOGRAPHY.label.fontSize, color: fg }}>
                          {item.nextStep}
                        </Text>
                        <Text
                          style={{ fontSize: MOBILE_TYPOGRAPHY.caption.fontSize, color: muted }}
                        >{gt`Why now: ${{ reason: item.whyNow }}`}</Text>
                        <View style={{ flexDirection: "row", gap: 8, paddingTop: 4 }}>
                          {item.threadIds.length > 0 ? (
                            <Pressable
                              accessibilityRole="button"
                              onPress={() => pinMany(item.threadIds)}
                              style={{
                                minHeight: 40,
                                borderRadius: 10,
                                borderWidth: 1,
                                borderColor: border,
                                paddingHorizontal: 12,
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 5,
                              }}
                            >
                              <SymbolView name="pin" size={13} tintColor={fg} type="monochrome" />
                              <Text
                                style={{
                                  fontSize: MOBILE_TYPOGRAPHY.caption.fontSize,
                                  fontWeight: "600",
                                  color: fg,
                                }}
                              >
                                {gt({ context: "button, pin threads" })`Pin`}
                              </Text>
                            </Pressable>
                          ) : null}
                          <Pressable
                            accessibilityRole="button"
                            onPress={() =>
                              launchPrompt(item.suggestedPrompt, item.title, item.threadIds)
                            }
                            style={{
                              flex: 1,
                              minHeight: 40,
                              borderRadius: 10,
                              backgroundColor: primary,
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "center",
                              gap: 5,
                            }}
                          >
                            <SymbolView
                              name="star.fill"
                              size={13}
                              tintColor={primaryFg}
                              type="monochrome"
                            />
                            <Text
                              style={{
                                fontSize: MOBILE_TYPOGRAPHY.caption.fontSize,
                                fontWeight: "700",
                                color: primaryFg,
                              }}
                            >
                              {gt`Launch next step`}
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    ))
                  : null}

                {/* Diamonds Tab */}
                {activeTab === "diamonds"
                  ? result.diamonds.map((diamond) => (
                      <View
                        key={diamond.id}
                        style={{
                          borderRadius: 14,
                          borderWidth: 1,
                          borderColor: themeColorWithAlpha(gold, 0.5),
                          backgroundColor: cardBg,
                          padding: 12,
                          gap: 6,
                        }}
                      >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                          <View
                            style={{
                              borderRadius: 999,
                              paddingHorizontal: 8,
                              paddingVertical: 2,
                              backgroundColor: themeColorWithAlpha(gold, 0.2),
                            }}
                          >
                            <Text
                              style={{
                                fontSize: MOBILE_TYPOGRAPHY.micro.fontSize,
                                fontWeight: "700",
                                color: gold,
                              }}
                            >
                              {`${diamond.leverageScore.toFixed(1)}/10`}
                            </Text>
                          </View>
                          <Text
                            style={{
                              flex: 1,
                              fontSize: MOBILE_TYPOGRAPHY.footnote.fontSize,
                              fontWeight: "700",
                              color: fg,
                            }}
                          >
                            {diamond.title}
                          </Text>
                        </View>
                        <Text style={{ fontSize: MOBILE_TYPOGRAPHY.label.fontSize, color: fg }}>
                          {diamond.summary}
                        </Text>
                        {diamond.evidenceQuote ? (
                          <Text
                            style={{
                              fontSize: MOBILE_TYPOGRAPHY.caption.fontSize,
                              fontStyle: "italic",
                              color: muted,
                            }}
                          >
                            {diamond.evidenceQuote}
                          </Text>
                        ) : null}
                        <Pressable
                          accessibilityRole="button"
                          onPress={() =>
                            launchPrompt(
                              diamond.suggestedPrompt,
                              diamond.title,
                              diamond.sourceThreadIds,
                            )
                          }
                          style={{
                            minHeight: 42,
                            borderRadius: 10,
                            backgroundColor: primary,
                            alignItems: "center",
                            justifyContent: "center",
                            marginTop: 4,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: MOBILE_TYPOGRAPHY.label.fontSize,
                              fontWeight: "700",
                              color: primaryFg,
                            }}
                          >
                            {gt`Build this diamond`}
                          </Text>
                        </Pressable>
                      </View>
                    ))
                  : null}

                {/* Consolidate Tab */}
                {activeTab === "consolidate"
                  ? result.consolidations.map((cluster) => (
                      <View
                        key={cluster.id}
                        style={{
                          borderRadius: 14,
                          borderWidth: 1,
                          borderColor: border,
                          backgroundColor: cardBg,
                          padding: 12,
                          gap: 8,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: MOBILE_TYPOGRAPHY.footnote.fontSize,
                            fontWeight: "700",
                            color: fg,
                          }}
                        >
                          {cluster.title}
                        </Text>
                        <Text
                          style={{ fontSize: MOBILE_TYPOGRAPHY.caption.fontSize, color: muted }}
                        >
                          {cluster.rationale}
                        </Text>
                        <View style={{ flexDirection: "row", gap: 8 }}>
                          {cluster.settleThreadIds.length > 0 ? (
                            <Pressable
                              accessibilityRole="button"
                              onPress={() => settleMany(cluster.settleThreadIds)}
                              style={{
                                minHeight: 42,
                                borderRadius: 10,
                                borderWidth: 1,
                                borderColor: border,
                                paddingHorizontal: 12,
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: MOBILE_TYPOGRAPHY.caption.fontSize,
                                  fontWeight: "600",
                                  color: fg,
                                }}
                              >
                                {gt`Settle dupes (${{ count: cluster.settleThreadIds.length }})`}
                              </Text>
                            </Pressable>
                          ) : null}
                          <Pressable
                            accessibilityRole="button"
                            onPress={() =>
                              launchPrompt(
                                cluster.consolidatedPrompt,
                                cluster.title,
                                cluster.threadIds,
                              )
                            }
                            style={{
                              flex: 1,
                              minHeight: 42,
                              borderRadius: 10,
                              backgroundColor: primary,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Text
                              style={{
                                fontSize: MOBILE_TYPOGRAPHY.caption.fontSize,
                                fontWeight: "700",
                                color: primaryFg,
                              }}
                            >
                              {gt`Consolidate into new thread`}
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    ))
                  : null}

                {/* Context Pool Tab */}
                {activeTab === "threads"
                  ? result.threads.map((thread) => {
                      const included = selectedIds.has(thread.threadId);
                      return (
                        <View
                          key={thread.threadId}
                          style={{
                            borderRadius: 14,
                            borderWidth: 1,
                            borderColor: border,
                            backgroundColor: cardBg,
                            padding: 12,
                            gap: 6,
                            opacity: included ? 1 : 0.55,
                          }}
                        >
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                            <Pressable
                              accessibilityRole="checkbox"
                              accessibilityState={{ checked: included }}
                              onPress={() => toggleThread(thread.threadId)}
                              style={{
                                minWidth: 44,
                                minHeight: 44,
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              <SymbolView
                                name={included ? "checkmark.circle.fill" : "circle"}
                                size={20}
                                tintColor={included ? primary : muted}
                                type="monochrome"
                              />
                            </Pressable>
                            <Pressable
                              onPress={() => openThread(thread.threadId)}
                              style={{ flex: 1 }}
                            >
                              <Text
                                numberOfLines={1}
                                style={{
                                  fontSize: MOBILE_TYPOGRAPHY.footnote.fontSize,
                                  fontWeight: "600",
                                  color: fg,
                                }}
                              >
                                {thread.title}
                              </Text>
                              <Text
                                style={{ fontSize: MOBILE_TYPOGRAPHY.micro.fontSize, color: muted }}
                              >
                                {[
                                  thread.relevance,
                                  thread.workState.replace(/_/g, " "),
                                  thread.openPrCount > 0
                                    ? gt`${{ count: thread.openPrCount }} open PR`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </Text>
                            </Pressable>
                          </View>
                          <Text style={{ fontSize: MOBILE_TYPOGRAPHY.caption.fontSize, color: fg }}>
                            {thread.oneLineTakeaway}
                          </Text>
                          <View style={{ flexDirection: "row", gap: 8 }}>
                            <Pressable
                              onPress={() => openThread(thread.threadId)}
                              style={{
                                minHeight: 36,
                                borderRadius: 8,
                                borderWidth: 1,
                                borderColor: border,
                                paddingHorizontal: 10,
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              <Text
                                style={{ fontSize: MOBILE_TYPOGRAPHY.caption.fontSize, color: fg }}
                              >
                                {gt({ context: "button, open thread" })`Open`}
                              </Text>
                            </Pressable>
                            {!thread.pinned ? (
                              <Pressable
                                onPress={() => pinMany([thread.threadId])}
                                style={{
                                  minHeight: 36,
                                  borderRadius: 8,
                                  borderWidth: 1,
                                  borderColor: border,
                                  paddingHorizontal: 10,
                                  alignItems: "center",
                                  justifyContent: "center",
                                }}
                              >
                                <Text
                                  style={{
                                    fontSize: MOBILE_TYPOGRAPHY.caption.fontSize,
                                    color: fg,
                                  }}
                                >
                                  {gt({ context: "button, pin threads" })`Pin`}
                                </Text>
                              </Pressable>
                            ) : null}
                            {thread.status !== "settled" ? (
                              <Pressable
                                onPress={() => settleMany([thread.threadId])}
                                style={{
                                  minHeight: 36,
                                  borderRadius: 8,
                                  borderWidth: 1,
                                  borderColor: border,
                                  paddingHorizontal: 10,
                                  alignItems: "center",
                                  justifyContent: "center",
                                }}
                              >
                                <Text
                                  style={{
                                    fontSize: MOBILE_TYPOGRAPHY.caption.fontSize,
                                    color: fg,
                                  }}
                                >
                                  {gt({ context: "button, settle thread" })`Settle`}
                                </Text>
                              </Pressable>
                            ) : null}
                          </View>
                        </View>
                      );
                    })
                  : null}
              </>
            ) : null}
          </ScrollView>

          {/* Bottom Sticky Flow Bar */}
          {result ? (
            <View
              style={{
                borderTopWidth: 1,
                borderTopColor: border,
                paddingHorizontal: 16,
                paddingTop: 10,
                flexDirection: "row",
                gap: 8,
              }}
            >
              <Pressable
                accessibilityRole="button"
                disabled={selectedCount === 0 || !environmentId}
                onPress={() =>
                  launchPrompt(
                    buildMobileFilteredBrief(result, selectedIds),
                    `Topic PM: ${result.topic}`,
                    [...selectedIds] as ThreadId[],
                  )
                }
                style={({ pressed }) => ({
                  flex: 1,
                  minHeight: 46,
                  borderRadius: 14,
                  backgroundColor: primary,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  opacity: selectedCount === 0 ? 0.5 : pressed ? 0.82 : 1,
                })}
              >
                <SymbolView name="star.fill" size={15} tintColor={primaryFg} type="monochrome" />
                <Text
                  style={{
                    fontSize: MOBILE_TYPOGRAPHY.footnote.fontSize,
                    fontWeight: "700",
                    color: primaryFg,
                  }}
                >
                  {gt`Launch Master Thread (${{ count: selectedCount }})`}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </View>
    </OverlayPortal>
  );
}
