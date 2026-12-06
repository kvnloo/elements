import { createStore } from "../store";

export interface AttachedThreadTarget {
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
}

const attachedThreadStore = createStore<AttachedThreadTarget | null>(null);

export function setAttachedThread(target: AttachedThreadTarget | null): void {
  attachedThreadStore.set(target);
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
