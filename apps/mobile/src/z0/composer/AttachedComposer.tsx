import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View, type ViewInstance } from "react-native";
import Animated, { FadeInDown, FadeOutDown, ReduceMotion } from "react-native-reanimated";
import {
  EnvironmentId,
  ThreadId,
  type ModelSelection,
  type UsageLimitsReport,
} from "@t3tools/contracts";
import { collectProviderUsageLimits, hasProviderUsageLimits } from "@t3tools/shared/usageLimits";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";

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
import { buildModelOptions, resolveSelectableModelSelection } from "../../lib/modelOptions";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import { useEnvironmentServerConfig, useVisibleThreadShells } from "../../state/entities";
import {
  createNewTaskDraft,
  getComposerDraftSnapshot,
  setComposerDraftText,
  setStickyComposerModelSelection,
  updateComposerDraftSettings,
  useComposerDraft,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { Z0LIVE_ENABLED } from "../flag";
import { ComposerModelChip } from "./ComposerModelChip";
import { ComposerModelPickerSheet } from "./ComposerModelPickerSheet";
import { setZ0DefaultModelSelection, useZ0DefaultModelSelection } from "./z0DefaultModelStore";
import { runZ0ActionVisibly } from "../actions/notice";
import { rowPressOrigin, type WindowOrigin } from "../motion/threadWindowMorph";
import type { AttachedThreadTarget } from "./attachedThreadStore";
import { KeyboardDock } from "./KeyboardDock";
import {
  detectShellTrigger,
  pickHomeComposerProject,
  resolveHomeComposerIntent,
  shellMenuShells,
  shellTaskPrompt,
  type ShellName,
} from "./homeComposerIntent";
import type { ComposerCommandItem } from "../../features/threads/ComposerCommandPopover";

/** The home composer's own draft; a new task gets its own draft key when a prompt is sent. */
export const HOME_COMPOSER_DRAFT_KEY = "z0-home-composer";

const USAGE_PANEL_MAX_HEIGHT = 320;
const ATTACHED_BAR_ENTERING = FadeInDown.duration(140).reduceMotion(ReduceMotion.System);
const ATTACHED_BAR_EXITING = FadeOutDown.duration(110).reduceMotion(ReduceMotion.System);

export interface AttachedComposerProps {
  readonly environmentId: EnvironmentId | null;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly selectedProjectKey: string | null;
  /** Opens the new-task draft the prompt was seeded into. */
  readonly onOpenNewTask: (draftKey: string, title: string, origin?: WindowOrigin) => void;
  /** Last opened/selected thread attached to this bottom composer, Dash style. */
  readonly attachedThread?: AttachedThreadTarget | null;
  /** Re-opens the attached thread with an upward morph origin from this composer. */
  readonly onOpenAttached?: (target: AttachedThreadTarget, origin?: WindowOrigin) => void;
  readonly onDetachAttached?: () => void;
  readonly onOpenVoice?: () => void;
  /** The user's shell, offered first in the `$` menu. */
  readonly preferredShell?: ShellName | null;
}

const EDITOR_MIN_HEIGHT = 40;
const EDITOR_MAX_HEIGHT = 120;

/**
 * Permanent composer docked under the home list (Dash AttachedComposer on KeyboardDock).
 * Matches `ThreadComposer`'s surface and spacing tokens, offers quick Voice access, and when
 * attached to a recent thread lets users Open, Reply, or Detach cleanly.
 */
export function AttachedComposer(props: AttachedComposerProps) {
  const gt = useGT();
  const { usesLargeControls, paddingVertical } = useComposerChrome();
  const threadShells = useVisibleThreadShells();
  const config = useEnvironmentServerConfig(props.environmentId);
  const draft = useComposerDraft(HOME_COMPOSER_DRAFT_KEY);
  const [usagePanel, setUsagePanel] = useState<UsageLimitsReport | null>(null);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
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
  const primaryText = themeColorWithContrast(theme["--color-primary-text"], cardSurface, 4.5);
  const barBg = themeColorWithAlpha(theme["--color-card-alt"], dark ? 0.92 : 0.96);
  const barBorder = theme["--color-composer-border"] || theme["--color-border"];

  const providers = config?.providers ?? [];
  const sources = config?.usageLimitSources ?? [];
  // Home has no thread, so no model selection: use the first provider that reports limits.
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

  const setText = (text: string) => setComposerDraftText(HOME_COMPOSER_DRAFT_KEY, text);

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

  const startNewTask = async (prompt: string, origin?: WindowOrigin) => {
    if (!project) {
      Dialog.alert(gt`No project`, gt`Add a project before starting a task.`);
      return;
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
    // `hasThread` gates provider commands that need a thread; `/usage-limits` is not one of them here.
    hasThread: true,
    hasCompactableConversation: false,
    onChangeDraftMessage: setText,
    offersUsageLimits: usageLimitsOffered,
    onUsageLimits: usageLimitsOffered ? openUsageLimits : undefined,
    // Model choice lives in the new-task flow; `/model` hands over to it.
    onOpenModelPicker: () => void startNewTask(""),
  });

  const submit = () => {
    const intent = resolveHomeComposerIntent(draft.text, props.preferredShell ?? null);
    if (intent.kind === "usage") {
      if (openUsageLimits()) setText("");
    } else if (intent.kind === "z0-action") {
      // A refused command stays in the box so a typo is fixable; a done one clears it.
      if (runZ0ActionVisibly(intent.action.id, intent.action.raw).ok) setText("");
    } else if (intent.kind === "shell") {
      const prompt = shellTaskPrompt(intent.shell, intent.command);
      if (props.attachedThread && props.onOpenAttached) {
        void stageReplyIntoAttached(props.attachedThread, prompt);
      } else {
        void startNewTask(prompt);
      }
    } else if (intent.kind === "new-task") {
      if (props.attachedThread && props.onOpenAttached) {
        void stageReplyIntoAttached(props.attachedThread, intent.prompt);
      } else {
        void startNewTask(intent.prompt);
      }
    }
  };

  // A leading `$` is the shell menu; `$` after text stays the skill trigger of `composerMenu`.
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
        {attached ? (
          <Animated.View
            entering={ATTACHED_BAR_ENTERING}
            exiting={ATTACHED_BAR_EXITING}
            testID="attached-composer-target-bar"
            style={{
              marginBottom: 6,
              minHeight: 44,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: barBorder,
              backgroundColor: barBg,
              flexDirection: "row",
              alignItems: "center",
              paddingLeft: 12,
              paddingRight: 4,
              gap: 8,
            }}
          >
            <View
              style={{
                width: 7,
                height: 7,
                borderRadius: 3.5,
                backgroundColor: primary,
              }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Open attached thread`}
              onPress={(event) =>
                props.onOpenAttached?.(
                  attached,
                  rowPressOrigin(event.nativeEvent, 44) ?? dockOriginRef.current,
                )
              }
              style={({ pressed }) => ({
                flex: 1,
                minWidth: 0,
                minHeight: 44,
                justifyContent: "center",
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Text
                numberOfLines={1}
                ellipsizeMode="tail"
                className="text-xs font-t3-medium text-foreground"
              >
                {attached.title}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Open attached thread`}
              onPress={(event) =>
                props.onOpenAttached?.(
                  attached,
                  rowPressOrigin(event.nativeEvent, 44) ?? dockOriginRef.current,
                )
              }
              style={({ pressed }) => ({
                minHeight: 44,
                paddingHorizontal: 10,
                justifyContent: "center",
                opacity: pressed ? 0.68 : 1,
              })}
            >
              <Text className="text-xs font-t3-bold" style={{ color: primaryText }}>
                {gt`Open`}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Detach from thread`}
              onPress={props.onDetachAttached}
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
        <ComposerSurface
          animateLayout={false}
          style={{
            borderRadius: usesLargeControls ? 31 : 27,
            borderCurve: "circular",
            overflow: "hidden",
            paddingVertical,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "flex-end" }}>
            {props.onOpenVoice ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Live voice`}
                onPress={props.onOpenVoice}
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
                <SymbolView
                  name="headphones"
                  size={19}
                  tintColor={theme["--color-icon-muted"]}
                  type="monochrome"
                />
              </Pressable>
            ) : null}
            <View
              testID="attached-composer-editor"
              style={{
                flex: 1,
                minWidth: 0,
                paddingLeft: props.onOpenVoice ? 4 : 14,
                paddingRight: 10,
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
                placeholder={
                  attached
                    ? gt`Reply to ${{ title: attached.title }}`
                    : gt`Ask anything · @ · / · $`
                }
                skills={composerMenu.skills}
                selection={composerMenu.selection}
                onChangeText={setText}
                onSelectionChange={composerMenu.onSelectionChange}
              />
            </View>
            <ComposerActionButton
              size={usesLargeControls ? "large" : "regular"}
              accessibilityLabel={gt`Send`}
              icon="arrow.up"
              disabled={draft.text.trim() === ""}
              onPress={submit}
            />
          </View>
          {Z0LIVE_ENABLED ? (
            <View
              style={{
                flexDirection: "row",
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
    </KeyboardDock>
  );
}
