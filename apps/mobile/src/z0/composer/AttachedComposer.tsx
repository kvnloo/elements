/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Keyboard, Pressable, StyleSheet, View, type ViewInstance } from "react-native";
import Animated, { FadeInDown, FadeOutDown, ReduceMotion } from "react-native-reanimated";
import {
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  EnvironmentId,
  MessageId,
  type ModelSelection,
  type SparkItem,
  ThreadId,
  type UsageLimitsReport,
} from "@t3tools/contracts";
import { collectProviderUsageLimits, hasProviderUsageLimits } from "@t3tools/shared/usageLimits";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";

import { ComposerActionButton } from "../../components/ComposerToolbar";
import { ComposerEditor } from "../../components/ComposerEditor";
import { ComposerSurface, useComposerChrome } from "../../components/ComposerSurface";
import { ProviderIcon } from "../../components/ProviderIcon";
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
import { uuidv4 } from "../../lib/uuid";
import { useEnvironmentServerConfig, useVisibleThreadShells } from "../../state/entities";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import {
  createNewTaskDraft,
  getComposerDraftSnapshot,
  setComposerDraftText,
  setStickyComposerModelSelection,
  updateComposerDraftSettings,
  useComposerDraft,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { ComposerModelChip } from "./ComposerModelChip";
import { ComposerModelPickerSheet } from "./ComposerModelPickerSheet";
import { setZ0DefaultModelSelection, useZ0DefaultModelSelection } from "./z0DefaultModelStore";
import { runZ0ActionVisibly } from "../actions/notice";
import { useZ0Handedness } from "../gestures/useZ0Handedness";
import { ActiveFilterStrip, type ActiveFilterPill } from "../filters/ActiveFilterStrip";
import {
  composerTextToSearchQuery,
  normalizeHarnessId,
  setHomeSearchQuery,
} from "../filters/homeFilterStore";
import { Z0LIVE_ENABLED } from "../flag";
import { Z0ComposerMicButton } from "../gestures/Z0ComposerMicButton";
import { z0Haptics } from "../gestures/z0Haptics";
import { rowPressOrigin, type WindowOrigin } from "../motion/threadWindowMorph";
import type { AttachedThreadTarget } from "./attachedThreadStore";
import { KeyboardDock } from "./KeyboardDock";
import {
  detectShellTrigger,
  HOME_COMPOSER_DRAFT_KEY,
  pickHomeComposerProject,
  resolveHomeComposerIntent,
  shellMenuShells,
  shellTaskPrompt,
  type ShellName,
} from "./homeComposerIntent";
import { SparkContextChip } from "../sparks/SparkContextChip";
import { clearActiveSpark, useActiveSpark } from "../sparks/sparkContextStore";
import { buildSparkCreationPrompt } from "../sparks/sparksHelpers";
import type { ComposerCommandItem } from "../../features/threads/ComposerCommandPopover";

export { HOME_COMPOSER_DRAFT_KEY } from "./homeComposerIntent";

const USAGE_PANEL_MAX_HEIGHT = 320;
const ATTACHED_BAR_ENTERING = FadeInDown.duration(140).reduceMotion(ReduceMotion.System);
const ATTACHED_BAR_EXITING = FadeOutDown.duration(110).reduceMotion(ReduceMotion.System);

export interface AttachedComposerProps {
  readonly environmentId: EnvironmentId | null;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly selectedProjectKey: string | null;
  /** Opens a draft screen when immediate send cannot resolve a model yet. */
  readonly onOpenNewTask: (draftKey: string, title: string, origin?: WindowOrigin) => void;
  /** Opens a newly submitted thread directly after 1-tap enqueue. */
  readonly onOpenSubmittedThread?: (
    environmentId: string,
    threadId: string,
    origin?: WindowOrigin,
  ) => void;
  /** Explicitly attached thread (via row press-menu "Message here"). */
  readonly attachedThread?: AttachedThreadTarget | null;
  /** Active Spark attached from Recent Sparks Rail / Deck. */
  readonly activeSpark?: SparkItem | null;
  readonly onClearActiveSpark?: () => void;
  /** Re-opens the attached thread with an upward morph origin from this composer. */
  readonly onOpenAttached?: (target: AttachedThreadTarget, origin?: WindowOrigin) => void;
  /** Toggles the Dash-style floating popup window preview for the attached thread. */
  readonly onToggleAttachedPreview?: () => void;
  readonly onDetachAttached?: () => void;
  readonly onOpenVoice?: () => void;
  /** Active filter sheet toggle + count badge on the left slot. */
  readonly activeFilterCount?: number;
  readonly activeFilterPills?: ReadonlyArray<ActiveFilterPill>;
  readonly onOpenFilters?: () => void;
  readonly onClearAllFilters?: () => void;
  /** Active harness/bot filter hint for dynamic placeholder + target provider selection. */
  readonly activeHarnessLabel?: string | null;
  readonly activeHarnessId?: string | null;
  /** The user's shell, offered first in the `$` menu. */
  readonly preferredShell?: ShellName | null;
}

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
  const draft = useComposerDraft(HOME_COMPOSER_DRAFT_KEY);
  const [usagePanel, setUsagePanel] = useState<UsageLimitsReport | null>(null);
  const [submitting, setSubmitting] = useState(false);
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
  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
  const primary = flattenThemeColor(theme["--color-primary"], screenBg);
  const cardSurface = flattenThemeColor(theme["--color-card-alt"], screenBg);
  const primaryFg = themeColorWithContrast(theme["--color-primary-foreground"], primary, 4.5);
  const primaryText = themeColorWithContrast(theme["--color-primary-text"], cardSurface, 4.5);
  const mutedText = themeColorWithContrast(theme["--color-foreground-muted"], cardSurface, 3.2);
  // Keep bar surface above ghost-text ceiling (>= 0.96 dark / 0.98 light).
  const barBg = themeColorWithAlpha(theme["--color-card-alt"], dark ? 0.96 : 0.98);
  const barBorder = theme["--color-composer-border"] || theme["--color-border"];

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

  const stageReplyIntoAttached = async (
    target: AttachedThreadTarget,
    prompt: string,
    origin?: WindowOrigin,
  ) => {
    if (!props.onOpenAttached) return false;
    try {
      await waitForComposerDraftsLoaded();
    } catch {
      return false;
    }
    const key = scopedThreadKey(
      EnvironmentId.make(target.environmentId),
      ThreadId.make(target.threadId),
    );
    const existing = getComposerDraftSnapshot(key).text.trim();
    setComposerDraftText(key, existing.length > 0 ? `${existing}\n${prompt}` : prompt);
    setText("");
    props.onOpenAttached(target, origin ?? dockOriginRef.current);
    return true;
  };

  /**
   * Sends directly into the attached thread's outbox so replies show up immediately inside the
   * floating popup preview without leaving Home; falls back to staging in the thread draft on error.
   */
  const sendReplyIntoAttached = async (
    target: AttachedThreadTarget,
    prompt: string,
    origin?: WindowOrigin,
  ) => {
    const trimmed = prompt.trim();
    if (trimmed.length === 0 || submitting) return false;
    setSubmitting(true);
    const outboxMessage = {
      environmentId: EnvironmentId.make(target.environmentId),
      threadId: ThreadId.make(target.threadId),
      messageId: MessageId.make(uuidv4()),
      commandId: CommandId.make(uuidv4()),
      text: trimmed,
      attachments: [],
      dispatchMode: "queue" as const,
      createdAt: new Date().toISOString(),
      ...(attachedDraft.modelSelection ? { modelSelection: attachedDraft.modelSelection } : {}),
    };
    let sent = false;
    try {
      await enqueueThreadOutboxMessage(outboxMessage);
      sent = true;
    } catch {
      sent = false;
    }
    setSubmitting(false);
    if (sent) {
      setText("");
      z0Haptics.confirm();
      if (!target.previewOpen) {
        props.onToggleAttachedPreview?.();
      }
      return true;
    }
    return stageReplyIntoAttached(target, prompt, origin);
  };

  const resolveDirectSendModel = () => {
    if (!config || !project) return null;
    if (props.activeHarnessId) {
      const options = buildModelOptions(config, null, undefined, project.id);
      const preferred = options.find((option) => {
        const driver = config.providers.find(
          (p) => p.instanceId === option.selection.instanceId,
        )?.driver;
        return normalizeHarnessId(driver) === normalizeHarnessId(props.activeHarnessId);
      });
      if (preferred) return preferred.selection;
    }
    return effectiveModelSelection ?? resolveSelectableModelSelection(config, null, project.id);
  };

  const startNewTask = async (prompt: string, origin?: WindowOrigin) => {
    if (!project) {
      Dialog.alert(gt`No project`, gt`Add a project before starting a task.`);
      return;
    }
    const trimmed = prompt.trim();
    const directModel = trimmed.length > 0 ? resolveDirectSendModel() : null;

    // 1-tap send directly into the outbox & live thread when a model is available.
    if (directModel && props.onOpenSubmittedThread && trimmed.length > 0) {
      if (submitting) return;
      setSubmitting(true);
      const threadId = ThreadId.make(uuidv4());
      const resolvedOrigin = origin ?? dockOriginRef.current;
      let submitted = false;
      try {
        await enqueueThreadOutboxMessage({
          environmentId: project.environmentId,
          threadId,
          messageId: MessageId.make(uuidv4()),
          commandId: CommandId.make(uuidv4()),
          createdAt: new Date().toISOString(),
          text: trimmed,
          attachments: [],
          modelSelection: directModel,
          runtimeMode: DEFAULT_RUNTIME_MODE,
          interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
          creation: {
            projectId: project.id,
            projectTitle: project.title,
            projectCwd: project.workspaceRoot,
            workspaceMode: "local",
            branch: null,
            worktreePath: null,
          },
        });
        submitted = true;
      } catch {
        // Fall through to the draft screen if outbox enqueue fails.
      }
      setSubmitting(false);
      if (submitted) {
        setText("");
        Keyboard.dismiss();
        props.onOpenSubmittedThread(
          String(project.environmentId),
          String(threadId),
          resolvedOrigin,
        );
        return;
      }
    }

    try {
      await waitForComposerDraftsLoaded();
    } catch {
      Dialog.alert(gt`Could not start task`, gt`Drafts could not be loaded.`);
      return;
    }
    const draftKey = createNewTaskDraft({
      environmentId: project.environmentId,
      projectId: project.id,
    });
    if (effectiveModelSelection) {
      updateComposerDraftSettings(draftKey, { modelSelection: effectiveModelSelection });
    }
    setComposerDraftText(draftKey, prompt);
    setText("");
    props.onOpenNewTask(draftKey, project.title, origin ?? dockOriginRef.current);
  };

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
              <SymbolView name="arrow.up.circle" size={16} tintColor={primary} type="monochrome" />
              <Text
                numberOfLines={1}
                ellipsizeMode="tail"
                style={{ flex: 1, fontSize: 12, color: foregroundColor }}
              >
                {`New chat${props.activeHarnessLabel ? ` (${props.activeHarnessLabel})` : project ? ` in ${project.title}` : ""}: "${trimmedText}"`}
              </Text>
              <Text style={{ fontSize: 11, fontWeight: "700", color: primaryText }}>Send</Text>
            </Pressable>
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
            <Animated.View
              entering={ATTACHED_BAR_ENTERING}
              exiting={ATTACHED_BAR_EXITING}
              testID="attached-composer-target-bar"
              style={{
                minHeight: 46,
                flexDirection: handed.layout.flexDirection,
                alignItems: "center",
                paddingHorizontal: 8,
                gap: 6,
                backgroundColor: themeColorWithAlpha(primary, dark ? 0.14 : 0.08),
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: barBorder,
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  attached.previewOpen ? gt`Open full thread` : gt`Preview attached thread`
                }
                onPress={(event) => {
                  z0Haptics.tick();
                  if (!attached.previewOpen && props.onToggleAttachedPreview) {
                    props.onToggleAttachedPreview();
                  } else {
                    props.onOpenAttached?.(
                      attached,
                      rowPressOrigin(event.nativeEvent, 44) ?? dockOriginRef.current,
                    );
                  }
                }}
                style={({ pressed }) => ({
                  flex: 1,
                  minWidth: 0,
                  minHeight: 44,
                  flexDirection: handed.layout.flexDirection,
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 4,
                  opacity: pressed ? 0.72 : 1,
                })}
              >
                <View
                  testID="attached-composer-icon"
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: themeColorWithAlpha(primary, 0.45),
                    backgroundColor: themeColorWithAlpha(primary, dark ? 0.2 : 0.14),
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {attached.providerDriver ? (
                    <ProviderIcon
                      provider={attached.providerDriver}
                      iconUrl={attached.providerIconUrl}
                      size={15}
                    />
                  ) : (
                    <SymbolView
                      name="bubble.left"
                      size={14}
                      tintColor={primaryText}
                      type="monochrome"
                    />
                  )}
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    className="text-xs font-t3-semibold text-foreground"
                  >
                    {attached.title}
                  </Text>
                  <Text
                    numberOfLines={1}
                    className="text-[10px] font-t3-medium"
                    style={{ color: primaryText }}
                  >
                    {attached.previewOpen
                      ? gt`Attached · tap to expand`
                      : gt`Attached · tap to preview`}
                  </Text>
                </View>
                <SymbolView
                  name={attached.previewOpen ? "arrow.up.left.and.arrow.down.right" : "eye"}
                  size={13}
                  tintColor={primaryText}
                  type="monochrome"
                />
              </Pressable>
              <Pressable
                testID="attached-composer-detach"
                accessibilityRole="button"
                accessibilityLabel={gt`Detach from thread`}
                onPress={() => {
                  z0Haptics.tick();
                  props.onDetachAttached?.();
                }}
                style={({ pressed }) => ({
                  width: 44,
                  height: 44,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: pressed ? 0.68 : 1,
                })}
              >
                <SymbolView
                  name="xmark"
                  size={14}
                  tintColor={theme["--color-icon-muted"]}
                  type="monochrome"
                />
              </Pressable>
            </Animated.View>
          ) : null}
          <View
            style={{
              flexDirection: handed.layout.flexDirection,
              alignItems: "flex-end",
              paddingTop: attached ? 4 : 0,
            }}
          >
            {props.onOpenFilters ? (
              <Pressable
                testID="home-filter-button"
                accessibilityRole="button"
                accessibilityLabel={
                  filterCount > 0 ? `Filters (${filterCount} active)` : "Filter threads"
                }
                onPress={() => {
                  z0Haptics.tick();
                  props.onOpenFilters?.();
                }}
                style={({ pressed }) => ({
                  width: 44,
                  minHeight: 44,
                  height: usesLargeControls ? 44 : 40,
                  alignItems: "center",
                  justifyContent: "center",
                  marginLeft: 4,
                  opacity: pressed ? 0.65 : 1,
                })}
              >
                <View
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 17,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor:
                      filterCount > 0 ? themeColorWithAlpha(primary, 0.2) : "transparent",
                    borderWidth: filterCount > 0 ? 1 : 0,
                    borderColor: filterCount > 0 ? primary : "transparent",
                  }}
                >
                  <SymbolView
                    name={
                      filterCount > 0
                        ? "line.3.horizontal.decrease.circle.fill"
                        : "line.3.horizontal.decrease"
                    }
                    size={18}
                    tintColor={filterCount > 0 ? primary : theme["--color-icon-muted"]}
                    type="monochrome"
                  />
                  {filterCount > 0 ? (
                    <View
                      style={{
                        position: "absolute",
                        top: -3,
                        right: -3,
                        minWidth: 16,
                        height: 16,
                        borderRadius: 8,
                        paddingHorizontal: 3,
                        backgroundColor: primary,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: 10, fontWeight: "700", color: primaryFg }}>
                        {filterCount}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </Pressable>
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
