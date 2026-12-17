import { describe, expect, it } from "vite-plus/test";
import type { HermesChatConversation } from "@t3tools/contracts";

import {
  hermesChatsNotice,
  hermesChatsStatus,
  filterHermesConversations,
  formatHermesConversationTitle,
  formatHermesRelativeAge,
} from "./hermesChatHelpers";

const SAMPLE: HermesChatConversation[] = [
  {
    sessionKey: "profile:tek:session:20261206_1",
    profile: "tek",
    displayName: null,
    title: "Nick Kyrgios Spider-Verse highlight video",
    userName: null,
    platform: "gui",
    chatType: null,
    lastActivityAt: "2026-12-06T18:30:00.000Z",
    messageCount: 117,
    latestMessagePreview: "Neon is done with clip picking",
    running: false,
  },
  {
    sessionKey: "agent:main:telegram:dm:1",
    profile: "default",
    displayName: "Kevin Telegram",
    title: null,
    userName: "kvn",
    platform: "telegram",
    chatType: "dm",
    lastActivityAt: "2026-12-06T18:55:00.000Z",
    messageCount: 24,
    latestMessagePreview: "Shipped the PR",
    running: true,
  },
];

describe("hermesChatsStatus", () => {
  it("separates an old server from an empty, off, or failing one", () => {
    expect(hermesChatsStatus({ availability: "ready", error: null })).toBe("ready");
    expect(hermesChatsStatus({ availability: "hermes-off", error: null })).toBe("hermes-off");
    expect(hermesChatsStatus({ availability: "unavailable", error: null })).toBe("unavailable");
    expect(hermesChatsStatus({ availability: null, error: null })).toBe("loading");
    expect(
      hermesChatsStatus({ availability: null, error: "Unknown request tag: hermes.chatList" }),
    ).toBe("unsupported");
    expect(hermesChatsStatus({ availability: null, error: "socket closed" })).toBe("error");
    expect(hermesChatsNotice("unsupported")).toContain("too old");
    expect(hermesChatsNotice("ready")).toBeNull();
    expect(hermesChatsNotice("hermes-off")).toBeNull();
  });
});

describe("useHermesChats helpers", () => {
  it("formats titles and relative ages cleanly", () => {
    expect(formatHermesConversationTitle(SAMPLE[0]!)).toBe(
      "Nick Kyrgios Spider-Verse highlight video",
    );
    expect(formatHermesConversationTitle(SAMPLE[1]!)).toBe("Kevin Telegram");
    expect(
      formatHermesRelativeAge("2026-12-06T18:55:00.000Z", Date.parse("2026-12-06T19:00:00.000Z")),
    ).toBe("5m");
  });

  it("filters Hermes conversations by searchQuery, harness, bot/profile, and status", () => {
    expect(
      filterHermesConversations(SAMPLE, {
        searchQuery: "kyrgios",
        harness: null,
        bot: null,
        status: "all",
      }).map((c) => c.profile),
    ).toEqual(["tek"]);

    expect(
      filterHermesConversations(SAMPLE, {
        searchQuery: "",
        harness: "claude",
        bot: null,
        status: "all",
      }),
    ).toEqual([]);

    expect(
      filterHermesConversations(SAMPLE, {
        searchQuery: "",
        harness: "hermes",
        bot: "tek",
        status: "all",
      }).map((c) => c.sessionKey),
    ).toEqual(["profile:tek:session:20261206_1"]);

    expect(
      filterHermesConversations(SAMPLE, {
        searchQuery: "",
        harness: "hermes",
        bot: null,
        status: "working",
      }).map((c) => c.profile),
    ).toEqual(["default"]);
  });
});
