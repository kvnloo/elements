import type { PullRequestActor } from "@t3tools/contracts";
import { useState, type ReactNode } from "react";
import { Pressable } from "react-native";

import { useCollaboratorContext } from "./CollaboratorContext";
import { CollaboratorSheet } from "./CollaboratorSheet";

/**
 * Makes an author, reviewer or commenter tappable. Outside a pull request or issue surface there
 * is no context, so the children render untouched.
 */
export function CollaboratorTrigger(props: {
  readonly actor: Pick<PullRequestActor, "login" | "name" | "avatarUrl"> | null;
  readonly children: ReactNode;
}) {
  const context = useCollaboratorContext();
  const [open, setOpen] = useState(false);
  const { actor } = props;
  if (context === null || actor === null || actor.login === "ghost") return <>{props.children}</>;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`@${actor.login}`}
        // 44dp touch target around small avatars and login chips.
        hitSlop={10}
        style={{ minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" }}
        onPress={() => setOpen(true)}
      >
        {props.children}
      </Pressable>
      {open ? (
        <CollaboratorSheet
          context={context}
          login={actor.login}
          fallbackName={actor.name ?? null}
          avatarUrl={actor.avatarUrl ?? null}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
