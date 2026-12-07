import type { SparkItem } from "@t3tools/contracts";

import { createStore } from "../store";

export interface SparkContextState {
  readonly activeSpark: SparkItem | null;
  readonly prefillPrompt: string | null;
}

const EMPTY_SPARK_CONTEXT: SparkContextState = {
  activeSpark: null,
  prefillPrompt: null,
};

const sparkContextStore = createStore<SparkContextState>(EMPTY_SPARK_CONTEXT);

/** Attaches a Spark (and optional starter prompt) to the permanent home composer & voice lane. */
export function selectActiveSpark(spark: SparkItem, prefillPrompt?: string | null): void {
  const trimmed = prefillPrompt?.trim() || null;
  sparkContextStore.set({ activeSpark: spark, prefillPrompt: trimmed });
}

/** Clears the currently attached Spark from the home composer & voice lane. */
export function clearActiveSpark(): void {
  sparkContextStore.set(EMPTY_SPARK_CONTEXT);
}

export function getActiveSparkState(): SparkContextState {
  return sparkContextStore.get();
}

export function subscribeActiveSpark(listener: () => void): () => void {
  return sparkContextStore.subscribe(listener);
}

export function useActiveSpark(): SparkItem | null {
  return sparkContextStore.useStore((state) => state.activeSpark);
}

export function useActiveSparkState(): SparkContextState {
  return sparkContextStore.useStore((state) => state);
}
