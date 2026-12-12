/** Minimum touch target in dp; the matrix's `touch` check fails any clickable under this. */
export const WORKSPACE_ROW_MIN_HEIGHT_DP = 44;

const ROW_BASE = `min-h-[${WORKSPACE_ROW_MIN_HEIGHT_DP}px] justify-center rounded-xl border p-3`;

/**
 * Class for a ThreadWorkspace (mode=project) radio row. The single-line "No project" row measured
 * 41.5dp with `p-3` alone (S22+, scale 1.0); the min height lifts it to 44dp. Colours come from theme
 * tokens, so the height is identical in light and dark.
 */
export function workspaceRowClassName(selected: boolean): string {
  return selected ? `${ROW_BASE} border-primary bg-input` : `${ROW_BASE} border-subtle-strong`;
}
