/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import {
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  type EnvironmentId,
  MessageId,
  type ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { useState } from "react";
import { Keyboard } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { useSelectWorkspaceDetail } from "../../features/layout/workspace/useSelectWorkspaceDetail";
import { resolveSelectableModelSelection } from "../../lib/modelOptions";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import {
  useEnvironmentServerConfig,
  useProjects,
  useVisibleThreadShells,
} from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  composerDraftsAtom,
  createNewTaskDraft,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { useWorkspaceState } from "../../state/workspace";
import { pickHomeComposerProject } from "../composer/homeComposerIntent";
import { z0Haptics } from "../gestures/z0Haptics";
import { findOnboardingDraftKey } from "./onboardingDraft";
import { buildVisualOnboardingPrompt } from "./onboardingPrompt";

// Module-level so the React Compiler never sees `??` inside the launcher's try/catch.
function reuseOrCreateOnboardingDraft(environmentId: EnvironmentId, projectId: ProjectId) {
  const existing = findOnboardingDraftKey(appAtomRegistry.get(composerDraftsAtom), {
    environmentId,
    projectId,
  });
  if (existing) return existing;
  return createNewTaskDraft({ environmentId, projectId });
}

export interface VisualOnboardingLauncher {
  readonly launchOnboarding: () => Promise<void>;
  readonly launching: boolean;
  readonly canLaunch: boolean;
  readonly environmentId: EnvironmentId | null;
}

/**
 * Launches a live 4-beat LLM-guided visual onboarding thread preloaded with
 * live `security.canary` and `sparks.list` context, opening it via `useSelectWorkspaceDetail`.
 */
export function useLaunchVisualOnboarding(
  preferredEnvironmentId?: EnvironmentId | null,
): VisualOnboardingLauncher {
  const [launching, setLaunching] = useState(false);
  const { environments } = useWorkspaceState();
  const projects = useProjects();
  const threadShells = useVisibleThreadShells();
  const selectDetail = useSelectWorkspaceDetail();

  const environmentId =
    preferredEnvironmentId ??
    environments.find((env) => env.connectionState === "connected")?.environmentId ??
    environments[0]?.environmentId ??
    null;

  const project = pickHomeComposerProject({
    projects,
    threads: threadShells,
    selectedEnvironmentId: environmentId,
    selectedProjectKey: null,
    keyOf: (candidate) => scopedProjectKey(candidate.environmentId, candidate.id),
  });

  const targetEnvId = project?.environmentId ?? environmentId;
  const config = useEnvironmentServerConfig(targetEnvId);
  const canaryQuery = useEnvironmentQuery(
    targetEnvId === null
      ? null
      : serverEnvironment.securityCanary({ environmentId: targetEnvId, input: {} }),
  );
  const sparksQuery = useEnvironmentQuery(
    targetEnvId === null
      ? null
      : serverEnvironment.sparksList({ environmentId: targetEnvId, input: { limit: 12 } }),
  );

  const launchOnboarding = async () => {
    if (launching) return;
    if (!project) {
      Dialog.alert(
        "Connect an environment first",
        "Add a machine and project before starting guided visual setup.",
      );
      return;
    }

    const prompt = buildVisualOnboardingPrompt({
      canary: canaryQuery.data,
      passportSummary: sparksQuery.data?.passportSummary ?? null,
      connectedSources: sparksQuery.data?.connectedSources ?? [],
      companionEndpointHint: sparksQuery.data?.companionEndpointHint ?? null,
    });
    const modelSelection = config
      ? resolveSelectableModelSelection(config, null, project.id)
      : null;

    setLaunching(true);
    try {
      if (modelSelection) {
        const threadId = ThreadId.make(uuidv4());
        await enqueueThreadOutboxMessage({
          environmentId: project.environmentId,
          threadId,
          messageId: MessageId.make(uuidv4()),
          commandId: CommandId.make(uuidv4()),
          createdAt: new Date().toISOString(),
          text: prompt,
          attachments: [],
          modelSelection,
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
        z0Haptics.confirm();
        Keyboard.dismiss();
        setLaunching(false);
        selectDetail({
          name: "Thread",
          params: {
            environmentId: project.environmentId,
            threadId,
          },
        });
        return;
      }

      await waitForComposerDraftsLoaded();
      const draftId = reuseOrCreateOnboardingDraft(project.environmentId, project.id);
      setComposerDraftText(draftId, prompt);
      z0Haptics.tick();
      setLaunching(false);
      selectDetail({
        name: "Thread",
        params: { draft: { draftId, title: "Guided setup" } },
      });
    } catch {
      setLaunching(false);
      Dialog.alert("Could not launch setup", "Reconnect to your environment and try again.");
    }
  };

  return {
    launchOnboarding,
    launching,
    canLaunch: project !== null,
    environmentId: targetEnvId,
  };
}
