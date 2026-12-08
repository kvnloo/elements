import { useGT } from "gt-react-native";
import { useState, type RefObject } from "react";
import { Keyboard } from "react-native";
import {
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  EnvironmentId,
  MessageId,
  type ModelSelection,
  ThreadId,
} from "@t3tools/contracts";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";

import * as Dialog from "../../components/ui/Dialog";
import { buildModelOptions, resolveSelectableModelSelection } from "../../lib/modelOptions";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import type { useEnvironmentServerConfig } from "../../state/entities";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import {
  createNewTaskDraft,
  getComposerDraftSnapshot,
  setComposerDraftText,
  updateComposerDraftSettings,
  type useComposerDraft,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { normalizeHarnessId } from "../filters/homeFilterStore";
import { z0Haptics } from "../gestures/z0Haptics";
import type { WindowOrigin } from "../motion/threadWindowMorph";
import type { AttachedComposerProps } from "./AttachedComposerProps";
import type { AttachedThreadTarget } from "./attachedThreadStore";

interface AttachedComposerSendInput {
  readonly props: Pick<
    AttachedComposerProps,
    | "activeHarnessId"
    | "onOpenAttached"
    | "onOpenNewTask"
    | "onOpenSubmittedThread"
    | "onToggleAttachedPreview"
  >;
  readonly config: ReturnType<typeof useEnvironmentServerConfig>;
  readonly project: EnvironmentProject | null;
  readonly attachedDraft: ReturnType<typeof useComposerDraft>;
  readonly effectiveModelSelection: ModelSelection | null;
  readonly dockOriginRef: RefObject<WindowOrigin | undefined>;
  readonly setText: (text: string) => void;
}

/** Home composer send paths: reply into the attached thread, or start a new task (1-tap outbox or draft screen). */
export function useAttachedComposerSend({
  props,
  config,
  project,
  attachedDraft,
  effectiveModelSelection,
  dockOriginRef,
  setText,
}: AttachedComposerSendInput) {
  const gt = useGT();
  const [submitting, setSubmitting] = useState(false);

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

  return { submitting, sendReplyIntoAttached, startNewTask };
}
