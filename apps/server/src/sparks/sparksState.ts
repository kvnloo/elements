// Local read-only Sparks projection over existing user stores (JSONL, taste-atlas, gh.json, AgentsView SQLite, PASSPORT.md).
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import {
  IsoDateTime,
  SPARKS_LIST_MAX,
  type SparkItem,
  type SparkMediaKind,
  type SparkPassportSummary,
  type SparkPrivacyTier,
  type SparkSource,
  type SparksIngestInput,
  type SparksIngestResult,
  type SparksListResult,
} from "@t3tools/contracts";

import { isPrivateOrMetadataHost } from "../security/SentinelProxy.ts";

export const SPARKS_DIR_NAME = "sparks";
export const CAPTURED_JSONL_NAME = "captured.jsonl";
export const EXCLUDED_JSON_NAME = "excluded.json";
export const COMPANION_TOKEN_NAME = "companion.token";
const COMPANION_TOKEN_BYTES = 32;
const AGENTSVIEW_LIMIT = 40;
const PER_TASTE_FILE_LIMIT = 60;
const GITHUB_ITEM_LIMIT = 30;
const DEFAULT_LIST_LIMIT = 40;

const TRACKING_QUERY_PARAMS: ReadonlySet<string> = new Set([
  "fbclid",
  "gclid",
  "igshid",
  "mc_cid",
  "mc_eid",
  "ref_src",
  "ref_url",
  "si",
]);

const SENSITIVE_URL_SUBSTRINGS = [
  "localhost",
  "token=",
  "key=",
  "auth=",
  "password",
  "secret",
] as const;

const SENSITIVE_PARAM_PATTERN =
  /(^|_)(token|key|apikey|auth|password|passwd|secret|session|cookie|jwt|sig|signature|credential|code)($|_)/i;

const PASSPORT_PRIVATE_LINE_PATTERN =
  /(?:\/Users\/|\/home\/|\/mnt\/|\/var\/|\/etc\/|~\/|[A-Za-z]:\\|\b\d{1,3}(?:\.\d{1,3}){3}\b|\b(?:sk-|ghp_|gho_|xox[baprs]-|AIza)[A-Za-z0-9_-]{8,}|\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b|\b(?:token|secret|password|api_key)\b)/i;

const URL_EXTRACT_PATTERN = /https?:\/\/[^\s<>()[\]"'`]+/gi;

export interface SparksStorePaths {
  readonly baseDir: string;
  readonly homeDir?: string;
  readonly tasteDirs?: readonly string[];
  readonly ghPath?: string;
  readonly agentsViewDbPath?: string;
  readonly passportPath?: string;
  readonly companionPort?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function clipText(value: string, max: number): string {
  const singleLine = value.replace(/\s+/g, " ").trim();
  return singleLine.length <= max ? singleLine : `${singleLine.slice(0, max - 1).trimEnd()}…`;
}

function normalizeIsoDateTime(value: unknown, fallbackIso: string): IsoDateTime {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value < 1e12 ? value * 1000 : value;
    const dt = DateTime.make(ms);
    if (Option.isSome(dt)) return IsoDateTime.make(DateTime.formatIso(dt.value));
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return IsoDateTime.make(`${trimmed}T00:00:00.000Z`);
    }
    if (trimmed.length > 0) {
      const parsed = Date.parse(trimmed);
      if (!Number.isNaN(parsed)) {
        const dt = DateTime.make(parsed);
        if (Option.isSome(dt)) return IsoDateTime.make(DateTime.formatIso(dt.value));
      }
    }
  }
  return IsoDateTime.make(fallbackIso);
}

/** Returns true only for public http(s) URLs free of credentials, localhost, or secret params. */
export function isSafeSparkUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) return false;
  const lowered = trimmed.toLowerCase();
  for (const needle of SENSITIVE_URL_SUBSTRINGS) {
    if (lowered.includes(needle)) return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (parsed.username.length > 0 || parsed.password.length > 0) return false;
  if (isPrivateOrMetadataHost(parsed.hostname)) return false;

  for (const [paramKey] of parsed.searchParams) {
    if (SENSITIVE_PARAM_PATTERN.test(paramKey)) return false;
  }
  return true;
}

/** Validates a spark URL and strips benign tracking params (`utm_*`, `fbclid`, `si`). */
export function sanitizeSparkUrl(rawUrl: string | null | undefined): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!isSafeSparkUrl(trimmed)) return null;
  const parsed = new URL(trimmed);
  for (const key of Array.from(parsed.searchParams.keys())) {
    const lower = key.toLowerCase();
    if (lower.startsWith("utm_") || TRACKING_QUERY_PARAMS.has(lower)) {
      parsed.searchParams.delete(key);
    }
  }
  return parsed.toString();
}

function extractYouTubeVideoId(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "youtu.be") {
      const id = parsed.pathname.split("/").filter(Boolean)[0];
      return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "m.youtube.com") {
      const v = parsed.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const parts = parsed.pathname.split("/").filter(Boolean);
      if ((parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live") && parts[1]) {
        return /^[A-Za-z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function inferSourceAndKindFromUrl(
  url: string | null,
  fallbackSource: SparkSource = "web",
  fallbackKind: SparkMediaKind = "link",
): { readonly source: SparkSource; readonly mediaKind: SparkMediaKind } {
  if (url === null) return { source: fallbackSource, mediaKind: fallbackKind };
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") {
      return { source: "youtube", mediaKind: "video" };
    }
    if (host === "x.com" || host === "twitter.com" || host === "mobile.twitter.com") {
      return { source: "x", mediaKind: "post" };
    }
    if (host === "github.com" || host === "gist.github.com") {
      return { source: "github", mediaKind: "repo" };
    }
  } catch {
    // Fall through to defaults.
  }
  return { source: fallbackSource, mediaKind: fallbackKind };
}

function normalizeSource(raw: unknown, url: string | null, fallback: SparkSource): SparkSource {
  const lowered = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (lowered === "x" || lowered === "twitter") return "x";
  if (lowered === "youtube" || lowered === "yt") return "youtube";
  if (lowered === "github" || lowered === "gh") return "github";
  if (lowered === "browser") return "browser";
  if (lowered === "agent" || lowered === "agentsview") return "agent";
  if (lowered === "passport") return "passport";
  if (lowered === "obsidian") return "obsidian";
  if (lowered === "web") return inferSourceAndKindFromUrl(url, "web").source;
  return inferSourceAndKindFromUrl(url, fallback).source;
}

function normalizeMediaKind(
  raw: unknown,
  source: SparkSource,
  url: string | null,
  fallback: SparkMediaKind,
): SparkMediaKind {
  const lowered = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (
    lowered === "post" ||
    lowered === "video" ||
    lowered === "repo" ||
    lowered === "bookmark" ||
    lowered === "note" ||
    lowered === "link"
  ) {
    return lowered;
  }
  if (source === "youtube") return "video";
  if (source === "x") return "post";
  if (source === "github") return "repo";
  return inferSourceAndKindFromUrl(url, source, fallback).mediaKind;
}

function normalizeTags(raw: ReadonlyArray<unknown>): readonly string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const candidate of raw) {
    const clean = nonEmptyString(candidate);
    if (!clean) continue;
    const clipped = clipText(clean, 36);
    const key = clipped.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(clipped);
    if (tags.length >= 6) break;
  }
  return tags;
}

function deriveThumbnailUrl(explicit: string | null, url: string | null): string | null {
  if (explicit && isSafeSparkUrl(explicit)) return explicit;
  if (url) {
    const videoId = extractYouTubeVideoId(url);
    if (videoId) return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  }
  return null;
}

/** Computes a stable deterministic Spark ID for deduplication and 1-tap exclusion. */
export function deterministicSparkId(
  source: SparkSource,
  canonicalUrl: string | null,
  fallbackKey: string,
): string {
  const material = (canonicalUrl ?? fallbackKey).trim().toLowerCase();
  const digest = NodeCrypto.createHash("sha256").update(`${source}\0${material}`).digest("hex");
  return `spark:${source}:${digest.slice(0, 16)}`;
}

/** Builds 2-3 concise creation prompt suggestions tailored to the spark and AI Passport focuses. */
export function buildPromptSuggestions(
  spark: Pick<SparkItem, "source" | "mediaKind" | "title" | "tags">,
  passport: SparkPassportSummary | null,
): readonly string[] {
  const shortTitle = clipText(spark.title, 54);
  const focus = passport?.topFocuses[0];

  const suggestions: string[] = [];
  switch (spark.source) {
    case "youtube":
      suggestions.push(
        `Distill the key design ideas from "${shortTitle}" into a working prototype.`,
        `Map the workflow from "${shortTitle}" to a reusable skill or command.`,
      );
      break;
    case "x":
      suggestions.push(
        `Turn the technique in "${shortTitle}" into a live interactive demo.`,
        `Extract the core pattern from "${shortTitle}" and compare trade-offs.`,
      );
      break;
    case "github":
      suggestions.push(
        `Review "${shortTitle}" and draft the sharpest follow-up improvement.`,
        `Trace the architecture of "${shortTitle}" and sketch an integration plan.`,
      );
      break;
    default:
      suggestions.push(
        `Synthesize "${shortTitle}" into a concrete build brief with next steps.`,
        `Build a minimal interactive proof-of-concept inspired by "${shortTitle}".`,
      );
      break;
  }

  if (focus) {
    suggestions.push(clipText(`Connect "${shortTitle}" to your current focus: ${focus}.`, 110));
  }
  return suggestions.slice(0, 3);
}

function ensureSparksDir(baseDir: string): string {
  const dir = NodePath.join(baseDir, SPARKS_DIR_NAME);
  NodeFS.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    NodeFS.chmodSync(dir, 0o700);
  } catch {
    // Best-effort on non-POSIX filesystems.
  }
  return dir;
}

/** Ensures `<baseDir>/sparks/companion.token` exists (mode 0600) and returns its hex token. */
export function ensureCompanionToken(baseDir: string): string {
  const dir = ensureSparksDir(baseDir);
  const tokenPath = NodePath.join(dir, COMPANION_TOKEN_NAME);
  try {
    const existing = NodeFS.readFileSync(tokenPath, "utf8").trim();
    if (/^[0-9a-f]{64}$/i.test(existing)) {
      return existing;
    }
  } catch {
    // Missing or unreadable token is generated below.
  }
  const generated = NodeCrypto.randomBytes(COMPANION_TOKEN_BYTES).toString("hex");
  const tempPath = `${tokenPath}.${NodeCrypto.randomUUID()}.tmp`;
  try {
    NodeFS.writeFileSync(tempPath, `${generated}\n`, { mode: 0o600, flag: "wx" });
    NodeFS.chmodSync(tempPath, 0o600);
    try {
      NodeFS.linkSync(tempPath, tokenPath);
      return generated;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        const winner = NodeFS.readFileSync(tokenPath, "utf8").trim();
        if (/^[0-9a-f]{64}$/i.test(winner)) return winner;
      }
      NodeFS.renameSync(tempPath, tokenPath);
      NodeFS.chmodSync(tokenPath, 0o600);
      return generated;
    }
  } finally {
    NodeFS.rmSync(tempPath, { force: true });
  }
}

/** Constant-time verification of `x-elements-companion-token` against `<baseDir>/sparks/companion.token`. */
export function verifyCompanionTokenValue(baseDir: string, candidate: string | undefined): boolean {
  const trimmed = candidate?.trim();
  if (!trimmed) return false;
  const tokenPath = NodePath.join(baseDir, SPARKS_DIR_NAME, COMPANION_TOKEN_NAME);
  let expected: string;
  try {
    expected = NodeFS.readFileSync(tokenPath, "utf8").trim();
  } catch {
    return false;
  }
  if (expected.length === 0) return false;
  const left = Buffer.from(trimmed, "utf8");
  const right = Buffer.from(expected, "utf8");
  if (left.byteLength !== right.byteLength) return false;
  return NodeCrypto.timingSafeEqual(left, right);
}

/** Reads excluded spark IDs from `<baseDir>/sparks/excluded.json`. */
export function readExcludedSparkIds(baseDir: string): ReadonlySet<string> {
  const excludedPath = NodePath.join(baseDir, SPARKS_DIR_NAME, EXCLUDED_JSON_NAME);
  try {
    const parsed: unknown = JSON.parse(NodeFS.readFileSync(excludedPath, "utf8"));
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter(
        (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
      ),
    );
  } catch {
    return new Set();
  }
}

/** Atomically updates `<baseDir>/sparks/excluded.json` for 1-tap `sparks.exclude`. */
export function setSparkExcluded(baseDir: string, sparkId: string, excluded = true): boolean {
  const dir = ensureSparksDir(baseDir);
  const excludedPath = NodePath.join(dir, EXCLUDED_JSON_NAME);
  const next = new Set(readExcludedSparkIds(baseDir));
  if (excluded) {
    next.add(sparkId);
  } else {
    next.delete(sparkId);
  }
  const serialized = `${JSON.stringify([...next].toSorted(), null, 2)}\n`;
  const tempPath = `${excludedPath}.${NodeCrypto.randomUUID()}.tmp`;
  try {
    NodeFS.writeFileSync(tempPath, serialized, { mode: 0o600 });
    NodeFS.chmodSync(tempPath, 0o600);
    NodeFS.renameSync(tempPath, excludedPath);
  } finally {
    NodeFS.rmSync(tempPath, { force: true });
  }
  return excluded;
}

function readCapturedSparks(baseDir: string, nowIso: string): readonly SparkItem[] {
  const capturedPath = NodePath.join(baseDir, SPARKS_DIR_NAME, CAPTURED_JSONL_NAME);
  let raw: string;
  try {
    raw = NodeFS.readFileSync(capturedPath, "utf8");
  } catch {
    return [];
  }
  const items: SparkItem[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (!isRecord(parsed)) continue;
      const url = sanitizeSparkUrl(nonEmptyString(parsed["url"]));
      const source = normalizeSource(parsed["source"], url, "browser");
      const mediaKind = normalizeMediaKind(parsed["mediaKind"], source, url, "bookmark");
      const title = nonEmptyString(parsed["title"]);
      if (!title) continue;
      const id =
        nonEmptyString(parsed["id"]) ?? deterministicSparkId(source, url, `${title}:${nowIso}`);
      const privacyRaw = nonEmptyString(parsed["privacyTier"]);
      const privacyTier: SparkPrivacyTier =
        privacyRaw === "T0" || privacyRaw === "T1" || privacyRaw === "T2" ? privacyRaw : "T1";
      items.push({
        id,
        source,
        mediaKind,
        title: clipText(title, 140),
        snippet: nonEmptyString(parsed["snippet"])
          ? clipText(String(parsed["snippet"]), 240)
          : null,
        url,
        author: nonEmptyString(parsed["author"]),
        thumbnailUrl: deriveThumbnailUrl(nonEmptyString(parsed["thumbnailUrl"]), url),
        durationLabel: nonEmptyString(parsed["durationLabel"]),
        interactedAt: normalizeIsoDateTime(parsed["interactedAt"], nowIso),
        tags: normalizeTags(Array.isArray(parsed["tags"]) ? parsed["tags"] : []),
        promptSuggestions: normalizeTags(
          Array.isArray(parsed["promptSuggestions"]) ? parsed["promptSuggestions"] : [],
        ),
        privacyTier,
      });
    } catch {
      // Skip torn JSONL lines defensively.
    }
  }
  return items;
}

/** Appends a captured spark to `<baseDir>/sparks/captured.jsonl`, deduplicating by ID or URL. */
export function appendCapturedSpark(
  baseDir: string,
  input: SparksIngestInput,
  nowMs: number,
  passportSummary: SparkPassportSummary | null,
): SparksIngestResult {
  const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
  const safeUrl = sanitizeSparkUrl(input.url);
  const source = normalizeSource(input.source, safeUrl, input.source);
  const mediaKind = normalizeMediaKind(input.mediaKind, source, safeUrl, "bookmark");
  const title = clipText(input.title, 140);
  const id = deterministicSparkId(source, safeUrl, title);

  const existing = readCapturedSparks(baseDir, nowIso);
  const duplicate = existing.find(
    (entry) => entry.id === id || (safeUrl !== null && entry.url === safeUrl),
  );
  if (duplicate !== undefined) {
    return {
      spark: {
        ...duplicate,
        promptSuggestions:
          duplicate.promptSuggestions.length > 0
            ? duplicate.promptSuggestions
            : buildPromptSuggestions(duplicate, passportSummary),
      },
      deduplicated: true,
    };
  }

  const tags = normalizeTags(input.tags ?? []);
  const spark: SparkItem = {
    id,
    source,
    mediaKind,
    title,
    snippet: input.snippet ? clipText(input.snippet, 240) : null,
    url: safeUrl,
    author: nonEmptyString(input.author),
    thumbnailUrl: deriveThumbnailUrl(nonEmptyString(input.thumbnailUrl), safeUrl),
    durationLabel: nonEmptyString(input.durationLabel),
    interactedAt: IsoDateTime.make(nowIso),
    tags,
    promptSuggestions: buildPromptSuggestions({ source, mediaKind, title, tags }, passportSummary),
    privacyTier: input.privacyTier ?? "T1",
  };

  const dir = ensureSparksDir(baseDir);
  const capturedPath = NodePath.join(dir, CAPTURED_JSONL_NAME);
  NodeFS.appendFileSync(capturedPath, `${JSON.stringify(spark)}\n`, { mode: 0o600 });
  try {
    NodeFS.chmodSync(capturedPath, 0o600);
  } catch {
    // Best-effort on non-POSIX filesystems.
  }
  return { spark, deduplicated: false };
}

function defaultTasteAtlasDirs(homeDir: string): readonly string[] {
  const candidates = [
    process.env["ELEMENTS_SPARKS_DIR"]?.trim() || null,
    NodePath.join(homeDir, ".local", "share", "taste-atlas"),
    "/Users/kvn/workspace/repos/taste-skill/examples/taste-atlas/data",
    NodePath.join(homeDir, "workspace", "repos", "taste-data"),
  ];
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const dir of candidates) {
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    unique.push(dir);
  }
  return unique;
}

function extractArrayRows(parsed: unknown): ReadonlyArray<Record<string, unknown>> {
  if (Array.isArray(parsed)) return parsed.filter(isRecord);
  if (!isRecord(parsed)) return [];
  for (const key of ["items", "entries", "bookmarks", "links", "history"]) {
    const candidate = parsed[key];
    if (Array.isArray(candidate)) return candidate.filter(isRecord);
  }
  return [];
}

function readTasteAtlasSparks(dirs: readonly string[], nowIso: string): readonly SparkItem[] {
  const files = ["bookmarks.atlas.json", "history.atlas.json", "links.atlas.json"] as const;
  const results: SparkItem[] = [];

  for (const dir of dirs) {
    if (!NodeFS.existsSync(dir)) continue;
    for (const fileName of files) {
      const filePath = NodePath.join(dir, fileName);
      if (!NodeFS.existsSync(filePath)) continue;
      let parsed: unknown;
      let fallbackIso = nowIso;
      try {
        const stat = NodeFS.statSync(filePath);
        fallbackIso = stat.mtime.toISOString();
        parsed = JSON.parse(NodeFS.readFileSync(filePath, "utf8"));
      } catch {
        continue;
      }

      const defaultSource: SparkSource =
        fileName === "bookmarks.atlas.json"
          ? "x"
          : fileName === "links.atlas.json"
            ? "browser"
            : "web";
      const rows = extractArrayRows(parsed).slice(0, PER_TASTE_FILE_LIMIT);

      for (const row of rows) {
        const url = sanitizeSparkUrl(nonEmptyString(row["url"]) ?? nonEmptyString(row["link"]));
        const source = normalizeSource(row["source"] ?? row["layer"], url, defaultSource);
        const mediaKind = normalizeMediaKind(
          row["mediaKind"] ?? row["type"],
          source,
          url,
          fileName === "links.atlas.json" ? "bookmark" : "link",
        );
        const rawTitle =
          nonEmptyString(row["title"]) ??
          nonEmptyString(row["text"]) ??
          (url ? new URL(url).hostname : null);
        if (!rawTitle) continue;
        const title = clipText(rawTitle, 120);
        const rawSnippet =
          nonEmptyString(row["snippet"]) ??
          nonEmptyString(row["text"]) ??
          nonEmptyString(row["why"]) ??
          nonEmptyString(row["description"]);
        const snippet =
          rawSnippet && clipText(rawSnippet, 240) !== title ? clipText(rawSnippet, 240) : null;

        const rawAuthor = row["author"];
        const author =
          nonEmptyString(rawAuthor) ??
          (isRecord(rawAuthor)
            ? nonEmptyString(rawAuthor["screenName"] ?? rawAuthor["name"])
            : null);

        const tags = normalizeTags([
          row["technique"],
          row["folder"],
          row["layer"],
          ...(Array.isArray(row["tags"]) ? row["tags"] : []),
        ]);
        const interactedAt = normalizeIsoDateTime(
          row["interactedAt"] ?? row["date"] ?? row["createdAt"] ?? row["timestamp"],
          fallbackIso,
        );
        const id = deterministicSparkId(source, url, `${fileName}:${String(row["id"] ?? title)}`);
        results.push({
          id,
          source,
          mediaKind,
          title,
          snippet,
          url,
          author,
          thumbnailUrl: deriveThumbnailUrl(
            nonEmptyString(row["thumbnailUrl"]) ?? nonEmptyString(row["thumb_url"]),
            url,
          ),
          durationLabel: nonEmptyString(row["durationLabel"] ?? row["duration"]),
          interactedAt,
          tags,
          promptSuggestions: [],
          privacyTier: "T1",
        });
      }
    }
  }
  return results;
}

function readGitHubSparks(ghPath: string, nowIso: string): readonly SparkItem[] {
  let parsed: unknown;
  try {
    if (!NodeFS.existsSync(ghPath)) return [];
    parsed = JSON.parse(NodeFS.readFileSync(ghPath, "utf8"));
  } catch {
    return [];
  }

  interface CandidateGhEntry {
    readonly kind: "pr" | "issue" | "repo";
    readonly row: Record<string, unknown>;
    readonly timestampIso: IsoDateTime;
  }

  const candidates: CandidateGhEntry[] = [];
  const pushRows = (kind: "pr" | "issue" | "repo", value: unknown) => {
    if (!Array.isArray(value)) return;
    for (const item of value) {
      if (!isRecord(item)) continue;
      const timestampIso = normalizeIsoDateTime(
        item["updatedAt"] ??
          item["pushedAt"] ??
          item["createdAt"] ??
          item["updated_at"] ??
          item["created_at"],
        nowIso,
      );
      candidates.push({ kind, row: item, timestampIso });
    }
  };

  if (Array.isArray(parsed)) {
    pushRows("repo", parsed);
  } else if (isRecord(parsed)) {
    pushRows("pr", parsed["prs"] ?? parsed["pullRequests"]);
    pushRows("issue", parsed["issues"]);
    pushRows("repo", parsed["repos"] ?? parsed["repositories"]);
  }

  candidates.sort((left, right) => right.timestampIso.localeCompare(left.timestampIso));

  const sparks: SparkItem[] = [];
  for (const { kind, row, timestampIso } of candidates) {
    if (sparks.length >= GITHUB_ITEM_LIMIT) break;
    const url = sanitizeSparkUrl(nonEmptyString(row["url"]) ?? nonEmptyString(row["html_url"]));
    if (!url) continue;

    const repoObj = isRecord(row["repository"]) ? row["repository"] : null;
    const repoName =
      nonEmptyString(repoObj?.["nameWithOwner"]) ??
      nonEmptyString(row["nameWithOwner"]) ??
      nonEmptyString(row["full_name"]) ??
      nonEmptyString(repoObj?.["name"]) ??
      nonEmptyString(row["name"]);
    const rawNumber = typeof row["number"] === "number" ? `#${row["number"]}` : null;
    const rawTitle = nonEmptyString(row["title"]) ?? repoName;
    if (!rawTitle) continue;

    const title = clipText(
      kind === "repo" ? rawTitle : rawNumber ? `${rawNumber} ${rawTitle}` : rawTitle,
      120,
    );
    const state = nonEmptyString(row["state"]);
    const rawBody = nonEmptyString(row["description"]) ?? nonEmptyString(row["body"]);
    const cleanBody = rawBody
      ? clipText(rawBody.replace(/^#+\s*/gm, "").replace(/`{1,3}/g, ""), 200)
      : state && repoName
        ? `${state} ${kind} in ${repoName}`
        : null;

    const author =
      repoName ??
      (isRecord(row["owner"]) ? nonEmptyString(row["owner"]["login"]) : null) ??
      (isRecord(row["author"]) ? nonEmptyString(row["author"]["login"]) : null);

    const tags = normalizeTags([kind, state, repoObj ? nonEmptyString(repoObj["name"]) : null]);
    sparks.push({
      id: deterministicSparkId("github", url, title),
      source: "github",
      mediaKind: "repo",
      title,
      snippet: cleanBody,
      url,
      author,
      thumbnailUrl: null,
      durationLabel: null,
      interactedAt: timestampIso,
      tags,
      promptSuggestions: [],
      privacyTier: "T0",
    });
  }
  return sparks;
}

function titleFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "");
    const segs = parsed.pathname.split("/").filter(Boolean);
    if (segs.length === 0) return host;
    return clipText(`${host}/${segs.slice(0, 2).join("/")}`, 100);
  } catch {
    return clipText(url, 100);
  }
}

function extractUrlsFromText(content: string): readonly string[] {
  const matches = content.match(URL_EXTRACT_PATTERN);
  if (!matches) return [];
  const urls: string[] = [];
  for (const match of matches) {
    const cleaned = match.replace(/[.,;:!?)'"\]]+$/, "");
    const safe = sanitizeSparkUrl(cleaned);
    if (safe) urls.push(safe);
  }
  return urls;
}

function readAgentsViewSparks(dbPath: string, nowIso: string): readonly SparkItem[] {
  if (!NodeFS.existsSync(dbPath)) return [];
  let db: NodeSqlite.DatabaseSync;
  try {
    db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true, timeout: 1_000 });
  } catch {
    return [];
  }

  try {
    const sessionCols = new Set(
      (
        db.prepare("SELECT name FROM pragma_table_info('sessions')").all() as ReadonlyArray<
          Record<string, unknown>
        >
      )
        .map((row) => nonEmptyString(row["name"]))
        .filter((name): name is string => name !== null),
    );
    const messageCols = new Set(
      (
        db.prepare("SELECT name FROM pragma_table_info('messages')").all() as ReadonlyArray<
          Record<string, unknown>
        >
      )
        .map((row) => nonEmptyString(row["name"]))
        .filter((name): name is string => name !== null),
    );

    if (!sessionCols.has("id") || !messageCols.has("session_id") || !messageCols.has("content")) {
      return [];
    }

    const selectParts = [
      "id",
      sessionCols.has("project") ? "project" : "'' AS project",
      sessionCols.has("display_name") ? "display_name" : "NULL AS display_name",
      sessionCols.has("first_message") ? "first_message" : "NULL AS first_message",
    ];
    const orderExpr =
      sessionCols.has("ended_at") && sessionCols.has("started_at")
        ? "COALESCE(NULLIF(ended_at, ''), NULLIF(started_at, ''))"
        : sessionCols.has("ended_at")
          ? "ended_at"
          : sessionCols.has("started_at")
            ? "started_at"
            : "rowid";
    const whereClause = sessionCols.has("deleted_at") ? "WHERE deleted_at IS NULL" : "";

    const recentSessions = db
      .prepare(
        `SELECT ${selectParts.join(", ")}, ${orderExpr} AS activity_at
         FROM sessions
         ${whereClause}
         ORDER BY ${orderExpr} DESC
         LIMIT ${AGENTSVIEW_LIMIT}`,
      )
      .all() as unknown as ReadonlyArray<Record<string, unknown>>;

    if (recentSessions.length === 0) return [];
    const sessionById = new Map<string, Record<string, unknown>>();
    const sessionIds: string[] = [];
    for (const row of recentSessions) {
      const id = nonEmptyString(row["id"]);
      if (!id) continue;
      sessionById.set(id, row);
      sessionIds.push(id);
    }

    const placeholders = sessionIds.map(() => "?").join(", ");
    const hasRole = messageCols.has("role");
    const hasTimestamp = messageCols.has("timestamp");
    const msgRows = db
      .prepare(
        `SELECT session_id, content${hasTimestamp ? ", timestamp" : ""}
         FROM messages
         WHERE session_id IN (${placeholders})
           ${hasRole ? "AND role = 'user'" : ""}
           AND (content LIKE '%https://%' OR content LIKE '%http://%')
         ${hasTimestamp ? "ORDER BY timestamp DESC" : ""}
         LIMIT ${AGENTSVIEW_LIMIT}`,
      )
      .all(...sessionIds) as unknown as ReadonlyArray<Record<string, unknown>>;

    const seenUrls = new Set<string>();
    const sparks: SparkItem[] = [];

    for (const row of msgRows) {
      const content = nonEmptyString(row["content"]);
      const sessionId = nonEmptyString(row["session_id"]);
      if (!content || !sessionId) continue;
      const session = sessionById.get(sessionId);
      const project = nonEmptyString(session?.["project"]);
      const displayName = nonEmptyString(session?.["display_name"]);
      const interactedAt = normalizeIsoDateTime(
        row["timestamp"] ?? session?.["activity_at"],
        nowIso,
      );

      for (const url of extractUrlsFromText(content)) {
        if (seenUrls.has(url)) continue;
        seenUrls.add(url);
        const inferred = inferSourceAndKindFromUrl(url, "agent", "link");
        const cleanContext = clipText(content.replace(URL_EXTRACT_PATTERN, "").trim(), 180);
        const safeDisplay =
          displayName && !PASSPORT_PRIVATE_LINE_PATTERN.test(displayName) ? displayName : null;
        const title = safeDisplay ? clipText(safeDisplay, 110) : titleFromUrl(url);
        const safeSnippet =
          cleanContext && !PASSPORT_PRIVATE_LINE_PATTERN.test(cleanContext) ? cleanContext : null;

        sparks.push({
          id: deterministicSparkId(inferred.source, url, title),
          source: inferred.source,
          mediaKind: inferred.mediaKind,
          title,
          snippet: safeSnippet,
          url,
          author: project ? `Asked in ${project}` : "Asked about",
          thumbnailUrl: deriveThumbnailUrl(null, url),
          durationLabel: null,
          interactedAt,
          tags: normalizeTags(["asked-about", project]),
          promptSuggestions: [],
          privacyTier: "T2",
        });
        if (sparks.length >= AGENTSVIEW_LIMIT) return sparks;
      }
    }
    return sparks;
  } catch {
    return [];
  } finally {
    db.close();
  }
}

function scrubPassportHeadline(rawBullet: string): string | null {
  // Strip trailing `[hash | source | date | verbatim]` citation tag.
  const withoutCitation = rawBullet.replace(/\s*`\[[^\]]*\]`\s*$/, "").trim();
  // Prefer synthesized summary after em-dash when present.
  const emDashIndex = withoutCitation.indexOf(` ${String.fromCharCode(0x2014)} `);
  const preferred =
    emDashIndex >= 0 ? withoutCitation.slice(emDashIndex + 3).trim() : withoutCitation;
  const cleaned = preferred.replace(/^[“”"'\s]+|[“”"'\s]+$/g, "").trim();
  if (cleaned.length < 8) return null;
  if (PASSPORT_PRIVATE_LINE_PATTERN.test(cleaned)) return null;
  return clipText(cleaned, 60);
}

/** Default AI Passport path under `homeDir` (or current user home). */
export function defaultPassportPath(homeDir: string = NodeOS.homedir()): string {
  return NodePath.join(homeDir, ".local", "state", "recall", "passport", "PASSPORT.md");
}

/** Reads safe metadata counts and scrubbed Taste/Goal headlines from `PASSPORT.md`. */
export function readPassportSummary(passportPath: string): SparkPassportSummary | null {
  let content: string;
  try {
    if (!NodeFS.existsSync(passportPath)) return null;
    content = NodeFS.readFileSync(passportPath, "utf8");
  } catch {
    return null;
  }

  const headerMemoriesMatch = /\b(\d+)\s+memories\b/i.exec(content);
  let totalBullets = 0;
  let tasteCount = 0;
  let ruleCount = 0;
  let section: "none" | "taste" | "goals" | "rules" | "other" = "none";
  const topFocuses: string[] = [];
  const seenFocuses = new Set<string>();

  for (const rawLine of content.split("\n")) {
    const line = rawLine.trim();
    const headingMatch = /^#{2,3}\s+(.+)$/.exec(line);
    if (headingMatch) {
      const heading = headingMatch[1]!.trim().toLowerCase();
      if (heading.includes("taste")) {
        section = "taste";
      } else if (heading.includes("project") || heading.includes("goal")) {
        section = "goals";
      } else if (heading.includes("standing rule") || heading.includes("preference")) {
        section = "rules";
      } else {
        section = "other";
      }
      continue;
    }

    if (!line.startsWith("- ")) continue;
    totalBullets += 1;
    if (section === "taste") tasteCount += 1;
    if (section === "rules") ruleCount += 1;

    if ((section === "taste" || section === "goals") && topFocuses.length < 5) {
      const headline = scrubPassportHeadline(line.slice(2));
      if (headline) {
        const key = headline.toLowerCase();
        if (!seenFocuses.has(key)) {
          seenFocuses.add(key);
          topFocuses.push(headline);
        }
      }
    }
  }

  const parsedHeaderCount = headerMemoriesMatch
    ? Number.parseInt(headerMemoriesMatch[1]!, 10)
    : NaN;
  const memoryCount = Number.isFinite(parsedHeaderCount) ? parsedHeaderCount : totalBullets;

  return {
    memoryCount: Math.max(0, memoryCount),
    tasteCount: Math.max(0, tasteCount),
    ruleCount: Math.max(0, ruleCount),
    topFocuses,
  };
}

/** Projects a deduplicated, sorted, exclusion-aware `SparksListResult` across local stores. */
export function loadSparksSnapshot(
  paths: SparksStorePaths,
  options: {
    readonly nowMs: number;
    readonly limit?: number;
    readonly sources?: readonly SparkSource[];
    readonly includeExcluded?: boolean;
  },
): SparksListResult {
  const homeDir = paths.homeDir ?? NodeOS.homedir();
  const nowIso = DateTime.formatIso(DateTime.makeUnsafe(options.nowMs));
  const tasteDirs = paths.tasteDirs ?? defaultTasteAtlasDirs(homeDir);
  const ghPath = paths.ghPath ?? NodePath.join(homeDir, ".local", "state", "recall", "gh.json");
  const agentsViewDbPath =
    paths.agentsViewDbPath ??
    NodePath.join(homeDir, ".local", "state", "agentsview", "sessions.db");
  const passportPath =
    paths.passportPath ??
    NodePath.join(homeDir, ".local", "state", "recall", "passport", "PASSPORT.md");

  const passportSummary = readPassportSummary(passportPath);
  const excludedIds = options.includeExcluded
    ? new Set<string>()
    : readExcludedSparkIds(paths.baseDir);

  const rawItems: SparkItem[] = [
    ...readCapturedSparks(paths.baseDir, nowIso),
    ...readTasteAtlasSparks(tasteDirs, nowIso),
    ...readGitHubSparks(ghPath, nowIso),
    ...readAgentsViewSparks(agentsViewDbPath, nowIso),
  ];

  // Deduplicate by ID and canonical URL, keeping the newest interaction.
  rawItems.sort((left, right) => right.interactedAt.localeCompare(left.interactedAt));
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  const connectedSet = new Set<SparkSource>();
  const deduped: SparkItem[] = [];

  for (const item of rawItems) {
    connectedSet.add(item.source);
    if (excludedIds.has(item.id)) continue;
    if (seenIds.has(item.id)) continue;
    if (item.url !== null && seenUrls.has(item.url)) continue;
    seenIds.add(item.id);
    if (item.url !== null) seenUrls.add(item.url);
    deduped.push({
      ...item,
      promptSuggestions:
        item.promptSuggestions.length > 0
          ? item.promptSuggestions
          : buildPromptSuggestions(item, passportSummary),
    });
  }

  if (passportSummary !== null) {
    connectedSet.add("passport");
  }

  const sourceFilter =
    options.sources !== undefined && options.sources.length > 0 ? new Set(options.sources) : null;
  const filtered = sourceFilter ? deduped.filter((item) => sourceFilter.has(item.source)) : deduped;
  const limit = Math.min(Math.max(1, options.limit ?? DEFAULT_LIST_LIMIT), SPARKS_LIST_MAX);
  const sparks = filtered.slice(0, limit);

  const port =
    paths.companionPort !== undefined && paths.companionPort > 0 ? paths.companionPort : 3773;
  const companionEndpointHint = `http://127.0.0.1:${port}/api/local/sparks/capture`;

  return {
    availability: sparks.length > 0 ? "ready" : "empty",
    sparks,
    connectedSources: [...connectedSet].toSorted(),
    passportSummary,
    companionEndpointHint,
  };
}
