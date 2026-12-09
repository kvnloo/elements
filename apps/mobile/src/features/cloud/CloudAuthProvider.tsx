import type { ReactNode } from "react";

import { CloudAuthHost } from "./cloudAuth";

/**
 * Children render unchanged; Clerk, when this launch needs it, mounts beside them. A signed-out
 * cold launch never evaluates `@clerk/expo` (see `cloudAuthController.ts`).
 */
export function CloudAuthProvider(props: { readonly children: ReactNode }) {
  return (
    <>
      {props.children}
      <CloudAuthHost />
    </>
  );
}
