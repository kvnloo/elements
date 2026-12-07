import { describe, expect, it } from "vite-plus/test";

import {
  extractContentTokens,
  isWithinEditDistance,
  looksLikeNaturalLanguageQuery,
  rankFuzzyFallbackThreads,
  scoreFuzzySubsequence,
  scoreFuzzyThreadCandidate,
} from "./fuzzyThreadSearch.ts";

describe("fuzzyThreadSearch", () => {
  it("matches ordered subsequences and acronym-like fragments", () => {
    expect(
      scoreFuzzySubsequence("lqd gls", "120fps Voice Animations & Liquid Glass"),
    ).toBeGreaterThan(0.5);
    expect(scoreFuzzySubsequence("lqd gls", "Elements & Liquid Glass")).toBeGreaterThan(0.5);
    expect(
      scoreFuzzySubsequence("dmnds", "Surface Overlooked Dev Velocity Diamonds"),
    ).toBeGreaterThan(0.5);
    expect(scoreFuzzySubsequence("elmnt", "Elements App UX Audit and Redesign")).toBeGreaterThan(
      0.55,
    );
    expect(scoreFuzzySubsequence("xyz", "Elements App UX Audit")).toBe(0);
  });

  it("extracts content tokens while stripping conversational filler", () => {
    expect(extractContentTokens("where did we talk about small model token savings")).toEqual([
      "small",
      "model",
      "token",
      "savings",
    ]);
    expect(extractContentTokens("the chat where we fixed swipe cards")).toEqual([
      "fixed",
      "swipe",
      "cards",
    ]);
  });

  it("handles bounded edit distance including transpositions", () => {
    expect(isWithinEditDistance("seach", "search", 1)).toBe(true);
    expect(isWithinEditDistance("saerch", "search", 1)).toBe(true);
    expect(isWithinEditDistance("liqiud", "liquid", 1)).toBe(true);
    expect(isWithinEditDistance("banana", "search", 2)).toBe(false);
  });

  it("finds threads with conversational queries, typos, and partial overlap", () => {
    const threads = [
      {
        id: "t1",
        title: "Small Model Savings and Missed Ideas",
        branch: "main",
        projectTitle: "home",
        previewText: "Qwen3.5-4B cut token costs by 95% and surfaced diamonds in the rough",
      },
      {
        id: "t2",
        title: "120fps Voice Animations & Liquid Glass",
        branch: "feat/liquid-glass",
        projectTitle: "elements",
        previewText: "card swipe redesign and thumb zone dock",
      },
      {
        id: "t3",
        title: "Unrelated Postgres Migration",
        branch: "fix/pg",
        projectTitle: "backend",
        previewText: "vacuum analyze index",
      },
    ];

    const nlRanked = rankFuzzyFallbackThreads(
      threads,
      "that chat where we cut token costs with a small model",
      (t) => t,
    );
    expect(nlRanked.map((r) => r.item.id)).toEqual(["t1"]);

    const typoRanked = rankFuzzyFallbackThreads(threads, "liqiud glss voise", (t) => t);
    expect(typoRanked[0]?.item.id).toBe("t2");

    const subseqRanked = rankFuzzyFallbackThreads(threads, "lqd gls", (t) => t);
    expect(subseqRanked[0]?.item.id).toBe("t2");

    const reversedConsonants = rankFuzzyFallbackThreads(threads, "gls lqd vce", (t) => t);
    expect(reversedConsonants[0]?.item.id).toBe("t2");
  });

  it("detects natural language queries for Ask AI highlighting", () => {
    expect(looksLikeNaturalLanguageQuery("where did we discuss liquid glass")).toBe(true);
    expect(looksLikeNaturalLanguageQuery("small model token savings")).toBe(true);
    expect(looksLikeNaturalLanguageQuery("liquid glass?")).toBe(true);
    expect(looksLikeNaturalLanguageQuery("glass")).toBe(false);
    expect(looksLikeNaturalLanguageQuery("pr 144")).toBe(false);
  });

  it("rejects noisy coincidental hits on unrelated short queries", () => {
    const score = scoreFuzzyThreadCandidate("qz", {
      title: "Elements App UX Audit and Redesign",
    });
    expect(score).toBeNull();
  });
});
