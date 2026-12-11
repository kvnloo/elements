/**
 * Short, leaf-preserving label for a project path in picker rows (R32 audit P1-1).
 * Keeps the last two segments (parent and repo directory) and elides everything before them,
 * so the directory that identifies the project is never the part that gets cut.
 */
export function projectPathLabel(path: string, keepSegments = 2): string {
  const trimmed = path.trim().replace(/[\\/]+$/, "");
  if (trimmed.length === 0) return path;
  const separator = trimmed.includes("\\") && !trimmed.includes("/") ? "\\" : "/";
  const segments = trimmed.split(separator).filter((segment) => segment.length > 0);
  if (segments.length <= keepSegments) return trimmed;
  return `…${separator}${segments.slice(-keepSegments).join(separator)}`;
}
