import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import { Atom } from "effect/reactivity";

import { environmentThreadDetails, steadyNavigationThreadShellsAtom } from "../../state/threads";

/** Every open approval across all threads: the Home dock's single source of truth. */
export const needsYouEntriesAtom = Atom.make((get): ReadonlyArray<ChildThreadApproval> =>
  get(steadyNavigationThreadShellsAtom).flatMap((shell) => {
    if (!shell.hasPendingApprovals) return [];
    const thread = { environmentId: shell.environmentId, threadId: shell.id };
    return (get(environmentThreadDetails.pendingRequestsAtom(thread))?.approvals ?? []).map(
      (approval) => ({ thread, title: shell.title, approval }),
    );
  }),
).pipe(Atom.withLabel("z0-needs-you-entries"));
