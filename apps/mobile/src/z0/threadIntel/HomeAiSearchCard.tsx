import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
  ThreadIntelAskSearchMatch,
  ThreadIntelAskSearchResult,
} from "@t3tools/contracts";
import { looksLikeNaturalLanguageQuery } from "@t3tools/shared/fuzzyThreadSearch";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { MOBILE_TYPOGRAPHY } from "../../lib/typography";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { resolveDockColors } from "../dock/dockTokens";
import { z0Haptics } from "../gestures/z0Haptics";
import { SPARK_GOLD_DARK, SPARK_GOLD_LIGHT } from "../sparks/sparksHelpers";
import { openMobileTopicInsights, useMobileThreadIntelStore } from "./mobileThreadIntelStore";

export interface HomeAiSearchCardProps {
  readonly query: string;
  readonly environmentId: EnvironmentId | null;
  readonly projectIds?: ReadonlyArray<ProjectId> | undefined;
  readonly instantResultCount: number;
  readonly onOpenMatch: (input: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly messageId: MessageId | null;
  }) => void;
}

/**
 * Inline AI Thread Finder + Topic PM bridge mounted inside Home search results & empty states.
 * Built to Plane C contrast and >= 44dp touch-target standards.
 */
export function HomeAiSearchCard(props: HomeAiSearchCardProps) {
  const gt = useGT();
  const trimmed = props.query.trim();
  const store = useMobileThreadIntelStore();
  const canAsk = useAtomValue(
    serverEnvironment.threadIntelAskSearch.permissionAtom(props.environmentId),
  );
  const canOpenTopicPm = useAtomValue(
    serverEnvironment.threadIntelTopicInsights.permissionAtom(props.environmentId),
  );
  const searchFailedMessage = gt`AI search failed.`;
  const askCommand = useAtomCommand(serverEnvironment.threadIntelAskSearch, {
    reportFailure: false,
  });
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();

  const [pendingQuery, setPendingQuery] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<{
    readonly query: string;
    readonly message: string;
  } | null>(null);
  const [result, setResult] = useState<ThreadIntelAskSearchResult | null>(null);
  const lastNonceRef = useRef(store.askAiNonce);
  const requestSeqRef = useRef(0);

  const loading = pendingQuery !== null && pendingQuery === trimmed.toLowerCase();
  const visibleResult =
    result && result.query.trim().toLowerCase() === trimmed.toLowerCase() ? result : null;
  const visibleError =
    errorState && errorState.query === trimmed.toLowerCase() ? errorState.message : null;

  const runAskAi = async (queryText = trimmed) => {
    if (!props.environmentId || !canAsk || queryText.length < 2) return;
    const seq = ++requestSeqRef.current;
    const lower = queryText.toLowerCase();
    setPendingQuery(lower);
    setErrorState(null);
    const outcome = await askCommand({
      environmentId: props.environmentId,
      input: {
        query: queryText,
        ...(props.projectIds && props.projectIds.length > 0
          ? { projectIds: [...props.projectIds] }
          : {}),
        includeSettled: true,
        limit: 8,
      },
    });
    if (seq !== requestSeqRef.current) return;
    setPendingQuery(null);
    if (outcome._tag === "Failure") {
      if (!isAtomCommandInterrupted(outcome)) {
        const failure = squashAtomCommandFailure(outcome);
        const msg =
          failure instanceof Error
            ? failure.message
            : typeof failure === "object" && failure !== null && "message" in failure
              ? String((failure as { message: unknown }).message)
              : searchFailedMessage;
        setErrorState({ query: lower, message: msg });
      }
      return;
    }
    setResult(outcome.value);
  };

  const triggerExternalAskAi = useEffectEvent((queryText: string) => {
    queueMicrotask(() => {
      void runAskAi(queryText);
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- handles external trigger from the bottom AttachedComposer Ask AI chip
  useEffect(() => {
    if (store.askAiNonce === lastNonceRef.current) return;
    lastNonceRef.current = store.askAiNonce;
    if (store.askAiQuery.length >= 2 && props.environmentId) {
      triggerExternalAskAi(store.askAiQuery);
    }
  }, [store.askAiNonce, store.askAiQuery, props.environmentId]);

  if (trimmed.length < 2 || !props.environmentId || !canAsk) return null;

  const dark = themeAppearance === "dark";
  const { screen: screenBg, background: cardBg } = resolveDockColors(theme, dark);
  const rowBg = flattenThemeColor(theme["--color-secondary"], cardBg);
  const border = theme["--color-border"];
  const fg = themeColorWithContrast(theme["--color-foreground"], cardBg, 4.5);
  const muted = themeColorWithContrast(theme["--color-foreground-muted"], cardBg, 3.2);
  const primary = flattenThemeColor(theme["--color-primary"], screenBg);
  const primaryFg = themeColorWithContrast(theme["--color-primary-foreground"], primary, 4.5);
  const dangerFg = themeColorWithContrast(theme["--color-danger-foreground"], cardBg, 4.5);
  const confidentFg = themeColorWithContrast(theme["--color-primary-text"], cardBg, 4.5);
  const gold = dark ? SPARK_GOLD_DARK : SPARK_GOLD_LIGHT;
  const emphasizeAi = props.instantResultCount === 0 || looksLikeNaturalLanguageQuery(trimmed);

  const openPm = (topicOverride?: string | null) => {
    z0Haptics.tick();
    openMobileTopicInsights({
      topic: topicOverride?.trim() || trimmed,
      environmentId: props.environmentId,
      projectIds: props.projectIds,
      includeThreadIds: visibleResult?.matches.map((m) => m.threadId),
    });
  };

  const handleOpenMatch = (match: ThreadIntelAskSearchMatch) => {
    if (!props.environmentId) return;
    z0Haptics.tick();
    props.onOpenMatch({
      environmentId: props.environmentId,
      threadId: match.threadId,
      messageId: match.messageId,
    });
  };

  return (
    <View
      testID="home-ai-search-card"
      style={{
        marginHorizontal: 14,
        marginTop: 8,
        marginBottom: 6,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: emphasizeAi ? themeColorWithAlpha(gold, 0.55) : border,
        backgroundColor: cardBg,
        padding: 12,
        gap: 10,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Pressable
          testID="home-ask-ai-button"
          accessibilityRole="button"
          accessibilityLabel={gt`Ask AI to find threads matching ${{ query: trimmed }}`}
          disabled={loading}
          onPress={() => {
            z0Haptics.tick();
            void runAskAi();
          }}
          style={({ pressed }) => ({
            flex: 1,
            minHeight: 44,
            borderRadius: 12,
            paddingHorizontal: 12,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            backgroundColor: emphasizeAi ? primary : rowBg,
            borderWidth: emphasizeAi ? 0 : 1,
            borderColor: border,
            opacity: loading ? 0.65 : pressed ? 0.8 : 1,
          })}
        >
          {loading ? (
            <AppActivityIndicator size="small" />
          ) : (
            <SymbolView
              name="star.fill"
              size={14}
              tintColor={emphasizeAi ? primaryFg : gold}
              type="monochrome"
            />
          )}
          <Text
            numberOfLines={1}
            style={{
              fontSize: MOBILE_TYPOGRAPHY.label.fontSize,
              fontWeight: "600",
              color: emphasizeAi ? primaryFg : fg,
            }}
          >
            {loading ? gt`Asking AI…` : gt`Ask AI to find`}
          </Text>
        </Pressable>

        {canOpenTopicPm ? (
          <Pressable
            testID="home-topic-pm-button"
            accessibilityRole="button"
            accessibilityLabel={gt`Open Topic PM insights for ${{ topic: trimmed }}`}
            onPress={() => openPm()}
            style={({ pressed }) => ({
              minHeight: 44,
              borderRadius: 12,
              paddingHorizontal: 12,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              backgroundColor: rowBg,
              borderWidth: 1,
              borderColor: border,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <SymbolView name="target" size={14} tintColor={fg} type="monochrome" />
            <Text
              numberOfLines={1}
              style={{ fontSize: MOBILE_TYPOGRAPHY.label.fontSize, fontWeight: "600", color: fg }}
            >
              {gt`Topic PM`}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {visibleError ? (
        <View
          style={{
            borderRadius: 10,
            padding: 10,
            backgroundColor: themeColorWithAlpha(dangerFg, 0.14),
          }}
        >
          <Text style={{ fontSize: MOBILE_TYPOGRAPHY.caption.fontSize, color: dangerFg }}>
            {visibleError}
          </Text>
        </View>
      ) : null}

      {visibleResult ? (
        <View style={{ gap: 8 }} testID="home-ask-ai-results">
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text
                style={{
                  fontSize: MOBILE_TYPOGRAPHY.micro.fontSize,
                  fontWeight: "600",
                  color: muted,
                }}
              >
                {[
                  visibleResult.mode === "llm" ? gt`AI Match` : gt`Fuzzy Fallback`,
                  visibleResult.modelLabel,
                  gt`${{ count: visibleResult.totalThreadsScanned }} scanned`,
                  `${(visibleResult.durationMs / 1000).toFixed(1)}s`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              <Text
                style={{ fontSize: MOBILE_TYPOGRAPHY.label.fontSize, lineHeight: 18, color: fg }}
              >
                {visibleResult.answerSummary}
              </Text>
              {visibleResult.fallbackReason ? (
                <Text style={{ fontSize: MOBILE_TYPOGRAPHY.micro.fontSize, color: muted }}>
                  {visibleResult.fallbackReason}
                </Text>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Dismiss AI results`}
              onPress={() => setResult(null)}
              style={({ pressed }) => ({
                minWidth: 44,
                minHeight: 44,
                borderRadius: 22,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.65 : 1,
              })}
            >
              <SymbolView name="xmark" size={14} tintColor={muted} type="monochrome" />
            </Pressable>
          </View>

          {visibleResult.matches.map((match) => (
            <Pressable
              key={match.threadId}
              accessibilityRole="button"
              accessibilityLabel={gt`Open thread ${{ title: match.title }}`}
              onPress={() => handleOpenMatch(match)}
              style={({ pressed }) => ({
                borderRadius: 12,
                borderWidth: 1,
                borderColor: border,
                backgroundColor: rowBg,
                padding: 10,
                gap: 4,
                opacity: pressed ? 0.78 : 1,
              })}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text
                  numberOfLines={1}
                  style={{
                    flex: 1,
                    fontSize: MOBILE_TYPOGRAPHY.footnote.fontSize,
                    fontWeight: "600",
                    color: fg,
                  }}
                >
                  {match.title}
                </Text>
                <View
                  style={{
                    borderRadius: 999,
                    paddingHorizontal: 7,
                    paddingVertical: 2,
                    backgroundColor: themeColorWithAlpha(
                      match.confidence >= 0.8 ? confidentFg : primary,
                      0.18,
                    ),
                  }}
                >
                  <Text
                    style={{
                      fontSize: MOBILE_TYPOGRAPHY.micro.fontSize,
                      fontWeight: "700",
                      color: match.confidence >= 0.8 ? confidentFg : fg,
                    }}
                  >
                    {`${Math.round(match.confidence * 100)}%`}
                  </Text>
                </View>
              </View>
              <Text
                numberOfLines={2}
                style={{
                  fontSize: MOBILE_TYPOGRAPHY.caption.fontSize,
                  lineHeight: 16,
                  color: muted,
                }}
              >
                {match.why}
              </Text>
              <Text style={{ fontSize: MOBILE_TYPOGRAPHY.micro.fontSize, color: muted }}>
                {[
                  match.projectTitle,
                  match.status,
                  match.linkedPrCount > 0 ? gt`${{ count: match.linkedPrCount }} PR` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            </Pressable>
          ))}

          {canOpenTopicPm && (visibleResult.suggestedTopic || visibleResult.matches.length >= 2) ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Consolidate topic ${{ topic: visibleResult.suggestedTopic || trimmed }}`}
              onPress={() => openPm(visibleResult.suggestedTopic)}
              style={({ pressed }) => ({
                minHeight: 44,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: themeColorWithAlpha(gold, 0.55),
                backgroundColor: themeColorWithAlpha(gold, 0.12),
                paddingHorizontal: 12,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                opacity: pressed ? 0.78 : 1,
              })}
            >
              <Text
                numberOfLines={1}
                style={{
                  flex: 1,
                  fontSize: MOBILE_TYPOGRAPHY.caption.fontSize,
                  fontWeight: "600",
                  color: fg,
                }}
              >
                {gt`Run Topic PM & Diamonds on “${{ topic: visibleResult.suggestedTopic || trimmed }}”`}
              </Text>
              <SymbolView name="arrow.up.right" size={14} tintColor={gold} type="monochrome" />
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
