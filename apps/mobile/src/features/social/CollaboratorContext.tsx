import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { CollaboratorSubject } from "@t3tools/client-runtime/state/social-logic";
import { createContext, useContext } from "react";

export interface CollaboratorContextValue {
  readonly environmentId: EnvironmentId;
  readonly subject: CollaboratorSubject;
  /** The thread "Pair in Guest Thread" shares, when this surface belongs to one. */
  readonly threadId: ThreadId | null;
}

export const CollaboratorContext = createContext<CollaboratorContextValue | null>(null);

export function useCollaboratorContext(): CollaboratorContextValue | null {
  return useContext(CollaboratorContext);
}
