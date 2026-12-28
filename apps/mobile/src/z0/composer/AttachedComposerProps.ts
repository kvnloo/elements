import type { EnvironmentId, ProjectId, SparkItem } from "@t3tools/contracts";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";

import type { ActiveFilterPill } from "../filters/ActiveFilterStrip";
import type { WindowOrigin } from "../motion/threadWindowMorph";
import type { AttachedThreadTarget } from "./attachedThreadStore";
import type { ShellName } from "./homeComposerIntent";

export interface AttachedComposerProps {
  readonly environmentId: EnvironmentId | null;
  /** Resolved environment target for thread-intel actions (may follow the active project scope). */
  readonly threadIntelEnvironmentId?: EnvironmentId | null;
  /** Scoped project IDs belonging to threadIntelEnvironmentId for Topic PM synthesis. */
  readonly threadIntelProjectIds?: ReadonlyArray<ProjectId> | undefined;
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
