import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import type { CollaboratorSubject } from "@t3tools/client-runtime/state/social-logic";
import { createContext, useContext, type ReactNode } from "react";

export interface CollaboratorContextValue {
  readonly environmentId: EnvironmentId;
  readonly subject: CollaboratorSubject;
  /** The thread "Pair in Guest Thread" shares, when this surface belongs to one. */
  readonly threadRef: ScopedThreadRef | null;
}

const CollaboratorContext = createContext<CollaboratorContextValue | null>(null);

/** Wrap a pull request or issue surface so its authors and reviewers open a Collaborator Card. */
export function CollaboratorContextProvider({
  value,
  children,
}: {
  value: CollaboratorContextValue;
  children: ReactNode;
}) {
  return <CollaboratorContext.Provider value={value}>{children}</CollaboratorContext.Provider>;
}

export function useCollaboratorContext(): CollaboratorContextValue | null {
  return useContext(CollaboratorContext);
}
