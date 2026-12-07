import type { SparkItem, SparkMediaKind, SparkSource } from "@t3tools/contracts";
import { brandForSparkSource, type AppBrand } from "@t3tools/z0-openui/app-connectors";

export const SPARK_GOLD_DARK = "#d7b986";
export const SPARK_GOLD_LIGHT = "#7c5d1e";

export const SPARK_SOURCE_LABELS: Readonly<Record<SparkSource, string>> = {
  x: "X",
  youtube: "YouTube",
  github: "GitHub",
  browser: "Browser",
  agent: "Recent ask",
  passport: "Passport",
  obsidian: "Obsidian",
  web: "Web",
};

const MEDIA_KIND_LABELS: Readonly<Record<SparkMediaKind, string>> = {
  post: "Post",
  video: "Video",
  repo: "Repo",
  bookmark: "Bookmark",
  note: "Note",
  link: "Link",
};

const DEFAULT_PROMPTS_BY_KIND: Readonly<Record<SparkMediaKind, ReadonlyArray<string>>> = {
  video: [
    "Extract key techniques",
    "Build a prototype inspired by this",
    "Turn into a visual breakdown",
  ],
  post: [
    "Turn this idea into a quick prototype",
    "Connect this to my current projects",
    "Draft a concise build plan",
  ],
  repo: [
    "Audit architecture and patterns",
    "Compare with our current stack",
    "Sketch a minimal local port",
  ],
  bookmark: [
    "Distill actionable ideas",
    "Connect to my active goals",
    "Build a compact visual demo",
  ],
  note: [
    "Expand into a concrete spec",
    "Turn into an interactive visual",
    "List concrete next steps",
  ],
  link: [
    "Extract the core insight",
    "Build something inspired by this",
    "Save structured takeaways",
  ],
};

/** Sentence-case display label for a Spark source. */
export function formatSparkSourceLabel(source: SparkSource): string {
  return SPARK_SOURCE_LABELS[source];
}

/** Brand token (name, mark, color) for a Spark source. */
export function sparkSourceBrand(source: SparkSource): AppBrand {
  return brandForSparkSource(source);
}

/** Compact media badge label, appending duration for videos when present. */
export function formatSparkMediaBadge(
  mediaKind: SparkMediaKind,
  durationLabel?: string | null,
): string {
  const base = MEDIA_KIND_LABELS[mediaKind];
  const duration = durationLabel?.trim();
  return mediaKind === "video" && duration ? `${base} · ${duration}` : base;
}

/** Compact relative age string ("just now", "5m", "3h", "2d", "3w", "2mo"). */
export function formatSparkRelativeAge(isoDate: string, nowMs = Date.now()): string {
  const parsed = Date.parse(isoDate);
  if (!Number.isFinite(parsed)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 14) return `${days}d`;
  const weeks = Math.floor(days / 7);
  if (weeks < 8) return `${weeks}w`;
  return `${Math.max(1, Math.floor(days / 30))}mo`;
}

/** Fallback creation prompts when a Spark has no Passport-grounded suggestions yet. */
export function defaultSparkPrompts(
  spark: Pick<SparkItem, "mediaKind" | "source" | "title">,
): ReadonlyArray<string> {
  return DEFAULT_PROMPTS_BY_KIND[spark.mediaKind];
}

/** Returns up to 3 Passport-grounded starter prompts for a Spark card. */
export function resolveSparkPrompts(spark: SparkItem): ReadonlyArray<string> {
  const cleaned = spark.promptSuggestions.map((entry) => entry.trim()).filter(Boolean);
  return cleaned.length > 0 ? cleaned.slice(0, 3) : defaultSparkPrompts(spark);
}

/** Filters Sparks by source (`"all"` keeps all items). */
export function filterSparksBySource(
  sparks: ReadonlyArray<SparkItem>,
  source: SparkSource | "all",
): ReadonlyArray<SparkItem> {
  if (source === "all") return sparks;
  return sparks.filter((spark) => spark.source === source);
}

/** Distinct sources present in a Spark list, in first-seen order. */
export function availableSparkSources(
  sparks: ReadonlyArray<SparkItem>,
): ReadonlyArray<SparkSource> {
  const seen = new Set<SparkSource>();
  const ordered: SparkSource[] = [];
  for (const spark of sparks) {
    if (!seen.has(spark.source)) {
      seen.add(spark.source);
      ordered.push(spark.source);
    }
  }
  return ordered;
}

/** Checks whether a Spark URL is safe to open externally. */
export function isSafeSparkUrl(url: string | null | undefined): url is string {
  return typeof url === "string" && /^https?:\/\//i.test(url.trim());
}

/** Formats a Spark's provenance, user creation intent, and concise phone craft hint. */
export function buildSparkCreationPrompt(
  spark: SparkItem,
  customPrompt?: string | null,
): string {
  const sourceLabel = formatSparkSourceLabel(spark.source);
  const mediaBadge = formatSparkMediaBadge(spark.mediaKind, spark.durationLabel);
  const intent =
    customPrompt?.trim() ||
    "What can we build from this spark? Propose a concrete visual plan or prototype tailored to my current focus.";
  const metaLines = [
    `Source: ${sourceLabel} (${mediaBadge})`,
    `Title: ${spark.title}`,
    ...(spark.author?.trim() ? [`Author: ${spark.author.trim()}`] : []),
    ...(spark.url?.trim() ? [`URL: ${spark.url.trim()}`] : []),
    ...(spark.snippet?.trim() ? [`Excerpt: ${spark.snippet.trim().slice(0, 360)}`] : []),
    ...(spark.tags.length > 0 ? [`Tags: ${spark.tags.slice(0, 6).join(", ")}`] : []),
  ];
  return [
    `Spark context:\n${metaLines.join("\n")}`,
    `Create from this:\n${intent}`,
    "Mobile visual craft: format any visual for 360-412px phone screens using :root tokens, #d7b986 gold focus rims, no violet accents, sentence case, >=15px body copy, <=8 diagram nodes, and real media only.",
  ].join("\n\n");
}

/** Compact context payload injected into Live Voice calls when a Spark is active. */
export function buildSparkVoiceContext(spark: SparkItem): Record<string, unknown> {
  return {
    active_spark: {
      id: spark.id,
      source: spark.source,
      source_label: formatSparkSourceLabel(spark.source),
      media_kind: spark.mediaKind,
      title: spark.title,
      ...(spark.author ? { author: spark.author } : {}),
      ...(spark.url ? { url: spark.url } : {}),
      ...(spark.snippet ? { snippet: spark.snippet.slice(0, 280) } : {}),
    },
  };
}
