/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Keyboard, Pressable, View, type ViewInstance } from "react-native";
import Animated from "react-native-reanimated";
import {
  EnvironmentId,
  type ModelSelection,
  ThreadId,
  type UsageLimitsReport,
} from "@t3tools/contracts";
import { collectProviderUsageLimits, hasProviderUsageLimits } from "@t3tools/shared/usageLimits";

import { ComposerActionButton } from "../../components/ComposerToolbar";
import { ComposerEditor } from "../../components/ComposerEditor";
import { ComposerSurface, useComposerChrome } from "../../components/ComposerSurface";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import * as Dialog from "../../components/ui/Dialog";
import { ComposerCommandPopover } from "../../features/threads/ComposerCommandPopover";
import { ComposerPopoverAnchor } from "../../features/threads/ComposerPopoverAnchor";
import { ComposerUsageLimits } from "../../features/threads/ComposerUsageLimits";
import { useComposerCommandMenu } from "../../features/threads/use-composer-command-menu";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useComposerTextRole } from "../../features/settings/appearance/useScaledTextRole";
import { useVoiceInputController } from "../../features/voice-input/useVoiceInputController";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { buildModelOptions, resolveSelectableModelSelection } from "../../lib/modelOptions";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import { useEnvironmentServerConfig, useVisibleThreadShells } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import {
  getComposerDraftSnapshot,
  setComposerDraftText,
  setStickyComposerModelSelection,
  updateComposerDraftSettings,
  useComposerDraft,
} from "../../state/use-composer-drafts";
import type { AttachedComposerProps } from "./AttachedComposerProps";
import { ATTACHED_BAR_ENTERING, ATTACHED_BAR_EXITING } from "./attachedBarMotion";
import { AttachedTargetBar } from "./AttachedTargetBar";
import { HomeFilterButton } from "./HomeFilterButton";
import { useAttachedComposerSend } from "./useAttachedComposerSend";
import { ComposerModelChip } from "./ComposerModelChip";
import { ComposerModelPickerSheet } from "./ComposerModelPickerSheet";
import { setZ0DefaultModelSelection, useZ0DefaultModelSelection } from "./z0DefaultModelStore";
import { runZ0ActionVisibly } from "../actions/notice";
import { resolveDockColors } from "../dock/dockTokens";
import { useZ0Handedness } from "../gestures/useZ0Handedness";
import { ActiveFilterStrip } from "../filters/ActiveFilterStrip";
import { composerTextToSearchQuery, setHomeSearchQuery } from "../filters/homeFilterStore";
import { Z0LIVE_ENABLED } from "../flag";
import { Z0ComposerMicButton } from "../gestures/Z0ComposerMicButton";
import { MOBILE_TYPOGRAPHY } from "../../lib/typography";
import { z0Haptics } from "../gestures/z0Haptics";
import type { WindowOrigin } from "../motion/threadWindowMorph";
import { KeyboardDock } from "./KeyboardDock";
import {
  detectShellTrigger,
  HOME_COMPOSER_DRAFT_KEY,
  pickHomeComposerProject,
  resolveHomeComposerIntent,
  shellMenuShells,
  shellTaskPrompt,
} from "./homeComposerIntent";
import { SparkContextChip } from "../sparks/SparkContextChip";
import { clearActiveSpark, useActiveSpark } from "../sparks/sparkContextStore";
import { buildSparkCreationPrompt } from "../sparks/sparksHelpers";
import {
  openMobileTopicInsights,
  triggerMobileAskAiSearch,
} from "../threadIntel/mobileThreadIntelStore";
import type { ComposerCommandItem } from "../../features/threads/ComposerCommandPopover";

export { HOME_COMPOSER_DRAFT_KEY } from "./homeComposerIntent";

const USAGE_PANEL_MAX_HEIGHT = 320;

export type { AttachedComposerProps } from "./AttachedComposerProps";

const EDITOR_MIN_HEIGHT = 40;
const EDITOR_MAX_HEIGHT = 120;

/**
 * Unified permanent Home bottom composer: Filter button, live Search/Message input,
 * shared `Z0ComposerMicButton`, and 1-tap Send.
 */
export function AttachedComposer(props: AttachedComposerProps) {
  const handed = useZ0Handedness();
  const gt = useGT();
  const storeSpark = useActiveSpark();
  const activeSpark = props.activeSpark !== undefined ? props.activeSpark : storeSpark;
  const clearSpark = props.onClearActiveSpark ?? clearActiveSpark;
  const { usesLargeControls, paddingVertical } = useComposerChrome();
  const threadShells = useVisibleThreadShells();
  const config = useEnvironmentServerConfig(props.environmentId);
  const threadIntelEnvironmentId =
    props.threadIntelEnvironmentId !== undefined
      ? props.threadIntelEnvironmentId
      : props.environmentId;
  const canAskAi = useAtomValue(
    serverEnvironment.threadIntelAskSearch.permissionAtom(threadIntelEnvironmentId),
  );
  const canOpenTopicPm = useAtomValue(
    serverEnvironment.threadIntelTopicInsights.permissionAtom(threadIntelEnvironmentId),
  );
  const draft = useComposerDraft(HOME_COMPOSER_DRAFT_KEY);
  const [usagePanel, setUsagePanel] = useState<UsageLimitsReport | null>(null);
  const [editorTouched, setEditorTouched] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the keyboard to clear touch tint
  useEffect(() => {
    const sub = Keyboard.addListener("keyboardDidHide", () => setEditorTouched(false));
    return () => sub.remove();
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- timer clears the touch tint when no keyboard follows (unfocused display)
  useEffect(() => {
    if (!editorTouched) return;
    const id = setTimeout(() => setEditorTouched(false), 600);
    return () => clearTimeout(id);
  }, [editorTouched]);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  // Mount the sheet on first open only: keeps the close animation, skips cold-Home work.
  const [modelPickerMounted, setModelPickerMounted] = useState(false);
  if (modelPickerOpen && !modelPickerMounted) setModelPickerMounted(true);
  const z0DefaultModel = useZ0DefaultModelSelection();
  // The native editor has no intrinsic height (minHeight 0), so the host must size it.
  const [editorHeight, setEditorHeight] = useState(EDITOR_MIN_HEIGHT);
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const foregroundColor = theme["--color-foreground"];
  const bodyText = useComposerTextRole();
  const dockRef = useRef<ViewInstance>(null);
  const dockOriginRef = useRef<WindowOrigin | undefined>(undefined);

  const dark = themeAppearance === "dark";
  const dockColors = resolveDockColors(theme, dark);
  const primary = flattenThemeColor(theme["--color-primary"], dockColors.screen);
  const cardSurface = dockColors.background;
  const primaryFg = themeColorWithContrast(theme["--color-primary-foreground"], primary, 4.5);
  const primaryText = themeColorWithContrast(theme["--color-primary-text"], cardSurface, 4.5);
  const mutedText = themeColorWithContrast(theme["--color-foreground-muted"], cardSurface, 3.2);
  // Keep bar surface above ghost-text ceiling (>= 0.96 dark / 0.98 light).
  const barBg = themeColorWithAlpha(theme["--color-card-alt"], dark ? 0.96 : 0.98);
  // Same hairline as the main dock, so the bar and the dock read as one family.
  const barBorder = dockColors.border;

  const providers = config?.providers ?? [];
  const sources = config?.usageLimitSources ?? [];
  const selectedProviderStatus =
    providers.find((provider) => hasProviderUsageLimits(provider.driver, providers, sources)) ??
    null;
  const usageLimitsOffered = selectedProviderStatus !== null;
  const attached = props.attachedThread ?? null;
  const attachedDraftKey = attached
    ? scopedThreadKey(EnvironmentId.make(attached.environmentId), ThreadId.make(attached.threadId))
    : null;
  const attachedDraft = useComposerDraft(attachedDraftKey ?? HOME_COMPOSER_DRAFT_KEY);
  const attachedThreadShell = attached
    ? (threadShells.find(
        (candidate) =>
          String(candidate.environmentId) === attached.environmentId &&
          String(candidate.id) === attached.threadId,
      ) ?? null)
    : null;
  const project = pickHomeComposerProject({
    projects: props.projects,
    threads: threadShells,
    selectedEnvironmentId: props.environmentId,
    selectedProjectKey: props.selectedProjectKey,
    keyOf: (candidate) => scopedProjectKey(candidate.environmentId, candidate.id),
  });
  const selectableDefault = resolveSelectableModelSelection(
    config,
    z0DefaultModel,
    project?.id ?? null,
  );
  const modelOptions = buildModelOptions(
    config,
    attachedThreadShell?.modelSelection ?? selectableDefault,
    undefined,
    project?.id ?? null,
  );
  const effectiveModelSelection: ModelSelection | null = attached
    ? (attachedDraft.modelSelection ?? attachedThreadShell?.modelSelection ?? selectableDefault)
    : (selectableDefault ??
      modelOptions.find((option) => option.isDefault && !option.isUnavailable)?.selection ??
      modelOptions.find((option) => !option.isUnavailable)?.selection ??
      null);
  const selectedModelOption =
    modelOptions.find(
      (option) =>
        effectiveModelSelection !== null &&
        option.selection.instanceId === effectiveModelSelection.instanceId &&
        option.selection.model === effectiveModelSelection.model,
    ) ?? null;

  const setText = (text: string) => {
    setComposerDraftText(HOME_COMPOSER_DRAFT_KEY, text);
    setHomeSearchQuery(activeSpark ? "" : composerTextToSearchQuery(text));
  };

  const measureDockOrigin = () => {
    dockRef.current?.measureInWindow((_x: number, y: number, _w: number, h: number) => {
      if (Number.isFinite(y) && h > 0) dockOriginRef.current = { y, height: h };
    });
  };

  const openUsageLimits = () => {
    const report =
      selectedProviderStatus === null
        ? null
        : collectProviderUsageLimits(
            selectedProviderStatus.instanceId,
            providers,
            sources,
            // oxlint-disable-next-line react/purity -- runs in an event handler (oxc#27309)
            Date.now(),
          );
    setUsagePanel(report ?? null);
    if (!report) {
      Dialog.alert(
        gt`Usage limits unavailable`,
        gt`This provider does not currently report limits.`,
      );
    }
    return report !== null;
  };

  const { submitting, sendReplyIntoAttached, startNewTask } = useAttachedComposerSend({
    props,
    config,
    project,
    attachedDraft,
    effectiveModelSelection,
    dockOriginRef,
    setText,
  });

  const composerMenu = useComposerCommandMenu({
    projects: props.projects,
    draftMessage: draft.text,
    ownerKey: HOME_COMPOSER_DRAFT_KEY,
    environmentId: props.environmentId,
    threadShells,
    projectCwd: project?.workspaceRoot ?? null,
    selectedProviderStatus,
    hasThread: true,
    hasCompactableConversation: false,
    onChangeDraftMessage: setText,
    offersUsageLimits: usageLimitsOffered,
    onUsageLimits: usageLimitsOffered ? openUsageLimits : undefined,
    onOpenModelPicker: () => void startNewTask(""),
  });

  const voiceInput = useVoiceInputController({
    ownerKey: HOME_COMPOSER_DRAFT_KEY,
    label: gt`Home`,
    readDraftMessage: () => getComposerDraftSnapshot(HOME_COMPOSER_DRAFT_KEY).text,
    selection: composerMenu.selection,
    hidden: false,
    onChangeDraftMessage: setText,
    onChangeSelection: composerMenu.onSelectionChange,
  });

  const submit = () => {
    const intent = resolveHomeComposerIntent(draft.text, props.preferredShell ?? null);
    if (intent.kind === "usage") {
      if (openUsageLimits()) setText("");
    } else if (intent.kind === "z0-action") {
      if (runZ0ActionVisibly(intent.action.id, intent.action.raw).ok) setText("");
    } else if (intent.kind === "shell") {
      const prompt = shellTaskPrompt(intent.shell, intent.command);
      if (props.attachedThread) {
        void sendReplyIntoAttached(props.attachedThread, prompt);
      } else {
        void startNewTask(prompt);
      }
    } else if (activeSpark) {
      const sparkPrompt = buildSparkCreationPrompt(activeSpark, draft.text);
      clearSpark();
      if (props.attachedThread) {
        void sendReplyIntoAttached(props.attachedThread, sparkPrompt);
      } else {
        void startNewTask(sparkPrompt);
      }
    } else if (intent.kind === "new-task") {
      if (props.attachedThread) {
        void sendReplyIntoAttached(props.attachedThread, intent.prompt);
      } else {
        void startNewTask(intent.prompt);
      }
    }
  };

  const shellTrigger = detectShellTrigger(draft.text);
  const shellItems: ComposerCommandItem[] = shellTrigger
    ? shellMenuShells(shellTrigger.query, props.preferredShell ?? null).map((shell) => ({
        id: `shell:${shell}`,
        type: "slash-command" as const,
        command: shell,
        label: `$${shell}`,
        description: gt`Run a command in ${shell}`,
      }))
    : [];
  const hasShellMenu = shellItems.length > 0;
  const hasMenu = !shellTrigger && composerMenu.trigger !== null && composerMenu.items.length > 0;
  const trimmedText = draft.text.trim();
  const liveIntent = resolveHomeComposerIntent(draft.text, props.preferredShell ?? null);
  const showSendPreview =
    !attached &&
    !activeSpark &&
    !hasMenu &&
    !hasShellMenu &&
    liveIntent.kind === "new-task" &&
    trimmedText.length > 0;
  const filterCount = props.activeFilterCount ?? 0;
  const placeholder = activeSpark
    ? "What does this inspire you to create?"
    : attached
      ? gt`Reply to ${{ title: attached.title }}`
      : props.activeHarnessLabel
        ? `Search or message ${props.activeHarnessLabel}`
        : "Search or message…";

  return (
    <KeyboardDock style={{ paddingHorizontal: 12, paddingTop: 6 }}>
      {usagePanel && props.environmentId ? (
        <View style={{ paddingBottom: 8 }}>
          <ComposerUsageLimits
            report={usagePanel}
            environmentId={props.environmentId}
            maxHeight={USAGE_PANEL_MAX_HEIGHT}
            onClose={() => setUsagePanel(null)}
          />
        </View>
      ) : null}
      <View
        ref={dockRef}
        onLayout={measureDockOrigin}
        testID="attached-composer"
        style={{ position: "relative", width: "100%" }}
      >
        {hasShellMenu ? (
          <ComposerPopoverAnchor>
            <ComposerCommandPopover
              items={shellItems}
              triggerKind="slash-command"
              isLoading={false}
              error={null}
              onSelect={(item) => {
                if (item.type === "slash-command") setText(`$${item.command} `);
              }}
            />
          </ComposerPopoverAnchor>
        ) : null}
        {hasMenu && composerMenu.trigger ? (
          <ComposerPopoverAnchor>
            <ComposerCommandPopover
              items={composerMenu.items}
              triggerKind={composerMenu.trigger.kind}
              isLoading={composerMenu.isLoading}
              error={composerMenu.error}
              onSelect={composerMenu.onSelect}
            />
          </ComposerPopoverAnchor>
        ) : null}
        {props.activeFilterPills &&
        props.activeFilterPills.length > 0 &&
        props.onClearAllFilters ? (
          <ActiveFilterStrip pills={props.activeFilterPills} onClearAll={props.onClearAllFilters} />
        ) : null}
        {showSendPreview ? (
          <Animated.View
            entering={ATTACHED_BAR_ENTERING}
            exiting={ATTACHED_BAR_EXITING}
            testID="home-send-preview-bar"
            style={{
              marginBottom: 6,
              gap: 6,
            }}
          >
            {trimmedText.length >= 2 && threadIntelEnvironmentId && (canAskAi || canOpenTopicPm) ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                {canAskAi ? (
                  <Pressable
                    testID="home-composer-ask-ai"
                    accessibilityRole="button"
                    accessibilityLabel={gt`Ask AI to find threads matching ${{ query: trimmedText }}`}
                    onPress={() => {
                      z0Haptics.tick();
                      Keyboard.dismiss();
                      triggerMobileAskAiSearch(trimmedText);
                    }}
                    style={({ pressed }) => ({
                      flex: 1,
                      minHeight: 40,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: themeColorWithAlpha(primary, 0.55),
                      backgroundColor: barBg,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 6,
                      paddingHorizontal: 10,
                      opacity: pressed ? 0.75 : 1,
                    })}
                  >
                    <SymbolView name="star.fill" size={13} tintColor={primary} type="monochrome" />
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: MOBILE_TYPOGRAPHY.caption.fontSize,
                        fontWeight: "700",
                        color: foregroundColor,
                      }}
                    >
                      {gt`Ask AI to find`}
                    </Text>
                  </Pressable>
                ) : null}
                {canOpenTopicPm ? (
                  <Pressable
                    testID="home-composer-topic-pm"
                    accessibilityRole="button"
                    accessibilityLabel={gt`Open Topic PM insights for ${{ topic: trimmedText }}`}
                    onPress={() => {
                      z0Haptics.tick();
                      Keyboard.dismiss();
                      openMobileTopicInsights({
                        topic: trimmedText,
                        environmentId: threadIntelEnvironmentId,
                        ...(props.threadIntelProjectIds && props.threadIntelProjectIds.length > 0
                          ? { projectIds: props.threadIntelProjectIds }
                          : {}),
                      });
                    }}
                    style={({ pressed }) => ({
                      minHeight: 40,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: barBorder,
                      backgroundColor: barBg,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 6,
                      paddingHorizontal: 12,
                      opacity: pressed ? 0.75 : 1,
                    })}
                  >
                    <SymbolView
                      name="target"
                      size={13}
                      tintColor={foregroundColor}
                      type="monochrome"
                    />
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: MOBILE_TYPOGRAPHY.caption.fontSize,
                        fontWeight: "700",
                        color: foregroundColor,
                      }}
                    >
                      {gt`Topic PM`}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
            <View
              style={{
                minHeight: 38,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: barBorder,
                backgroundColor: barBg,
                flexDirection: "row",
                alignItems: "center",
                paddingHorizontal: 12,
                gap: 8,
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Start new chat: ${trimmedText}`}
                disabled={submitting}
                onPress={submit}
                style={({ pressed }) => ({
                  flex: 1,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingVertical: 8,
                  opacity: pressed ? 0.72 : 1,
                })}
              >
                <SymbolView
                  name="arrow.up.circle"
                  size={16}
                  tintColor={primary}
                  type="monochrome"
                />
                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  style={{
                    flex: 1,
                    fontSize: MOBILE_TYPOGRAPHY.caption.fontSize,
                    color: foregroundColor,
                  }}
                >
                  {`New chat${props.activeHarnessLabel ? ` (${props.activeHarnessLabel})` : project ? ` in ${project.title}` : ""}: "${trimmedText}"`}
                </Text>
                <Text
                  style={{
                    fontSize: MOBILE_TYPOGRAPHY.micro.fontSize,
                    fontWeight: "700",
                    color: primaryText,
                  }}
                >
                  Send
                </Text>
              </Pressable>
            </View>
          </Animated.View>
        ) : null}
        {activeSpark ? (
          <SparkContextChip
            spark={activeSpark}
            onClear={() => {
              clearSpark();
              setHomeSearchQuery(composerTextToSearchQuery(draft.text));
            }}
          />
        ) : null}
        <ComposerSurface
          animateLayout={false}
          style={{
            borderRadius: attached ? 22 : usesLargeControls ? 31 : 27,
            borderCurve: "circular",
            overflow: "hidden",
            paddingTop: attached ? 0 : paddingVertical,
            paddingBottom: paddingVertical,
          }}
        >
          {attached ? (
            <AttachedTargetBar
              attached={attached}
              flexDirection={handed.layout.flexDirection}
              dark={dark}
              primary={primary}
              primaryText={primaryText}
              barBorder={barBorder}
              iconMuted={theme["--color-icon-muted"]}
              dockOriginRef={dockOriginRef}
              onToggleAttachedPreview={props.onToggleAttachedPreview}
              onOpenAttached={props.onOpenAttached}
              onDetachAttached={props.onDetachAttached}
            />
          ) : null}
          <View
            style={{
              flexDirection: handed.layout.flexDirection,
              alignItems: "flex-end",
              paddingTop: attached ? 4 : 0,
            }}
          >
            {props.onOpenFilters ? (
              <HomeFilterButton
                filterCount={filterCount}
                usesLargeControls={usesLargeControls}
                primary={primary}
                primaryFg={primaryFg}
                iconMuted={theme["--color-icon-muted"]}
                onPress={props.onOpenFilters}
              />
            ) : null}
            <View
              testID="attached-composer-editor"
              // Touch-down feedback: tint the field the instant a finger lands, before the native
              // editor takes focus and the keyboard animates in. Cleared when the keyboard hides.
              onTouchStartCapture={() => setEditorTouched(true)}
              style={{
                flex: 1,
                minWidth: 0,
                borderRadius: 18,
                backgroundColor: editorTouched ? themeColorWithAlpha(primary, 0.12) : "transparent",
                paddingLeft: props.onOpenFilters ? 4 : 14,
                paddingRight: 4,
              }}
            >
              <ComposerEditor
                style={{ flex: 1, minHeight: EDITOR_MIN_HEIGHT, height: editorHeight }}
                contentInsetVertical={6}
                singleLineCentered={editorHeight <= EDITOR_MIN_HEIGHT}
                onContentSizeChange={(size) =>
                  setEditorHeight(
                    Math.min(
                      EDITOR_MAX_HEIGHT,
                      Math.max(EDITOR_MIN_HEIGHT, Math.ceil(size.height) + 12),
                    ),
                  )
                }
                textStyle={{ ...bodyText, color: foregroundColor }}
                draftKey={HOME_COMPOSER_DRAFT_KEY}
                environmentId={props.environmentId ?? undefined}
                value={draft.text}
                multiline
                placeholder={placeholder}
                skills={composerMenu.skills}
                selection={composerMenu.selection}
                onChangeText={setText}
                onSelectionChange={composerMenu.onSelectionChange}
              />
            </View>
            {draft.text.length > 0 ? (
              <Pressable
                testID="home-composer-clear"
                accessibilityRole="button"
                accessibilityLabel={gt`Clear search`}
                onPress={() => {
                  z0Haptics.tick();
                  setText("");
                }}
                style={({ pressed }) => ({
                  width: 32,
                  height: 44,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: pressed ? 0.6 : 1,
                })}
              >
                <SymbolView
                  name="xmark.circle.fill"
                  size={16}
                  tintColor={mutedText}
                  type="monochrome"
                />
              </Pressable>
            ) : null}
            {props.onOpenVoice ? (
              <Z0ComposerMicButton
                size={usesLargeControls ? "large" : "regular"}
                state={voiceInput.state}
                isDictationAvailable={voiceInput.isAvailable}
                dictationAvailability={voiceInput.dictationAvailability}
                liveVoiceEnabled={Z0LIVE_ENABLED}
                disabled={submitting}
                onStartDictation={voiceInput.start}
                onCancelDictation={voiceInput.cancel}
                onStartLiveVoice={props.onOpenVoice}
              />
            ) : null}
            <ComposerActionButton
              size={usesLargeControls ? "large" : "regular"}
              accessibilityLabel={gt`Send`}
              icon="arrow.up"
              disabled={(trimmedText === "" && !activeSpark) || submitting}
              onPress={submit}
            />
          </View>
          {Z0LIVE_ENABLED ? (
            <View
              style={{
                flexDirection: handed.layout.flexDirection,
                alignItems: "center",
                justifyContent: "space-between",
                paddingHorizontal: 10,
                paddingTop: 2,
                paddingBottom: 2,
              }}
            >
              <ComposerModelChip
                option={selectedModelOption}
                fallbackLabel={effectiveModelSelection?.model ?? null}
                onPress={() => setModelPickerOpen(true)}
              />
            </View>
          ) : null}
        </ComposerSurface>
      </View>
      {modelPickerMounted ? (
        <ComposerModelPickerSheet
          visible={modelPickerOpen}
          options={modelOptions}
          selected={effectiveModelSelection}
          targetLabel={
            attached
              ? gt`Updating: ${{ title: attached.title }}`
              : project
                ? gt`Default for new chats in ${{ project: project.title }}`
                : gt`Default harness & model`
          }
          onSelect={(option) => {
            if (attachedDraftKey) {
              updateComposerDraftSettings(attachedDraftKey, { modelSelection: option.selection });
            } else {
              setZ0DefaultModelSelection(option.selection);
              setStickyComposerModelSelection(option.selection);
            }
          }}
          onClose={() => setModelPickerOpen(false)}
        />
      ) : null}
    </KeyboardDock>
  );
}
