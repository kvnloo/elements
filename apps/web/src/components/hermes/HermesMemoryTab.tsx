/** Hermes's built-in notes (MEMORY.md and USER.md); the section owns its loading and failure state. */
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { HermesNativeMemorySection } from "./HermesNativeMemorySection";

export function HermesMemoryTab({
  environmentId,
}: {
  readonly environmentId: EnvironmentId | null;
}) {
  return (
    <div className="flex flex-col gap-6">
      <HermesNativeMemorySection environmentId={environmentId} />
    </div>
  );
}
