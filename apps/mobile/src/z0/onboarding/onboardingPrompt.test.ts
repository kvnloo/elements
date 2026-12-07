import { describe, expect, it } from "vite-plus/test";
import type { SecurityCanaryResult } from "@t3tools/contracts";
import { ELEMENTS_MOBILE_TASTE_SKILL } from "@t3tools/z0-openui/mobile-taste-skill";

import { buildVisualOnboardingPrompt } from "./onboardingPrompt";

const SAMPLE_CANARY: SecurityCanaryResult = {
  checkedAt: "2026-12-07T06:30:00.000Z",
  platform: "darwin",
  effectivePosture: "balanced-vaulted",
  defaultRuntimeMode: "approval-required",
  secretStoreEncrypted: true,
  browserCookieImportBlocked: true,
  sentinelProxyReady: true,
  passedCount: 5,
  totalCount: 5,
  probes: [
    {
      id: "vault-encryption",
      label: "Encrypted secret store",
      category: "secrets",
      status: "pass",
      detail: "AES-256-GCM local vault verified.",
    },
    {
      id: "cookie-lock",
      label: "Browser cookie lock",
      category: "browser",
      status: "pass",
      detail: "Keychain browser cookie reads blocked.",
    },
  ],
};

describe("buildVisualOnboardingPrompt", () => {
  it("embeds the mobile taste skill and all 4 visual onboarding beats", () => {
    const prompt = buildVisualOnboardingPrompt({
      canary: SAMPLE_CANARY,
      connectedSources: ["youtube", "github"],
      passportSummary: {
        memoryCount: 42,
        tasteCount: 11,
        ruleCount: 6,
        topFocuses: ["mobile craft", "spatial UI"],
      },
      companionEndpointHint: "http://127.0.0.1:49321/sparks",
    });

    expect(prompt).toContain(ELEMENTS_MOBILE_TASTE_SKILL);
    expect(prompt).toContain("Beat 1");
    expect(prompt).toContain("Data Flywheel");
    expect(prompt).toContain("PendingUserInputCard");
    expect(prompt).toContain("ask_question");
    expect(prompt).toContain("Beat 2");
    expect(prompt).toContain("Trust Boundary");
    expect(prompt).toContain("Local Vault");
    expect(prompt).toContain("Scoped Broker");
    expect(prompt).toContain("Hard Kernel Wall");
    expect(prompt).toContain("Local Exports Only");
    expect(prompt).toContain("Read-Only Sync + Vault");
    expect(prompt).toContain("Full Agent + Bot Screen");
    expect(prompt).toContain('kind: "receipt"');
    expect(prompt).toContain("Beat 3");
    expect(prompt).toContain("Connector Hub");
    expect(prompt).toContain("request_secret");
    expect(prompt).toContain("SecretRequestCard");
    expect(prompt).toContain("onboard.mjs");
    expect(prompt).toContain("Beat 4");
    expect(prompt).toContain("openui-v2");
    expect(prompt).toContain("Gallery");
    expect(prompt).toContain("What does this inspire you to create?");

    // Live telemetry injection
    expect(prompt).toContain("Checks passed: 5/5");
    expect(prompt).toContain("Encrypted secret store: yes");
    expect(prompt).toContain("Local Passport: 42 memories, 11 taste rules, 6 boundaries");
    expect(prompt).toContain("http://127.0.0.1:49321/sparks");

    // Zero violet hex codes
    for (const violet of ["#9333ea", "#c084fc", "#a78bfa", "#a15fb5"]) {
      expect(prompt.toLowerCase()).not.toContain(violet);
    }
  });

  it("degrades gracefully when canary and passport snapshots are absent", () => {
    const prompt = buildVisualOnboardingPrompt();
    expect(prompt).toContain("not preloaded");
    expect(prompt).toContain("No Spark sources connected yet");
    expect(prompt).toContain("What does this inspire you to create?");
  });
});
