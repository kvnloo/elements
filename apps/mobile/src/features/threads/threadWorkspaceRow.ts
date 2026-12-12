/**
 * Row floor in dp. 44 rounded down to 115px (43.8dp) at 420dpi / 2.625x on the S22+, under the
 * matrix's 44dp `touch` gate; 46 measures >= 120px (45.7dp).
 */
export const WORKSPACE_ROW_MIN_HEIGHT_DP = 46;

// Literal class (not interpolated) so Tailwind/NativeWind can see and emit it; keep in sync with the constant.
const ROW_BASE = "min-h-[46px] justify-center rounded-xl border p-3";

/**
 * A project row repeats the path already shown under "Current folder" when it is that folder
 * (R37 P2). Returns the path to print under the title, or null when it would duplicate.
 */
export function projectRowPath(
  workspaceRoot: string,
  currentFolder: string | undefined,
): string | null {
  return normalizeFolder(workspaceRoot) === normalizeFolder(currentFolder ?? "")
    ? null
    : workspaceRoot;
}

const normalizeFolder = (path: string) => path.trim().replace(/[\\/]+$/, "");

/**
 * Class for a ThreadWorkspace (mode=project) radio row. The single-line "No project" row measured
 * 41.5dp with `p-3` alone (S22+, scale 1.0); the min height lifts it to 46dp. Colours come from theme
 * tokens, so the height is identical in light and dark.
 */
export function workspaceRowClassName(selected: boolean): string {
  return selected ? `${ROW_BASE} border-primary bg-input` : `${ROW_BASE} border-subtle-strong`;
}
