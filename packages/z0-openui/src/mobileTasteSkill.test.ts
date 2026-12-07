import * as NodeAssert from "node:assert/strict";
import { it as test } from "vite-plus/test";

import { countTasteSkillWords, ELEMENTS_MOBILE_TASTE_SKILL } from "./mobileTasteSkill.ts";

const SLOP_BUZZWORDS = [
  "revolutionary",
  "unleash",
  "seamless",
  "elevate",
  "supercharge",
  "empower",
  "delve",
  "unlock",
  "game-changer",
  "synergy",
  "cutting-edge",
  "next-gen",
] as const;

test("mobile taste skill stays within its compact 260-word budget", () => {
  const words = countTasteSkillWords(ELEMENTS_MOBILE_TASTE_SKILL);
  NodeAssert.ok(words >= 180, `Expected rich guidance (>=180 words), got ${words}`);
  NodeAssert.ok(words <= 260, `Expected compact skill (<=260 words), got ${words}`);
});

test("mobile taste skill contains zero generic AI slop buzzwords", () => {
  const lower = ELEMENTS_MOBILE_TASTE_SKILL.toLowerCase();
  for (const word of SLOP_BUZZWORDS) {
    NodeAssert.ok(!lower.includes(word), `Skill prose must not include slop buzzword "${word}"`);
  }
});

test("mobile taste skill encodes primitive routing, tokens, gold rim, no-violet, and layout rules", () => {
  for (const required of [
    "z0_card",
    "openui-v2",
    "html_preview",
    "html_render",
    ":root",
    "--background",
    "--foreground",
    "#d7b986",
    "Never use violet",
    "44px",
    "sentence case",
    "15px",
    "8 nodes max",
    "Spark",
  ]) {
    NodeAssert.ok(
      ELEMENTS_MOBILE_TASTE_SKILL.includes(required),
      `Expected mobile taste skill to include "${required}"`,
    );
  }
});
