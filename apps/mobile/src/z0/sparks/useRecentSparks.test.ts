import { describe, expect, it } from "vite-plus/test";
import type { SparkItem } from "@t3tools/contracts";

import {
  clearActiveSpark,
  getActiveSparkState,
  selectActiveSpark,
  subscribeActiveSpark,
} from "./sparkContextStore";
import {
  availableSparkSources,
  buildSparkCreationPrompt,
  buildSparkVoiceContext,
  defaultSparkPrompts,
  filterSparksBySource,
  formatSparkMediaBadge,
  formatSparkRelativeAge,
  formatSparkSourceLabel,
  isSafeSparkUrl,
  resolveSparkPrompts,
  sparkSourceBrand,
} from "./sparksHelpers";

const SAMPLE_VIDEO: SparkItem = {
  id: "spark-yt-1",
  source: "youtube",
  mediaKind: "video",
  title: "How Spider-Verse blends stepped 2s animation with painterly shading",
  snippet: "Breakdown of halftone shadow planes and motion smear frames.",
  url: "https://youtube.com/watch?v=demo123",
  author: "Cinema Craft",
  thumbnailUrl: "https://i.ytimg.com/vi/demo123/hqdefault.jpg",
  durationLabel: "14:20",
  interactedAt: "2026-12-07T06:15:00.000Z",
  tags: ["shader", "motion"],
  promptSuggestions: ["Extract shader tricks", "Build a Three.js halftone demo"],
  privacyTier: "T1",
};

const SAMPLE_REPO: SparkItem = {
  id: "spark-gh-2",
  source: "github",
  mediaKind: "repo",
  title: "kvnloo/radial-atlas",
  snippet: "Canvas radial navigation engine with inertial physics.",
  url: "https://github.com/kvnloo/radial-atlas",
  author: "kvnloo",
  thumbnailUrl: null,
  durationLabel: null,
  interactedAt: "2026-12-05T06:15:00.000Z",
  tags: ["canvas"],
  promptSuggestions: [],
  privacyTier: "T0",
};

describe("sparksHelpers", () => {
  it("formats source labels, brands, media badges, and relative ages", () => {
    expect(formatSparkSourceLabel("x")).toBe("X");
    expect(formatSparkSourceLabel("youtube")).toBe("YouTube");
    expect(formatSparkSourceLabel("agent")).toBe("Recent ask");
    expect(sparkSourceBrand("obsidian").name).toBe("Obsidian");
    expect(formatSparkMediaBadge("video", "14:20")).toBe("Video · 14:20");
    expect(formatSparkMediaBadge("repo", null)).toBe("Repo");

    const now = Date.parse("2026-12-07T06:45:00.000Z");
    expect(formatSparkRelativeAge("2026-12-07T06:44:40.000Z", now)).toBe("just now");
    expect(formatSparkRelativeAge("2026-12-07T06:15:00.000Z", now)).toBe("30m");
    expect(formatSparkRelativeAge("2026-12-05T06:15:00.000Z", now)).toBe("2d");
    expect(formatSparkRelativeAge("not-a-date", now)).toBe("");
  });

  it("uses Passport-grounded prompts when present and media-kind defaults when empty", () => {
    expect(resolveSparkPrompts(SAMPLE_VIDEO)).toEqual([
      "Extract shader tricks",
      "Build a Three.js halftone demo",
    ]);
    expect(resolveSparkPrompts(SAMPLE_REPO)).toEqual(defaultSparkPrompts(SAMPLE_REPO));
    expect(resolveSparkPrompts(SAMPLE_REPO).length).toBe(3);
  });

  it("filters by source, lists available sources, and validates URLs", () => {
    const items = [SAMPLE_VIDEO, SAMPLE_REPO];
    expect(availableSparkSources(items)).toEqual(["youtube", "github"]);
    expect(filterSparksBySource(items, "all")).toHaveLength(2);
    expect(filterSparksBySource(items, "github")).toEqual([SAMPLE_REPO]);
    expect(isSafeSparkUrl(SAMPLE_VIDEO.url)).toBe(true);
    expect(isSafeSparkUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeSparkUrl(null)).toBe(false);
  });

  it("formats creation prompts with provenance, intent, and phone craft guidance", () => {
    const prompt = buildSparkCreationPrompt(SAMPLE_VIDEO, "Build a compact WebGL shader toy");
    expect(prompt).toContain("Source: YouTube (Video · 14:20)");
    expect(prompt).toContain(SAMPLE_VIDEO.title);
    expect(prompt).toContain("Author: Cinema Craft");
    expect(prompt).toContain("Build a compact WebGL shader toy");
    expect(prompt).toContain("#d7b986");
    expect(prompt).toContain("no violet");
  });

  it("builds voice context payloads cleanly", () => {
    const payload = buildSparkVoiceContext(SAMPLE_VIDEO);
    expect(payload).toMatchObject({
      active_spark: {
        id: "spark-yt-1",
        source: "youtube",
        source_label: "YouTube",
        title: SAMPLE_VIDEO.title,
      },
    });
  });
});

describe("sparkContextStore", () => {
  it("tracks active Spark selection, prefill prompt, clearing, and subscriptions", () => {
    clearActiveSpark();
    let notifications = 0;
    const unsubscribe = subscribeActiveSpark(() => {
      notifications += 1;
    });
    expect(getActiveSparkState()).toEqual({ activeSpark: null, prefillPrompt: null });

    selectActiveSpark(SAMPLE_VIDEO, "Extract shader tricks");
    expect(getActiveSparkState()).toEqual({
      activeSpark: SAMPLE_VIDEO,
      prefillPrompt: "Extract shader tricks",
    });
    expect(notifications).toBe(1);

    clearActiveSpark();
    expect(getActiveSparkState()).toEqual({ activeSpark: null, prefillPrompt: null });
    expect(notifications).toBe(2);
    unsubscribe();
  });
});
