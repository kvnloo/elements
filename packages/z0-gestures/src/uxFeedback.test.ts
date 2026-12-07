import { describe, expect, it } from "vite-plus/test";

import {
  anonymizeUxFeedback,
  buildUxFeedbackIssueUrl,
  detectUxComplaint,
  formatUxFeedbackDigest,
} from "./uxFeedback.ts";

describe("uxFeedback", () => {
  it("strips paths, emails, IPs, tokens, URL creds, UUIDs, and hex hashes", () => {
    const raw =
      "User alice@example.com on 100.117.226.39:5555 editing /Users/kvn/workspace/wt/test.ts " +
      "with sk-secret1234567890abcdef and https://user:pass123@studio.local " +
      "id 123e4567-e89b-12d3-a456-426614174000 commit abcdef0123456789abcdef0123456789abcdef01";
    const clean = anonymizeUxFeedback(raw);

    expect(clean).not.toContain("alice@example.com");
    expect(clean).not.toContain("100.117.226.39");
    expect(clean).not.toContain("/Users/kvn");
    expect(clean).not.toContain("sk-secret");
    expect(clean).not.toContain("pass123");
    expect(clean).not.toContain("123e4567");
    expect(clean).not.toContain("abcdef0123456789abcdef");
  });

  it("detects genuine mobile UX complaints cleanly", () => {
    const blur = detectUxComplaint(
      "Live blur in the app doesn't show up over my wallpaper except in app switcher",
    );
    expect(blur?.category).toBe("visual");

    const topButtons = detectUxComplaint(
      "The buttons at the top of the screen are unreachable one-handed and should move to the bottom",
    );
    expect(topButtons?.category).toBe("ergonomics");
  });

  it("ignores normal coding prompts so agents do not nag on code tasks", () => {
    expect(
      detectUxComplaint("Fix this unit test in git rebase where vitest fails typecheck"),
    ).toBeNull();
    expect(
      detectUxComplaint("Refactor SQL migration for the postgres endpoint and check docker logs"),
    ).toBeNull();
    expect(detectUxComplaint("ok")).toBeNull();
  });

  it("builds digest and pre-filled GitHub issue URL", () => {
    const items = [
      {
        id: "1",
        createdAt: "2026-12-07T00:00:00.000Z",
        screen: "Usage",
        category: "ergonomics" as const,
        text: "Cost and Tokens tabs at /Users/kvn/secret should sit at bottom",
      },
    ];
    const digest = formatUxFeedbackDigest(items);
    expect(digest).toContain("[ergonomics]");
    expect(digest).not.toContain("/Users/kvn");

    const url = buildUxFeedbackIssueUrl(items);
    expect(url).toContain("https://github.com/kvnloo/elements/issues/new?");
    expect(url).toContain("template=ux-feedback.yml");
    expect(decodeURIComponent(url)).not.toContain("/Users/kvn");
  });
});
