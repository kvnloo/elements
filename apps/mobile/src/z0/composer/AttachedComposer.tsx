import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import type { EnvironmentId, UsageLimitsReport } from "@t3tools/contracts";
import { collectProviderUsageLimits, hasProviderUsageLimits } from "@t3tools/shared/usageLimits";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";

import { ComposerActionButton } from "../../components/ComposerToolbar";
import { ComposerEditor } from "../../components/ComposerEditor";
import { ComposerSurface, useComposerChrome } from "../../components/ComposerSurface";
import * as Dialog from "../../components/ui/Dialog";
import { ComposerCommandPopover } from "../../features/threads/ComposerCommandPopover";
import { ComposerPopoverAnchor } from "../../features/threads/ComposerPopoverAnchor";
import { ComposerUsageLimits } from "../../features/threads/ComposerUsageLimits";
import { useComposerCommandMenu } from "../../features/threads/use-composer-command-menu";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { useComposerTextRole } from "../../features/settings/appearance/useScaledTextRole";
import { useEnvironmentServerConfig, useVisibleThreadShells } from "../../state/entities";
import {
  createNewTaskDraft,
  setComposerDraftText,
  useComposerDraft,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { runZ0ActionVisibly } from "../actions/notice";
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

export interface AttachedComposerProps {
  readonly environmentId: EnvironmentId | null;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly selectedProjectKey: string | null;
  /** Opens the new-task draft the prompt was seeded into. */
  readonly onOpenNewTask: (draftKey: string, title: string) => void;
  /** The user's shell, offered first in the `$` menu. */
  readonly preferredShell?: ShellName | null;
}

const EDITOR_MIN_HEIGHT = 40;
const EDITOR_MAX_HEIGHT = 120;

/**
 * Permanent composer docked under the home list (Dash AttachedComposer on KeyboardDock).
 * `@` and `$` use the thread composer's menu; `/usage` opens the usage limits panel; any other
 * prompt starts a new task seeded with it, since home has no thread to send into.
 */
export function AttachedComposer(props: AttachedComposerProps) {
  const gt = useGT();
  const { usesLargeControls, paddingVertical } = useComposerChrome();
  const threadShells = useVisibleThreadShells();
  const config = useEnvironmentServerConfig(props.environmentId);
  const draft = useComposerDraft(HOME_COMPOSER_DRAFT_KEY);
  const [usagePanel, setUsagePanel] = useState<UsageLimitsReport | null>(null);
  // The native editor has no intrinsic height (minHeight 0), so the host must size it.
  const [editorHeight, setEditorHeight] = useState(EDITOR_MIN_HEIGHT);
  const foregroundColor = useUniwindTheme()["--color-foreground"];
  const bodyText = useComposerTextRole();

  const providers = config?.providers ?? [];
  const sources = config?.usageLimitSources ?? [];
  // Home has no thread, so no model selection: use the first provider that reports limits.
  const selectedProviderStatus =
    providers.find((provider) => hasProviderUsageLimits(provider.driver, providers, sources)) ??
    null;
  const usageLimitsOffered = selectedProviderStatus !== null;
  const project = pickHomeComposerProject({
    projects: props.projects,
    threads: threadShells,
    selectedEnvironmentId: props.environmentId,
    selectedProjectKey: props.selectedProjectKey,
    keyOf: (candidate) => scopedProjectKey(candidate.environmentId, candidate.id),
  });

  const setText = (text: string) => setComposerDraftText(HOME_COMPOSER_DRAFT_KEY, text);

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

  const startNewTask = async (prompt: string) => {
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
    setComposerDraftText(draftKey, prompt);
    setText("");
    props.onOpenNewTask(draftKey, project.title);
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
      void startNewTask(shellTaskPrompt(intent.shell, intent.command));
    } else if (intent.kind === "new-task") {
      void startNewTask(intent.prompt);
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
      <View testID="attached-composer" style={{ position: "relative", width: "100%" }}>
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
            <View
              testID="attached-composer-editor"
              style={{ flex: 1, minWidth: 0, paddingHorizontal: 14 }}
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
                placeholder={gt`Ask anything. @ chats and files, / commands, $ shell.`}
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
        </ComposerSurface>
      </View>
    </KeyboardDock>
  );
}
