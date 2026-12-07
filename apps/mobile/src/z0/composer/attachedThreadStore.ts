import { createStore } from "../store";

export interface AttachedThreadTarget {
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
  readonly providerDriver?: string | null;
  readonly providerIconUrl?: string | null;
  readonly providerName?: string | null;
  readonly projectTitle?: string | null;
  readonly latestMessageText?: string | null;
  readonly previewOpen?: boolean;
  readonly originY?: number;
}

const attachedThreadStore = createStore<AttachedThreadTarget | null>(null);

export function setAttachedThread(target: AttachedThreadTarget | null): void {
  attachedThreadStore.set(target);
}

/**
 * Dash-style force-touch / long-press preview: attaches the thread to the bottom input bar AND
 * opens the floating popup transcript window directly above it.
 */
export function openThreadPreview(target: Omit<AttachedThreadTarget, "previewOpen">): void {
  attachedThreadStore.set({ ...target, previewOpen: true });
}

/** Closes the floating popup window while keeping the thread attached in the bottom input bar. */
export function closeThreadPreview(): void {
  const current = attachedThreadStore.get();
  if (!current || !current.previewOpen) return;
  attachedThreadStore.set({ ...current, previewOpen: false });
}

/** Toggles the floating popup window for the currently attached thread. */
export function toggleThreadPreview(): void {
  const current = attachedThreadStore.get();
  if (!current) return;
  attachedThreadStore.set({ ...current, previewOpen: !current.previewOpen });
}

export function clearAttachedThread(): void {
  attachedThreadStore.set(null);
}

export function getAttachedThread(): AttachedThreadTarget | null {
  return attachedThreadStore.get();
}

export function useAttachedThread(): AttachedThreadTarget | null {
  return attachedThreadStore.useStore((state) => state);
}
