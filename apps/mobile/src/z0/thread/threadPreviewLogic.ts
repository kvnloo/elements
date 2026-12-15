/**
 * Pure logic for Dash-style force-touch thread preview activation and compact transcript extraction.
 */
export const FORCE_TOUCH_DELTA = 0.22;
export const FORCE_TOUCH_SLOP_PX = 8;
export const FORCE_TOUCH_HOLD_MS = 380;

export interface ForceTouchSample {
  readonly baselineForce: number | null;
  readonly currentForce: number | null | undefined;
  readonly movedPx: number;
}

/**
 * Triggers preview early on pressure-capable touchscreens (Android pressure / iOS 3D Touch)
 * without firing during scroll or card swipe gestures.
 */
export function shouldTriggerForceTouch(sample: ForceTouchSample): boolean {
  if (!Number.isFinite(sample.movedPx) || sample.movedPx > FORCE_TOUCH_SLOP_PX) {
    return false;
  }
  const current = sample.currentForce;
  if (typeof current !== "number" || !Number.isFinite(current) || current <= 0) {
    return false;
  }
  if (
    sample.baselineForce !== null &&
    Number.isFinite(sample.baselineForce) &&
    sample.baselineForce > 0
  ) {
    return current >= 0.45 && current - sample.baselineForce >= FORCE_TOUCH_DELTA - 1e-9;
  }
  return current >= 0.68;
}

export interface PreviewSegment {
  readonly text: string;
  readonly bold: boolean;
}

export interface PreviewLine {
  readonly bullet: boolean;
  readonly segments: ReadonlyArray<PreviewSegment>;
}

function boldSegments(line: string): ReadonlyArray<PreviewSegment> {
  const out: PreviewSegment[] = [];
  const rx = /\*\*(?=\S)(.+?)(?<=\S)\*\*/g;
  let last = 0;
  for (const m of line.matchAll(rx)) {
    if (m.index > last) out.push({ text: line.slice(last, m.index), bold: false });
    out.push({ text: m[1]!, bold: true });
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push({ text: line.slice(last), bold: false });
  return out;
}

/**
 * Turns the small markdown subset seen in thread previews into display lines: `- `/`* ` bullets
 * and `**bold**` spans, so the bubble never shows raw markers.
 */
export function formatPreviewMarkdown(text: string): ReadonlyArray<PreviewLine> {
  return text.split(/\r?\n/).map((raw) => {
    const m = /^\s*[-*]\s+(.*)$/.exec(raw);
    return { bullet: m !== null, segments: boldSegments(m ? m[1]! : raw) };
  });
}

export interface PreviewMessageSource {
  readonly id: string;
  readonly role: "user" | "assistant" | "system";
  readonly text: string;
  readonly streaming?: boolean;
}

export interface PreviewQueuedMessageSource {
  readonly messageId: string;
  readonly text: string;
}

export interface PreviewMessage {
  readonly id: string;
  readonly role: "user" | "assistant" | "system";
  readonly text: string;
  readonly streaming?: boolean;
  readonly queued?: boolean;
}

/**
 * Builds the bounded message list for the floating thread popup window, merging optimistic
 * outbox messages so replies sent from the bottom input bar appear immediately.
 */
export function extractPreviewMessages(input: {
  readonly messages?: ReadonlyArray<PreviewMessageSource> | null;
  readonly queuedMessages?: ReadonlyArray<PreviewQueuedMessageSource> | null;
  readonly fallbackLatestMessageText?: string | null;
  readonly limit?: number;
}): ReadonlyArray<PreviewMessage> {
  const limit = Math.max(1, input.limit ?? 14);
  const out: PreviewMessage[] = [];
  const seenIds = new Set<string>();

  for (const msg of input.messages ?? []) {
    const trimmed = msg.text.trim();
    if (trimmed.length === 0) continue;
    seenIds.add(msg.id);
    out.push({
      id: msg.id,
      role: msg.role,
      text: trimmed,
      ...(msg.streaming ? { streaming: true } : {}),
    });
  }

  for (const queued of input.queuedMessages ?? []) {
    const trimmed = queued.text.trim();
    if (trimmed.length === 0 || seenIds.has(queued.messageId)) continue;
    seenIds.add(queued.messageId);
    out.push({
      id: queued.messageId,
      role: "user",
      text: trimmed,
      queued: true,
    });
  }

  if (out.length === 0) {
    const fallback = input.fallbackLatestMessageText?.trim();
    if (fallback && fallback.length > 0) {
      out.push({
        id: "shell-preview",
        role: "assistant",
        text: fallback,
      });
    }
  }

  return out.length > limit ? out.slice(out.length - limit) : out;
}
