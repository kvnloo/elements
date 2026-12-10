import {
  type Z0ActionEnv,
  type Z0ActionId,
  type Z0ActionResult,
  type Z0ActionSpec,
  type Z0ActionSpecs,
  type Z0AppStateSnapshot,
  type Raw,
} from "./z0ActionTypes";
import { buildStateSnapshot } from "./z0ActionState";
import { refuse } from "./z0ActionParse";
import { APPEARANCE_ACTIONS } from "./z0ActionSpecsAppearance";
import { APP_ACTIONS } from "./z0ActionSpecsApp";

export {
  Z0_ACTION_IDS,
  Z0_DESTINATIONS,
  Z0_SETTING_KEYS,
  type Z0ActionEnv,
  type Z0ActionId,
  type Z0ActionResult,
  type Z0AppStateSnapshot,
  type Z0Destination,
  type Z0FontChange,
  type Z0SettingChange,
  type Z0SettingKey,
  type Z0ThemeMode,
} from "./z0ActionTypes";

/**
 * One typed registry behind Click, Text, Voice, and Ephemeral UI (`window.elements.call`),
 * so every setting, palette, filter, route, and overlay stays in sync across modalities.
 * Types live in `z0ActionTypes`, parsers in `z0ActionParse`, specs in `z0ActionSpecs*`.
 */
export const Z0_ACTIONS: Z0ActionSpecs = {
  ...APPEARANCE_ACTIONS,
  ...APP_ACTIONS,
};

export const isZ0ActionId = (value: unknown): value is Z0ActionId =>
  typeof value === "string" && Object.hasOwn(Z0_ACTIONS, value);

let registeredEnv: Z0ActionEnv | null = null;
const stateListeners = new Set<() => void>();

/** Notifies bridge subscribers (`window.elements.onState`) that host state changed. */
export function notifyZ0ActionStateChanged(): void {
  for (const listener of stateListeners) listener();
}

export function subscribeZ0ActionState(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

/** Reads the current app state snapshot when a host is mounted; null before mount. */
export function getZ0AppState(): Z0AppStateSnapshot | null {
  return registeredEnv ? buildStateSnapshot(registeredEnv) : null;
}

/** The mounted host registers the live setters; returns the unregister. */
export function registerZ0ActionEnv(env: Z0ActionEnv): () => void {
  registeredEnv = env;
  notifyZ0ActionStateChanged();
  return () => {
    if (registeredEnv === env) registeredEnv = null;
  };
}

/** The single entry for Click, Text, Voice and Ephemeral UI. Never throws: a bad argument is a spoken refusal. */
export function runZ0Action(id: Z0ActionId, raw: Raw): Z0ActionResult {
  if (!registeredEnv) return refuse("The app is not ready for that yet.");
  const spec = Z0_ACTIONS[id] as Z0ActionSpec<unknown>;
  const args = spec.parse(raw);
  if (args === null) return refuse("I didn't catch a valid value for that.");
  try {
    const result = spec.run(args, registeredEnv);
    if (result.ok) notifyZ0ActionStateChanged();
    return result;
  } catch {
    return refuse("That didn't work.");
  }
}
