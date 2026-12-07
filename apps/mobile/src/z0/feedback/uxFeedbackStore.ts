import {
  anonymizeUxFeedback,
  type AnonymizedUxFeedbackItem,
  type UxFeedbackCategory,
} from "@t3tools/z0-gestures/ux-feedback";

import { createStore } from "../store";

const STORAGE_KEY = "z0.uxFeedbackState.v1";

export interface UxFeedbackState {
  readonly items: ReadonlyArray<AnonymizedUxFeedbackItem>;
  readonly analyticsEnabled: boolean;
  readonly proactivePromptEnabled: boolean;
  readonly declineCount: number;
}

const DEFAULT_STATE: UxFeedbackState = {
  items: [],
  analyticsEnabled: true,
  proactivePromptEnabled: true,
  declineCount: 0,
};

export interface UxFeedbackPersistenceAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function createDefaultPersistence(): UxFeedbackPersistenceAdapter {
  try {
    const mod = require("expo-secure-store") as {
      getItem?: (key: string) => string | null;
      setItemAsync?: (key: string, value: string) => Promise<void>;
    };
    return {
      getItem: (key) => {
        try {
          return mod.getItem?.(key) ?? null;
        } catch {
          return null;
        }
      },
      setItem: (key, value) => {
        try {
          void mod.setItemAsync?.(key, value)?.catch(() => undefined);
        } catch {
          // Ignore outside native runtime.
        }
      },
    };
  } catch {
    return {
      getItem: () => null,
      setItem: () => undefined,
    };
  }
}

let persistence: UxFeedbackPersistenceAdapter = createDefaultPersistence();

function parseState(raw: string | null): UxFeedbackState {
  if (!raw) return DEFAULT_STATE;
  try {
    const parsed = JSON.parse(raw) as Partial<UxFeedbackState> | null;
    if (!parsed || typeof parsed !== "object") return DEFAULT_STATE;
    const declineCount = typeof parsed.declineCount === "number" ? parsed.declineCount : 0;
    const items = Array.isArray(parsed.items)
      ? parsed.items.filter(
          (item): item is AnonymizedUxFeedbackItem =>
            typeof item === "object" &&
            item !== null &&
            typeof item.id === "string" &&
            typeof item.text === "string" &&
            typeof item.screen === "string",
        )
      : [];
    return {
      items,
      analyticsEnabled: parsed.analyticsEnabled !== false,
      proactivePromptEnabled: declineCount >= 2 ? false : parsed.proactivePromptEnabled !== false,
      declineCount,
    };
  } catch {
    return DEFAULT_STATE;
  }
}

export const uxFeedbackStore = createStore<UxFeedbackState>(
  parseState(persistence.getItem(STORAGE_KEY)),
);

function persist(next: UxFeedbackState): void {
  uxFeedbackStore.set(next);
  persistence.setItem(STORAGE_KEY, JSON.stringify(next));
}

export function addUxFeedbackItem(input: {
  readonly rawText: string;
  readonly screen: string;
  readonly category: UxFeedbackCategory;
}): AnonymizedUxFeedbackItem | null {
  const prev = uxFeedbackStore.get();
  if (!prev.analyticsEnabled) return null;
  const text = anonymizeUxFeedback(input.rawText);
  if (!text) return null;
  const item: AnonymizedUxFeedbackItem = {
    id: `ux-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
    screen: input.screen,
    category: input.category,
    text,
  };
  persist({
    ...prev,
    items: [item, ...prev.items].slice(0, 100),
  });
  return item;
}

export function removeUxFeedbackItem(id: string): void {
  const prev = uxFeedbackStore.get();
  persist({
    ...prev,
    items: prev.items.filter((item) => item.id !== id),
  });
}

export function clearUxFeedbackItems(): void {
  const prev = uxFeedbackStore.get();
  persist({ ...prev, items: [] });
}

export function recordUxPromptDecline(): void {
  const prev = uxFeedbackStore.get();
  const declineCount = prev.declineCount + 1;
  persist({
    ...prev,
    declineCount,
    // Respect opt-out immediately after declining more than once (> 1 -> never ask again).
    proactivePromptEnabled: declineCount >= 2 ? false : prev.proactivePromptEnabled,
  });
}

export function setUxAnalyticsEnabled(analyticsEnabled: boolean): void {
  const prev = uxFeedbackStore.get();
  persist({ ...prev, analyticsEnabled });
}

export function setUxProactivePromptEnabled(proactivePromptEnabled: boolean): void {
  const prev = uxFeedbackStore.get();
  persist({
    ...prev,
    proactivePromptEnabled,
    declineCount: proactivePromptEnabled ? 0 : prev.declineCount,
  });
}

export function resetUxFeedbackStoreForTest(customAdapter?: UxFeedbackPersistenceAdapter): void {
  if (customAdapter) persistence = customAdapter;
  const loaded = customAdapter ? parseState(customAdapter.getItem(STORAGE_KEY)) : DEFAULT_STATE;
  uxFeedbackStore.set(loaded);
}
