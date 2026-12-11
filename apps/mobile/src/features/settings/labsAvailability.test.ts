import { describe, expect, it } from "vite-plus/test";

import { environmentOffersLabsCapability, hasAnyLabsFeature } from "./labsAvailability";

const env = (phase: string, capabilities: Record<string, unknown> | null) => ({
  connection: { phase },
  serverConfig: capabilities ? { environment: { capabilities } } : null,
});

describe("Settings > Labs availability", () => {
  it("is empty (so the screen must explain itself) with no machines", () => {
    expect(hasAnyLabsFeature([])).toBe(false);
  });

  it("is empty while connecting or when the server has not loaded its config", () => {
    expect(hasAnyLabsFeature([env("connecting", { peerLinks: true })])).toBe(false);
    expect(hasAnyLabsFeature([env("connected", null)])).toBe(false);
  });

  it("is empty when a connected (older) server advertises no Labs capability", () => {
    expect(hasAnyLabsFeature([env("connected", { somethingElse: true })])).toBe(false);
    expect(hasAnyLabsFeature([env("connected", { peerLinks: false })])).toBe(false);
  });

  it("has Labs content for each advertised capability on a connected machine", () => {
    for (const capability of ["peerLinks", "fastWorktreeCheckout", "agentFeedback"]) {
      expect(hasAnyLabsFeature([env("connected", { [capability]: true })])).toBe(true);
    }
  });

  it("ignores disconnected machines even when they advertise the capability", () => {
    expect(
      environmentOffersLabsCapability(env("disconnected", { peerLinks: true }), "peerLinks"),
    ).toBe(false);
    expect(
      hasAnyLabsFeature([
        env("disconnected", { peerLinks: true }),
        env("connected", { agentFeedback: true }),
      ]),
    ).toBe(true);
  });
});
