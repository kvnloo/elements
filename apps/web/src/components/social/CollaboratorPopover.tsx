import type { PullRequestActor } from "@t3tools/contracts";
import type { ReactNode } from "react";

import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { CollaboratorCard } from "./CollaboratorCard";
import { useCollaboratorContext } from "./CollaboratorContext";

/**
 * Makes an author, reviewer or commenter tappable. Outside a pull request or issue surface there
 * is no context, so the children render untouched.
 */
export function CollaboratorPopover({
  actor,
  className,
  children,
}: {
  actor: Pick<PullRequestActor, "login" | "name"> | null;
  className?: string | undefined;
  children: ReactNode;
}) {
  const context = useCollaboratorContext();
  if (context === null || actor === null || actor.login === "ghost") return <>{children}</>;
  return (
    <Popover>
      <PopoverTrigger
        className={className}
        aria-label={`Open ${actor.login}'s collaborator card`}
        // A card opened from inside a row must not also fire the row's own click.
        onClick={(event) => event.stopPropagation()}
        render={<button type="button" />}
      >
        {children}
      </PopoverTrigger>
      <PopoverPopup width="md" padding="none" align="start">
        <CollaboratorCard context={context} login={actor.login} fallbackName={actor.name} />
      </PopoverPopup>
    </Popover>
  );
}
