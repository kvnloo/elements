import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  UsageLimitSourceId,
} from "@t3tools/contracts";
import { CHATGPT_USAGE_URL } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const checkedAt = "2026-10-25T16:00:00.000Z";

function managedChatGpt(instanceId: string, displayName: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    displayName,
    enabled: true,
    installed: true,
    version: "0.164.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt,
      windows: [],
      unavailable: { reason: "unsupported", message: "Track usage in ChatGPT." },
      externalUsage: { label: "ChatGPT usage", url: CHATGPT_USAGE_URL },
    },
  };
}

describe("UsageLimitsPooled ChatGPT usage card", () => {
  it("names the managed connections it covers", async () => {
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              managedChatGpt("chatgpt_work", "ChatGPT Work"),
              managedChatGpt("chatgpt_personal", "ChatGPT Personal"),
            ],
          },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />,
    );

    await expect
      .element(screen.getByText("ChatGPT Work on Desk, ChatGPT Personal on Desk"))
      .toBeVisible();
    await expect
      .element(screen.getByText("View usage in ChatGPT with your connected account."))
      .toBeVisible();
  });
});

describe("UsageLimitsPooled next refill", () => {
  it("skips elapsed resets while waiting for refreshed account data", async () => {
    function account(instanceId: string, usedPercent: number, resetsAt: string): ServerProvider {
      return {
        ...managedChatGpt(instanceId, instanceId),
        usageLimits: {
          checkedAt,
          windows: [{ id: "weekly", label: "Weekly", kind: "weekly", usedPercent, resetsAt }],
        },
      };
    }
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              account("Work", 20, "2026-10-25T17:00:00.000Z"),
              account("Personal", 60, "2026-10-25T18:00:00.000Z"),
            ],
          },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse("2026-10-25T17:30:00Z")} />,
    );
    await expect.element(screen.getByText("↻ +30%", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("↻ +30% in 30m")).toBeVisible();

    await screen.rerender(
      <UsageLimitsPooled presentations={presentations} now={Date.parse("2026-10-25T18:00:00Z")} />,
    );
    await expect.element(screen.getByText(/^↻ \+\d+%$/)).not.toBeInTheDocument();
  });
});

describe("UsageLimitsPooled HTTP quota partitioned cards", () => {
  it("renders all sr:free providers in one proportionally partitioned bar and switches to per-provider model partitions", async () => {
    const presentations = new Map([
      [
        EnvironmentId.make("studio"),
        {
          entry: { target: { label: "Studio" } },
          serverConfig: {
            providers: [],
            usageLimitSources: [
              {
                id: UsageLimitSourceId.make("http-sr-free"),
                kind: "http" as const,
                label: "sr:free",
                checkedAt,
                accounts: [],
                quotaAccounts: [
                  {
                    id: "kilo",
                    label: "Kilo",
                    weight: 3,
                    subtitle: "3/3 ready",
                    accentColor: "#22c55e",
                    windows: [
                      {
                        id: "sr-free-pool",
                        kind: "other" as const,
                        label: "Free pool",
                        usedPercent: 0,
                        partitions: [
                          { id: "kilo:m1", label: "kilo-m1", usedPercent: 0, status: "ready" },
                          { id: "kilo:m2", label: "kilo-m2", usedPercent: 0, status: "ready" },
                          { id: "kilo:m3", label: "kilo-m3", usedPercent: 0, status: "ready" },
                        ],
                      },
                    ],
                  },
                  {
                    id: "openrouter",
                    label: "OpenRouter",
                    weight: 2,
                    subtitle: "1/2 ready · 1 cooling",
                    accentColor: "#6366f1",
                    windows: [
                      {
                        id: "sr-free-pool",
                        kind: "other" as const,
                        label: "Free pool",
                        usedPercent: 50,
                        resetsAt: "2026-10-25T16:30:00.000Z",
                        partitions: [
                          { id: "or:m1", label: "or-ready", usedPercent: 0, status: "ready" },
                          {
                            id: "or:m2",
                            label: "or-cooling",
                            usedPercent: 100,
                            status: "cooling",
                            detail: "429 cooling · boat",
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      ],
    ]);

    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />,
    );

    // Combined view (default): single weighted card for all sr:free providers (80% left, 4/5 ready)
    await expect.element(screen.getByText("sr:free")).toBeVisible();
    await expect.element(screen.getByText("Free pool")).toBeVisible();
    await expect.element(screen.getByText("80%")).toBeVisible();
    await expect.element(screen.getByText("4/5 ready")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: /Kilo: 100% left/ })).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: /OpenRouter: 50% left/ }))
      .toBeVisible();

    // Switch to per-provider view: each provider gets a card partitioned by its free models
    await screen.getByRole("button", { name: "By provider" }).click();
    await expect.element(screen.getByText("3/3 ready")).toBeVisible();
    await expect.element(screen.getByText("1/2 ready · 1 cooling")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: /kilo-m1: 100% left/ })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: /or-cooling: 0% left/ })).toBeVisible();
  });
});
