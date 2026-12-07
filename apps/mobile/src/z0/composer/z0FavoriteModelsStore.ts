import { createPersistedStore } from "../persistedStore";

const store = createPersistedStore<ReadonlyArray<string>>(
  "z0.favoriteModels",
  [],
  (raw) => {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : null;
  },
  (value) => JSON.stringify(value),
);

export function useZ0FavoriteModels(): ReadonlyArray<string> {
  return store.useStore((value) => value);
}

export function toggleZ0FavoriteModel(key: string): void {
  const current = store.get();
  store.persist(current.includes(key) ? current.filter((k) => k !== key) : [...current, key]);
}
