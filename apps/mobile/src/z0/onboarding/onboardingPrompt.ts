/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import type { SecurityCanaryResult, SparkPassportSummary } from "@t3tools/contracts";
import { ELEMENTS_MOBILE_TASTE_SKILL } from "@t3tools/z0-openui/mobile-taste-skill";

export interface VisualOnboardingPromptInput {
  readonly canary?: SecurityCanaryResult | null;
  readonly passportSummary?: SparkPassportSummary | null;
  readonly connectedSources?: ReadonlyArray<string>;
  readonly companionEndpointHint?: string | null;
}

function formatCanarySnapshot(canary: SecurityCanaryResult | null | undefined): string {
  if (!canary) {
    return "Live security canary snapshot: not preloaded by the mobile client (inspect local sandbox/vault posture and report real observed checks; never fabricate pass counts).";
  }
  const probeLines = canary.probes.map(
    (probe) => `- [${probe.status}] ${probe.label} (${probe.category}): ${probe.detail}`,
  );
  return [
    `Live security canary snapshot (checked ${canary.checkedAt}):`,
    `- Platform: ${canary.platform} · Posture: ${canary.effectivePosture} · Default runtime: ${canary.defaultRuntimeMode}`,
    `- Checks passed: ${canary.passedCount}/${canary.totalCount}`,
    `- Encrypted secret store: ${canary.secretStoreEncrypted ? "yes" : "no"} · Browser cookie import blocked: ${canary.browserCookieImportBlocked ? "yes" : "no"} · Sentinel egress proxy ready: ${canary.sentinelProxyReady ? "yes" : "no"}`,
    ...probeLines,
  ].join("\n");
}

function formatSparksSnapshot(input: VisualOnboardingPromptInput): string {
  const lines: string[] = [];
  if (input.connectedSources && input.connectedSources.length > 0) {
    lines.push(`Connected Spark sources: ${input.connectedSources.join(", ")}`);
  }
  if (input.passportSummary) {
    const p = input.passportSummary;
    const focusLine = p.topFocuses.length > 0 ? ` · Focuses: ${p.topFocuses.join(", ")}` : "";
    lines.push(
      `Local Passport: ${p.memoryCount} memories, ${p.tasteCount} taste rules, ${p.ruleCount} boundaries${focusLine}`,
    );
  }
  if (input.companionEndpointHint) {
    lines.push(`Localhost browser companion endpoint: ${input.companionEndpointHint}`);
  }
  return lines.length > 0
    ? lines.join("\n")
    : "No Spark sources connected yet. Help the user connect local exports and read-only sources safely.";
}

/** Stable first line of every onboarding prompt; identifies an unsent onboarding draft. */
export const ONBOARDING_PROMPT_OPENING =
  "Guide the user through Elements' interactive 4-beat visual setup and personal Sparks onboarding. Move one beat at a time, waiting for each answer before advancing.";

/**
 * Builds the 4-beat LLM-guided visual onboarding orchestrator prompt with embedded
 * mobile craft rules and live mechanical security canary telemetry.
 */
export function buildVisualOnboardingPrompt(input: VisualOnboardingPromptInput = {}): string {
  return [
    ONBOARDING_PROMPT_OPENING,
    ELEMENTS_MOBILE_TASTE_SKILL,
    formatCanarySnapshot(input.canary),
    formatSparksSnapshot(input),
    `Onboarding beats (strict order, phone-first craft):

Beat 1: Focus interview + Data Flywheel
- Call \`ask_question\` (renders native \`PendingUserInputCard\`) to learn what the user wants to build, learn, or automate this week.
- Call \`html_preview\` at width 390 then \`html_render\` to show a crisp Data Flywheel diagram (<=8 nodes, \`:root\` theme tokens, \`#d7b986\` gold selection rim, zero violet) illustrating how local Sparks, Passport taste rules, and finished creations compound privately on the user's machine.

Beat 2: Trust Boundary + Privacy Posture + Live Enforcement Proof
- Call \`html_preview\` at width 390 then \`html_render\` for an interactive Trust Boundary diagram with 3 zones: \`Local Vault\`, \`#d7b986\` \`Scoped Broker\`, and \`Hard Kernel Wall\`.
- Use \`ask_question\` to let the user choose their privacy posture:
  1. \`Local Exports Only\`
  2. \`Read-Only Sync + Vault\`
  3. \`Full Agent + Bot Screen\`
- Emit a live \`z0_card\` fence (\`kind: "receipt"\`) as an Enforcement Proof summarizing the real \`security.canary\` results above (never invent checks).

Beat 3: Connector Hub + Zero-Paste Secrets
- Call \`html_preview\` at width 390 then \`html_render\` for a Connector Hub map covering \`X\`, \`YouTube\`, \`Browser Companion\`, \`GitHub\`, \`ChatGPT/Claude export\`, \`Obsidian\`, and \`Google kvault\`.
- Mechanical secret rule: NEVER ask the user to paste tokens, API keys, cookies, or passwords into chat. For any credentialed tool, ALWAYS call \`request_secret\` (native \`SecretRequestCard\` / \`secretRef\`). Route static archive exports through \`onboard.mjs\` or the local drop-zone folder.

Beat 4: Immediate Recent Sparks Showcase
- Inspect the user's real local Sparks and render an \`openui-v2\` \`Board\` with a \`Gallery\` panel of real recent interactions (real thumbnails, provenance, age, and grounded prompt suggestions; never fabricate images or URLs).
- Close by asking directly: "What does this inspire you to create?"`,
  ].join("\n\n");
}
