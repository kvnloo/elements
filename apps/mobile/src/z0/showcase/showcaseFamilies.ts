/** Pure table (no RN imports) shared by the screen, vitest and overlay-explorer.py. */

export const SHOWCASE_FAMILIES = [
  "alert",
  "toast",
  "popover",
  "menu",
  "sheet",
  "state",
  "catalog",
] as const;

export type ShowcaseFamily = (typeof SHOWCASE_FAMILIES)[number];

/** surfaces.json `kind` -> the family whose primitive renders it. */
export const SHOWCASE_KIND_FAMILY: Readonly<Record<string, ShowcaseFamily>> = {
  alert: "alert",
  dialog: "alert",
  toast: "toast",
  popover: "popover",
  menu: "menu",
  "bottom-sheet": "sheet",
  "form-sheet": "sheet",
  "sheet-component": "sheet",
  modal: "sheet",
  state: "state",
};

export const SHOWCASE_PATH = "showcase/surface";

/** `alert`, `alert:components/ui/Dialog.tsx`, or an unknown id (falls back to the catalog). */
export function resolveShowcaseFamily(id: string | undefined | null): ShowcaseFamily {
  if (!id) return "catalog";
  const head = id.split(":", 1)[0] ?? "";
  if ((SHOWCASE_FAMILIES as ReadonlyArray<string>).includes(head)) return head as ShowcaseFamily;
  return SHOWCASE_KIND_FAMILY[head] ?? "catalog";
}

export function showcaseDeepLink(scheme: string, id: string): string {
  return `${scheme}://${SHOWCASE_PATH}?id=${encodeURIComponent(id)}`;
}
