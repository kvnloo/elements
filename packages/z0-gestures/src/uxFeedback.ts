export type UxFeedbackCategory =
  | "ergonomics"
  | "visual"
  | "gesture"
  | "performance"
  | "navigation"
  | "other";

export interface UxComplaintMatch {
  readonly category: UxFeedbackCategory;
  readonly summary: string;
}

export interface AnonymizedUxFeedbackItem {
  readonly id: string;
  readonly createdAt: string;
  readonly screen: string;
  readonly category: UxFeedbackCategory;
  readonly text: string;
}

const UNIX_USER_PATH_RE = /\/(?:Users|home)\/[^\s"'`,;)]+/g;
const WIN_USER_PATH_RE = /[A-Za-z]:\\Users\\[^\s"'`,;)]+/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g;
const TOKEN_RE =
  /\b(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|Bearer\s+[A-Za-z0-9._-]{12,})\b/gi;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi;
const URL_CRED_RE = /(https?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi;
const HEX_HASH_RE = /\b[0-9a-f]{32,}\b/gi;

/** Strips paths, emails, IPs, credentials, tokens, UUIDs, and long hex IDs from UX text. */
export function anonymizeUxFeedback(raw: string): string {
  return raw
    .replace(URL_CRED_RE, "$1[redacted]@")
    .replace(TOKEN_RE, "[token]")
    .replace(EMAIL_RE, "[email]")
    .replace(UUID_RE, "[id]")
    .replace(UNIX_USER_PATH_RE, "[path]")
    .replace(WIN_USER_PATH_RE, "[path]")
    .replace(IPV4_RE, "[ip]")
    .replace(HEX_HASH_RE, "[hash]")
    .replace(/\s+/g, " ")
    .trim();
}

const COMPLAINT_RULES: ReadonlyArray<{
  readonly category: UxFeedbackCategory;
  readonly trigger: RegExp;
}> = [
  {
    category: "visual",
    trigger:
      /\b(blur|wallpaper|glass|contrast|bleed|overlap|clip(?:ping|ped)?|too dark|black screen|unreadable|glitch|ugly|font)\b/i,
  },
  {
    category: "ergonomics",
    trigger:
      /\b(unreachable|thumb|one[- ]?handed|too high|at the top|move to (?:the )?bottom|hard to reach|tap target|too small)\b/i,
  },
  {
    category: "gesture",
    trigger: /\b(swipe|scroll ?bar|scrubber|pull down|one ui|island|cutout|notch|gestures?)\b/i,
  },
  {
    category: "navigation",
    trigger:
      /\b(settings button|filter icon|switch model|harness indicator|navigation bar|wrong tab)\b/i,
  },
  {
    category: "performance",
    trigger: /\b(jank|flicker|stutter|freeze|lag(?:gy|ging)?|slow to open)\b/i,
  },
];

const APP_SURFACE_CONTEXT_RE =
  /\b(app|ui|ux|screen|button|header|bar|composer|tab|menu|card|modal|sheet|elements|z0live|settings|usage|blur|wallpaper|swipe|scrollbar|scroll bar|island|cutout)\b/i;

const NEGATIVE_CODING_RE =
  /\b(fix (?:this|the) test|unit test|vitest|pytest|typecheck|eslint|oxlint|sql|postgres|webpack|vite|docker|kubernetes|terraform|migration|endpoint|api route|compile error|git rebase)\b/i;

/** Detects genuine UI/UX complaints about the mobile app while ignoring coding prompts. */
export function detectUxComplaint(message: string): UxComplaintMatch | null {
  const trimmed = message.trim();
  if (trimmed.length < 12 || trimmed.length > 600) return null;
  if (NEGATIVE_CODING_RE.test(trimmed)) return null;
  if (!APP_SURFACE_CONTEXT_RE.test(trimmed)) return null;

  for (const rule of COMPLAINT_RULES) {
    if (rule.trigger.test(trimmed)) {
      const clean = anonymizeUxFeedback(trimmed);
      return {
        category: rule.category,
        summary: clean.length <= 160 ? clean : `${clean.slice(0, 157)}…`,
      };
    }
  }
  return null;
}

/** Formats anonymized UX feedback items as a clean Markdown digest for GitHub or copying. */
export function formatUxFeedbackDigest(items: ReadonlyArray<AnonymizedUxFeedbackItem>): string {
  if (items.length === 0) return "No queued UX feedback items.";
  const lines = [
    `## Anonymized UX Feedback (${items.length})`,
    "",
    ...items.map(
      (item, idx) =>
        `${idx + 1}. **[${item.category}]** (${item.screen}): ${anonymizeUxFeedback(item.text)}`,
    ),
    "",
    "_All paths, IPs, emails, tokens, and identifiers were stripped locally on device._",
  ];
  return lines.join("\n");
}

/** Builds a pre-filled GitHub issue URL using `.github/ISSUE_TEMPLATE/ux-feedback.yml`. */
export function buildUxFeedbackIssueUrl(
  items: ReadonlyArray<AnonymizedUxFeedbackItem>,
  repo = "kvnloo/elements",
): string {
  const title =
    items.length === 1
      ? `[UX Feedback] ${items[0]!.screen}: ${anonymizeUxFeedback(items[0]!.text).slice(0, 60)}`
      : `[UX Feedback] Batch (${items.length} anonymized mobile UX notes)`;
  const body = formatUxFeedbackDigest(items);
  const categories = [...new Set(items.map((item) => item.category))].join(", ");
  const params = new URLSearchParams({
    template: "ux-feedback.yml",
    title,
    categories,
    summary: body,
  });
  return `https://github.com/${repo}/issues/new?${params.toString()}`;
}
