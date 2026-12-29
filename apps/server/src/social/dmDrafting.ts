import type { DraftDmInput, SocialProvider } from "@t3tools/contracts";

/**
 * Pure helpers for the draft-only DM flow. Everything here returns text or a link for the person
 * to open. Nothing sends a message, and there is no network access in this module.
 */

const MAX_DRAFT_TITLE = 100;
const MAX_NOTE = 600;

const stripAt = (value: string): string => value.trim().replace(/^@+/u, "");

const clip = (value: string, max: number): string => {
  const collapsed = value.replace(/\s+/gu, " ").trim();
  return collapsed.length <= max ? collapsed : `${collapsed.slice(0, max - 1).trimEnd()}…`;
};

/**
 * Returns `value` as an https URL, or null. http is upgraded, and every other scheme is refused
 * (`javascript:`, `data:`, `file:`, `blob:`, `vbscript:`), as are URLs with embedded credentials.
 */
export const safeHttpsUrl = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username !== "" || url.password !== "") return null;
  if (url.hostname === "") return null;
  url.protocol = "https:";
  return url.toString();
};

const EMAIL_PATTERN = /^[^\s@<>?&=,;:"]+@[^\s@<>?&=,;:"]+\.[^\s@<>?&=,;:"]+$/u;

const isPlausibleEmail = (value: string): boolean => EMAIL_PATTERN.test(value);

/** The handle a platform link names, taken from the input or the profile URL. */
export const resolveHandle = (input: {
  readonly platform: SocialProvider;
  readonly handle?: string | undefined;
  readonly url?: string | undefined;
  readonly login: string;
}): string | null => {
  const explicit = input.handle === undefined ? "" : stripAt(input.handle);
  if (explicit !== "") return explicit;
  if (input.platform === "github") return input.login;
  const url = safeHttpsUrl(input.url);
  if (url === null) return null;
  const segments = new URL(url).pathname.split("/").filter((segment) => segment.length > 0);
  // Bluesky and LinkedIn put the handle after /profile/ and /in/.
  const index = segments[0] === "profile" || segments[0] === "in" ? 1 : 0;
  const segment = segments[index];
  return segment === undefined ? null : stripAt(segment);
};

const subjectFor = (input: DraftDmInput): string => {
  const repo = input.repo?.trim();
  if (input.prNumber !== undefined) {
    return `${repo ? `${repo}#` : "PR #"}${input.prNumber}${input.prTitle ? ` ${clip(input.prTitle, MAX_DRAFT_TITLE)}` : ""}`;
  }
  if (input.issueNumber !== undefined) {
    return `${repo ? `${repo}#` : "Issue #"}${input.issueNumber}${input.issueTitle ? ` ${clip(input.issueTitle, MAX_DRAFT_TITLE)}` : ""}`;
  }
  return repo ? repo : "your work on GitHub";
};

const contextSentence = (input: DraftDmInput): string => {
  const repo = input.repo?.trim();
  const where = repo ? ` on ${repo}` : "";
  if (input.prNumber !== undefined) {
    const title = input.prTitle ? ` "${clip(input.prTitle, MAX_DRAFT_TITLE)}"` : "";
    return `I came across PR #${input.prNumber}${title}${where}.`;
  }
  if (input.issueNumber !== undefined) {
    const title = input.issueTitle ? ` "${clip(input.issueTitle, MAX_DRAFT_TITLE)}"` : "";
    return `I came across issue #${input.issueNumber}${title}${where}.`;
  }
  return repo ? `I saw your work${where}.` : "I came across your work on GitHub.";
};

const firstName = (input: DraftDmInput): string => {
  const name = input.displayName?.trim();
  if (name) return name.split(/\s+/u)[0] ?? name;
  return input.login;
};

/** A short, editable first message grounded in the PR or issue in view. */
export const buildDraft = (input: DraftDmInput): string => {
  const lines = [`Hi ${firstName(input)},`, "", contextSentence(input)];
  const note = input.note?.trim();
  if (note) lines.push(clip(note, MAX_NOTE));
  lines.push(
    input.prNumber !== undefined || input.issueNumber !== undefined
      ? "Happy to talk it through here if that is easier than the thread."
      : "Would be good to compare notes if you have a few minutes.",
  );
  return lines.join("\n");
};

export const buildDeepLink = (input: {
  readonly platform: SocialProvider;
  readonly login: string;
  readonly handle?: string | undefined;
  readonly url?: string | undefined;
  readonly subject: string;
  readonly body: string;
}): string | null => {
  const handle = resolveHandle(input);
  const profileUrl = safeHttpsUrl(input.url);
  switch (input.platform) {
    case "x":
      return handle === null
        ? "https://x.com/messages/compose"
        : `https://x.com/${encodeURIComponent(handle)}`;
    case "github":
      return handle === null ? null : `https://github.com/${encodeURIComponent(handle)}`;
    case "linkedin":
    case "bluesky":
      return profileUrl;
    case "email": {
      const address = handle ?? stripAt(input.url?.replace(/^mailto:/iu, "") ?? "");
      if (!isPlausibleEmail(address)) return null;
      const query = `subject=${encodeURIComponent(input.subject)}&body=${encodeURIComponent(input.body)}`;
      return `mailto:${address}?${query}`;
    }
    case "discord":
    case "mastodon":
    case "website":
    case "youtube":
    case "twitch":
    case "instagram":
    case "facebook":
    case "reddit":
    case "generic":
      return profileUrl;
  }
};

const BEEPER_NETWORKS: Partial<Record<SocialProvider, string>> = {
  x: "twitter",
  linkedin: "linkedin",
  instagram: "instagram",
  facebook: "facebook",
  discord: "discord",
  bluesky: "bluesky",
};

/** A best-effort `beeper://` compose link for networks Beeper bridges. Null elsewhere. */
export const buildBeeperUri = (input: {
  readonly platform: SocialProvider;
  readonly login: string;
  readonly handle?: string | undefined;
  readonly url?: string | undefined;
  readonly body: string;
}): string | null => {
  const network = BEEPER_NETWORKS[input.platform];
  const handle = resolveHandle(input);
  if (network === undefined || handle === null) return null;
  return `beeper://compose?network=${encodeURIComponent(network)}&handle=${encodeURIComponent(handle)}&text=${encodeURIComponent(input.body)}`;
};

const BLOCKING_STATES = new Set(["COOLDOWN_30D", "DO_NOT_CONTACT"]);

/** Wavelength's reciprocity state as a one-line warning, or null when contact is fine. */
export const reciprocityWarningFor = (state: string | null | undefined): string | null => {
  const normalized = state?.trim().toUpperCase();
  if (normalized === undefined || !BLOCKING_STATES.has(normalized)) return null;
  return normalized === "DO_NOT_CONTACT"
    ? "Wavelength marks this person as do not contact. Think twice before reaching out."
    : "You contacted this person within the last 30 days. Wait before sending another message.";
};

const recipientLabel = (input: DraftDmInput): string => {
  const name = input.displayName?.trim();
  return name ? `${name} (@${input.login})` : `@${input.login}`;
};

/** The local answer to `social.draftDm`, used whenever Wavelength is down or has nothing. */
export const draftDmLocally = (input: DraftDmInput, reciprocityState?: string | null) => {
  const draft = buildDraft(input);
  const subject = subjectFor(input);
  return {
    platform: input.platform,
    recipient: recipientLabel(input),
    draft,
    deepLink: buildDeepLink({ ...input, subject, body: draft }),
    beeperUri: buildBeeperUri({ ...input, body: draft }),
    reciprocityWarning: reciprocityWarningFor(reciprocityState),
  };
};
