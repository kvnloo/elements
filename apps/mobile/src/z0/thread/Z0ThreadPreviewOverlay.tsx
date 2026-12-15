/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ScrollViewInstance,
} from "react-native";
import Animated, {
  FadeIn,
  FadeInDown,
  FadeOut,
  FadeOutDown,
  ReduceMotion,
} from "react-native-reanimated";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useSelectWorkspaceDetail } from "../../features/layout/workspace/useSelectWorkspaceDetail";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useVisibleThreadShells } from "../../state/entities";
import {
  startOpeningEnvironmentThread,
  threadEnvironment,
  useEnvironmentThread,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useThreadOutboxMessages } from "../../state/use-thread-outbox";
import {
  clearAttachedThread,
  closeThreadPreview,
  useAttachedThread,
} from "../composer/attachedThreadStore";
import { useZ0Handedness } from "../gestures/useZ0Handedness";
import { z0Haptics } from "../gestures/z0Haptics";
import { tintRgba } from "../glass/glassV2";
import { overlaySurfaceStyle, useOverlayTokens } from "../glass/themedOverlay";
import { recordThreadMorphOrigin } from "../motion/threadWindowMorph";
import { extractPreviewMessages, formatPreviewMarkdown } from "./threadPreviewLogic";

const BACKDROP_IN = FadeIn.duration(120).reduceMotion(ReduceMotion.System);
const BACKDROP_OUT = FadeOut.duration(100).reduceMotion(ReduceMotion.System);
const WINDOW_IN = FadeInDown.duration(160).reduceMotion(ReduceMotion.System);
const WINDOW_OUT = FadeOutDown.duration(120).reduceMotion(ReduceMotion.System);

/**
 * Dash-style floating glass popup window preview mounted above `Z0ShellComposer`.
 * Opens on force-touch / long-press of a Home thread row while attaching the thread to the
 * permanent bottom input bar so the user can inspect recent turns, fire quick actions (including
 * 1-tap LLM auto-rename), or reply inline without leaving Home.
 */
/**
 * Thin gate: the overlay body subscribes to thread shells, the outbox, a thread entity and five
 * atom commands. None of that is needed while no preview is open, so mount it only when one is.
 */
export function Z0ThreadPreviewOverlay() {
  const attached = useAttachedThread();
  if (!attached?.previewOpen) return null;
  return <Z0ThreadPreviewOverlayBody />;
}

function Z0ThreadPreviewOverlayBody() {
  const attached = useAttachedThread();
  const visible = Boolean(attached && attached.previewOpen);
  const { height: windowHeight } = useWindowDimensions();
  const tokens = useOverlayTokens();
  const surface = overlaySurfaceStyle(tokens);
  const handed = useZ0Handedness();
  const selectDetail = useSelectWorkspaceDetail();
  const threadShells = useVisibleThreadShells();
  const outboxByThread = useThreadOutboxMessages();
  const scrollRef = useRef<ScrollViewInstance>(null);

  const envId = visible && attached ? EnvironmentId.make(attached.environmentId) : null;
  const threadId = visible && attached ? ThreadId.make(attached.threadId) : null;

  const threadState = useEnvironmentThread(envId, threadId);
  const regenerateTitle = useAtomCommand(threadEnvironment.regenerateTitle, {
    reportFailure: false,
  });
  const pinMutation = useAtomCommand(threadEnvironment.pin, { reportFailure: false });
  const unpinMutation = useAtomCommand(threadEnvironment.unpin, { reportFailure: false });
  const snoozeMutation = useAtomCommand(threadEnvironment.snooze, { reportFailure: false });
  const settleMutation = useAtomCommand(threadEnvironment.settle, { reportFailure: false });
  const [renaming, setRenaming] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- warms the thread projection when the preview window opens
  useEffect(() => {
    if (!envId || !threadId) return;
    startOpeningEnvironmentThread(envId, threadId);
  }, [envId, threadId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hardware Back dismisses the popup preview before navigating away
  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      closeThreadPreview();
      return true;
    });
    return () => sub.remove();
  }, [visible]);

  const liveShell = useMemo(() => {
    if (!attached) return null;
    return (
      threadShells.find(
        (candidate) =>
          String(candidate.environmentId) === attached.environmentId &&
          String(candidate.id) === attached.threadId,
      ) ?? null
    );
  }, [attached, threadShells]);

  const projection = Option.getOrNull(threadState.data);
  const threadKey = envId && threadId ? scopedThreadKey(envId, threadId) : null;
  const queuedMessages = threadKey ? (outboxByThread[threadKey] ?? []) : [];

  const previewMessages = useMemo(
    () =>
      extractPreviewMessages({
        messages: projection?.messages,
        queuedMessages,
        fallbackLatestMessageText: liveShell?.latestMessageText ?? attached?.latestMessageText,
        limit: 14,
      }),
    [
      attached?.latestMessageText,
      liveShell?.latestMessageText,
      projection?.messages,
      queuedMessages,
    ],
  );

  if (!visible || !attached || !envId || !threadId) return null;

  const title = liveShell?.title ?? attached.title;
  const subtitleParts = [attached.projectTitle, attached.providerName].filter(Boolean);
  const subtitle = subtitleParts.join(" · ");
  const isPinned = liveShell?.pinnedAt != null;
  const isRegenerating = renaming || liveShell?.titleRegeneration != null;
  const isLoading =
    previewMessages.length === 0 &&
    (threadState.status === "empty" || threadState.status === "synchronizing");
  const maxHeight = Math.max(220, Math.min(440, Math.round(windowHeight * 0.48)));

  const handleExpand = () => {
    z0Haptics.tick();
    closeThreadPreview();
    if (typeof attached.originY === "number") {
      recordThreadMorphOrigin({ y: attached.originY, height: 84 });
    }
    selectDetail({
      name: "Thread",
      params: { environmentId: attached.environmentId, threadId: attached.threadId },
    });
  };

  const handleAutoRename = async () => {
    if (isRegenerating) return;
    z0Haptics.tick();
    setRenaming(true);
    try {
      await regenerateTitle({ environmentId: envId, input: { threadId } });
    } catch {
      /* Command reports or ignores failure without crashing the preview overlay. */
    }
    setRenaming(false);
  };

  const handleTogglePin = async () => {
    z0Haptics.tick();
    if (isPinned) {
      await unpinMutation({ environmentId: envId, input: { threadId } });
    } else {
      await pinMutation({ environmentId: envId, input: { threadId } });
    }
  };

  const handleSnooze = async () => {
    z0Haptics.detent();
    const oneHourLater = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await snoozeMutation({
      environmentId: envId,
      input: { threadId, snoozedUntil: oneHourLater },
    });
    closeThreadPreview();
  };

  const handleSettle = async () => {
    z0Haptics.confirm();
    await settleMutation({ environmentId: envId, input: { threadId } });
    clearAttachedThread();
  };

  return (
    <View
      style={[StyleSheet.absoluteFill, styles.root]}
      pointerEvents="box-none"
      testID="z0-thread-preview-overlay"
    >
      <Animated.View
        entering={BACKDROP_IN}
        exiting={BACKDROP_OUT}
        style={[StyleSheet.absoluteFill, styles.backdrop]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel="Close thread preview"
          onPress={() => {
            z0Haptics.tick();
            closeThreadPreview();
          }}
        />
      </Animated.View>

      <Animated.View
        entering={WINDOW_IN}
        exiting={WINDOW_OUT}
        testID="z0-thread-preview-window"
        accessibilityViewIsModal
        style={[styles.card, surface, { maxHeight }]}
      >
        <View
          style={[
            styles.header,
            {
              flexDirection: handed.layout.flexDirection,
              borderBottomColor: tintRgba(tokens.rimA, 0.26),
            },
          ]}
        >
          <View
            style={[
              styles.iconBadge,
              {
                backgroundColor: tintRgba(tokens.accent, 0.16),
                borderColor: tintRgba(tokens.rimA, 0.45),
              },
            ]}
          >
            {attached.providerDriver ? (
              <ProviderIcon
                provider={attached.providerDriver}
                iconUrl={attached.providerIconUrl}
                size={16}
              />
            ) : (
              <SymbolView
                name="bubble.left"
                size={15}
                tintColor={tokens.accentText}
                type="monochrome"
              />
            )}
          </View>

          <View style={styles.titleBlock}>
            <Text numberOfLines={1} style={[styles.title, { color: tokens.ink }]}>
              {title}
            </Text>
            {subtitle.length > 0 ? (
              <Text
                numberOfLines={1}
                style={[styles.subtitle, { color: tintRgba(tokens.ink, 0.72) }]}
              >
                {subtitle}
              </Text>
            ) : null}
          </View>

          <Pressable
            testID="z0-thread-preview-expand"
            accessibilityRole="button"
            accessibilityLabel="Open full thread"
            onPress={handleExpand}
            style={({ pressed }) => [styles.headerBtn, { opacity: pressed ? 0.68 : 1 }]}
          >
            <SymbolView
              name="arrow.up.left.and.arrow.down.right"
              size={15}
              tintColor={tokens.accentText}
              type="monochrome"
            />
          </Pressable>

          <Pressable
            testID="z0-thread-preview-close"
            accessibilityRole="button"
            accessibilityLabel="Close preview"
            onPress={() => {
              z0Haptics.tick();
              closeThreadPreview();
            }}
            style={({ pressed }) => [styles.headerBtn, { opacity: pressed ? 0.68 : 1 }]}
          >
            <SymbolView name="xmark" size={15} tintColor={tokens.ink} type="monochrome" />
          </Pressable>
        </View>

        <ScrollView
          ref={scrollRef}
          testID="z0-thread-preview-messages"
          style={styles.messagesScroll}
          contentContainerStyle={styles.messagesContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
        >
          {isLoading ? (
            <View style={styles.emptyState}>
              <AppActivityIndicator size={18} />
              <Text style={[styles.emptyText, { color: tintRgba(tokens.ink, 0.72) }]}>
                Loading recent turns…
              </Text>
            </View>
          ) : previewMessages.length === 0 ? (
            <View style={styles.emptyState}>
              <Text style={[styles.emptyText, { color: tintRgba(tokens.ink, 0.72) }]}>
                Type below to reply directly to this thread.
              </Text>
            </View>
          ) : (
            previewMessages.map((msg) => {
              const isUser = msg.role === "user";
              return (
                <View
                  key={msg.id}
                  style={[
                    styles.bubble,
                    isUser
                      ? {
                          alignSelf: "flex-end",
                          backgroundColor: tokens.accent,
                          borderColor: tintRgba(tokens.rimB, 0.45),
                        }
                      : {
                          alignSelf: "flex-start",
                          backgroundColor: tintRgba(tokens.ink, 0.08),
                          borderColor: tintRgba(tokens.rimA, 0.24),
                        },
                  ]}
                >
                  <Text
                    style={[styles.bubbleText, { color: isUser ? tokens.onAccent : tokens.ink }]}
                  >
                    {formatPreviewMarkdown(msg.text).map((line, lineIndex) => (
                      // oxlint-disable-next-line react/no-array-index-key -- derived from msg.text each render; lines have no identity and are never reordered
                      <Text key={lineIndex}>
                        {lineIndex > 0 ? "\n" : ""}
                        {line.bullet ? "• " : ""}
                        {line.segments.map((seg, segIndex) => (
                          // oxlint-disable-next-line react/no-array-index-key -- same derived, never-reordered segment list
                          <Text key={segIndex} style={seg.bold ? styles.bubbleBold : undefined}>
                            {seg.text}
                          </Text>
                        ))}
                      </Text>
                    ))}
                  </Text>
                  {msg.queued ? (
                    <Text style={[styles.bubbleMeta, { color: tintRgba(tokens.onAccent, 0.76) }]}>
                      Sending…
                    </Text>
                  ) : msg.streaming ? (
                    <Text style={[styles.bubbleMeta, { color: tokens.accentText }]}>
                      Streaming…
                    </Text>
                  ) : null}
                </View>
              );
            })
          )}
        </ScrollView>

        <View
          style={[
            styles.actionsBar,
            {
              flexDirection: handed.layout.flexDirection,
              borderTopColor: tintRgba(tokens.rimA, 0.24),
            },
          ]}
        >
          <Pressable
            testID="z0-thread-preview-auto-rename"
            accessibilityRole="button"
            accessibilityLabel="Auto-rename with LLM"
            disabled={isRegenerating}
            onPress={() => void handleAutoRename()}
            style={({ pressed }) => [
              styles.actionPill,
              {
                backgroundColor: tintRgba(tokens.accent, 0.18),
                borderColor: tintRgba(tokens.rimA, 0.5),
                opacity: isRegenerating ? 0.55 : pressed ? 0.72 : 1,
              },
            ]}
          >
            <SymbolView
              name="arrow.clockwise"
              size={14}
              tintColor={tokens.accentText}
              type="monochrome"
            />
            <Text numberOfLines={1} style={[styles.actionLabel, { color: tokens.accentText }]}>
              {isRegenerating ? "Renaming…" : "Auto-rename"}
            </Text>
          </Pressable>

          <Pressable
            testID="z0-thread-preview-pin"
            accessibilityRole="button"
            accessibilityLabel={isPinned ? "Unpin thread" : "Pin thread"}
            onPress={() => void handleTogglePin()}
            style={({ pressed }) => [
              styles.actionPill,
              {
                backgroundColor: tintRgba(tokens.ink, 0.08),
                borderColor: tintRgba(tokens.rimA, 0.3),
                opacity: pressed ? 0.72 : 1,
              },
            ]}
          >
            <SymbolView
              name={isPinned ? "pin.slash" : "pin"}
              size={14}
              tintColor={tokens.ink}
              type="monochrome"
            />
            <Text numberOfLines={1} style={[styles.actionLabel, { color: tokens.ink }]}>
              {isPinned ? "Unpin" : "Pin"}
            </Text>
          </Pressable>

          <Pressable
            testID="z0-thread-preview-snooze"
            accessibilityRole="button"
            accessibilityLabel="Snooze 1 hour"
            onPress={() => void handleSnooze()}
            style={({ pressed }) => [
              styles.actionPill,
              {
                backgroundColor: tintRgba(tokens.ink, 0.08),
                borderColor: tintRgba(tokens.rimA, 0.3),
                opacity: pressed ? 0.72 : 1,
              },
            ]}
          >
            <SymbolView name="clock" size={14} tintColor={tokens.ink} type="monochrome" />
            <Text numberOfLines={1} style={[styles.actionLabel, { color: tokens.ink }]}>
              1h
            </Text>
          </Pressable>

          <Pressable
            testID="z0-thread-preview-settle"
            accessibilityRole="button"
            accessibilityLabel="Settle thread"
            onPress={() => void handleSettle()}
            style={({ pressed }) => [
              styles.actionPill,
              {
                backgroundColor: tintRgba(tokens.ink, 0.08),
                borderColor: tintRgba(tokens.rimA, 0.3),
                opacity: pressed ? 0.72 : 1,
              },
            ]}
          >
            <SymbolView name="checkmark" size={14} tintColor={tokens.ink} type="monochrome" />
            <Text numberOfLines={1} style={[styles.actionLabel, { color: tokens.ink }]}>
              Settle
            </Text>
          </Pressable>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    justifyContent: "flex-end",
    paddingHorizontal: 12,
    paddingBottom: 6,
    zIndex: 40,
  },
  backdrop: {
    backgroundColor: "rgba(0,0,0,0.42)",
  },
  card: {
    borderRadius: 22,
    overflow: "hidden",
    width: "100%",
  },
  header: {
    alignItems: "center",
    paddingLeft: 12,
    paddingRight: 4,
    paddingVertical: 6,
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 15,
    fontWeight: "700",
  },
  subtitle: {
    fontSize: 11,
    fontWeight: "500",
    marginTop: 1,
  },
  headerBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
  },
  messagesScroll: {
    minHeight: 110,
    maxHeight: 280,
  },
  messagesContent: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  emptyState: {
    minHeight: 96,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 16,
  },
  emptyText: {
    fontSize: 13,
    textAlign: "center",
  },
  bubble: {
    maxWidth: "86%",
    borderRadius: 15,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  bubbleText: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  bubbleBold: {
    fontWeight: "700",
  },
  bubbleMeta: {
    fontSize: 10.5,
    fontWeight: "600",
    marginTop: 3,
  },
  actionsBar: {
    alignItems: "center",
    flexWrap: "wrap",
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  actionPill: {
    minHeight: 44,
    paddingHorizontal: 11,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  actionLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
});
