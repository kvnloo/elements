import { describe, expect, it } from "vite-plus/test";

import { isGroupExpanded, modelFamily, modelMatchesQuery } from "./modelPickerLogic";

describe("modelFamily", () => {
  it("maps drivers and labels to chips", () => {
    expect(modelFamily({ providerDriver: "claudeAgent" })).toBe("claude");
    expect(modelFamily({ providerDriver: "codex" })).toBe("openai");
    expect(modelFamily({ providerLabel: "Gemini CLI" })).toBe("google");
    expect(modelFamily({ providerKey: "hermes" })).toBe("hermes");
    expect(modelFamily({ providerLabel: "OMP" })).toBe("omp");
    expect(modelFamily({ providerLabel: "Pi" })).toBe("pi");
    expect(modelFamily({ providerLabel: "Other" })).toBeNull();
  });
});

describe("modelMatchesQuery", () => {
  it("requires every term across label, subtitle and provider", () => {
    const option = { label: "Opus 4.7", subtitle: "1M context" };
    expect(modelMatchesQuery("opus claude", option, "Claude")).toBe(true);
    expect(modelMatchesQuery("opus gpt", option, "Claude")).toBe(false);
    expect(modelMatchesQuery("  ", option, "Claude")).toBe(true);
  });
});

describe("isGroupExpanded", () => {
  const base = { activeProviderKey: "a", toggled: new Set<string>(), searching: false };
  it("opens only the active provider by default", () => {
    expect(isGroupExpanded({ ...base, providerKey: "a" })).toBe(true);
    expect(isGroupExpanded({ ...base, providerKey: "b" })).toBe(false);
  });
  it("toggling flips the default; searching opens everything", () => {
    const toggled = new Set(["a", "b"]);
    expect(isGroupExpanded({ ...base, providerKey: "a", toggled })).toBe(false);
    expect(isGroupExpanded({ ...base, providerKey: "b", toggled })).toBe(true);
    expect(isGroupExpanded({ ...base, providerKey: "c", searching: true })).toBe(true);
  });
});
