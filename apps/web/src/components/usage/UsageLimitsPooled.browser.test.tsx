import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import {
  deriveProviderInstanceEntries,
  resolveProviderInstanceInitials,
} from "~/providerInstances";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const now = Date.parse("2026-01-01T00:00:00.000Z");

function claude(instanceId: string, usedPercent: number, resetsAt: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: "Claude",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: `${instanceId}@example.com` },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: "2026-01-01T00:00:00.000Z",
      windows: [
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent,
          resetsAt,
          windowDurationMins: 7 * 24 * 60,
        },
      ],
    },
  };
}

it.each([
  ["default account resets first", "2026-01-03T00:00:00.000Z", "2026-01-07T00:00:00.000Z"],
  ["second account resets first", "2026-01-07T00:00:00.000Z", "2026-01-03T00:00:00.000Z"],
])("popover badges match the model picker when the %s", async (_, defaultReset, secondReset) => {
  const providers = [
    claude("claudeAgent", 88, defaultReset),
    claude("claudeAgent_2", 0, secondReset),
  ];
  const entries = deriveProviderInstanceEntries(providers);
  const [defaultBadge, secondBadge] = entries.map((entry) =>
    resolveProviderInstanceInitials(entry, entries),
  );
  expect(defaultBadge).not.toBe(secondBadge);

  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <UsageLimitsPooled
        now={now}
        presentations={
          new Map([
            [
              EnvironmentId.make("primary"),
              { entry: { target: { label: "Local" } }, serverConfig: { providers } },
            ],
          ])
        }
      />
    </RegistryContext.Provider>,
  );

  const popoverBadge = async (segment: RegExp, left: string) => {
    await screen.getByRole("button", { name: segment }).first().hover();
    // The outgoing segment's panel stays mounted while the shared popover moves.
    const panel = () => page.getByRole("dialog").query()?.querySelector("[data-current]");
    await expect.poll(() => panel()?.textContent).toContain(left);
    return panel()?.querySelector("[aria-hidden]:not(svg)")?.textContent;
  };
  expect({
    default: await popoverBadge(/12% left/, "12%"),
    second: await popoverBadge(/100% left/, "100%"),
  }).toEqual({ default: defaultBadge, second: secondBadge });
});

function antigravity(input: {
  readonly instanceId: string;
  readonly displayName: string;
  readonly email: string;
  readonly geminiSessionUsed: number;
  readonly geminiSessionResetsAt?: string;
  readonly claudeSessionUsed: number;
  readonly claudeSessionResetsAt?: string;
  readonly geminiWeeklyUsed: number;
  readonly geminiWeeklyResetsAt?: string;
  readonly claudeWeeklyUsed: number;
  readonly claudeWeeklyResetsAt?: string;
}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(input.instanceId),
    driver: ProviderDriverKind.make("antigravity"),
    displayName: input.displayName,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: input.email },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: "2026-01-01T00:00:00.000Z",
      windows: [
        {
          id: "gemini-5h",
          kind: "session",
          label: "Session",
          usedPercent: input.geminiSessionUsed,
          ...(input.geminiSessionResetsAt ? { resetsAt: input.geminiSessionResetsAt } : {}),
          windowDurationMins: 5 * 60,
        },
        {
          id: "gemini-weekly",
          kind: "weekly",
          label: "Weekly",
          usedPercent: input.geminiWeeklyUsed,
          ...(input.geminiWeeklyResetsAt ? { resetsAt: input.geminiWeeklyResetsAt } : {}),
          windowDurationMins: 7 * 24 * 60,
        },
        {
          id: "3p-5h",
          kind: "session",
          label: "Claude and GPT session",
          usedPercent: input.claudeSessionUsed,
          ...(input.claudeSessionResetsAt ? { resetsAt: input.claudeSessionResetsAt } : {}),
          windowDurationMins: 5 * 60,
        },
        {
          id: "3p-weekly",
          kind: "weekly",
          label: "Claude and GPT weekly",
          usedPercent: input.claudeWeeklyUsed,
          ...(input.claudeWeeklyResetsAt ? { resetsAt: input.claudeWeeklyResetsAt } : {}),
          windowDurationMins: 7 * 24 * 60,
        },
      ],
    },
  };
}

it("pools Antigravity windows into split Gemini and Claude & GPT bars", async () => {
  const providers = [
    antigravity({
      instanceId: "antigravity",
      displayName: "Gemini / Antigravity · kvnloo (proton)",
      email: "kvnloo@proton.me",
      geminiSessionUsed: 31,
      geminiSessionResetsAt: "2026-01-01T00:25:00.000Z",
      claudeSessionUsed: 0,
      geminiWeeklyUsed: 43,
      geminiWeeklyResetsAt: "2026-01-01T13:04:00.000Z",
      claudeWeeklyUsed: 59,
      claudeWeeklyResetsAt: "2026-01-02T09:00:00.000Z",
    }),
    antigravity({
      instanceId: "antigravity_2",
      displayName: "Gemini / Antigravity · veeman961",
      email: "veeman961@gmail.com",
      geminiSessionUsed: 6,
      geminiSessionResetsAt: "2026-01-01T04:20:00.000Z",
      claudeSessionUsed: 0,
      geminiWeeklyUsed: 15,
      geminiWeeklyResetsAt: "2026-01-07T07:00:00.000Z",
      claudeWeeklyUsed: 5,
    }),
  ];

  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <div className="w-[360px]">
        <UsageLimitsPooled
          now={now}
          presentations={
            new Map([
              [
                EnvironmentId.make("primary"),
                { entry: { target: { label: "Local" } }, serverConfig: { providers } },
              ],
            ])
          }
        />
      </div>
    </RegistryContext.Provider>,
  );

  // Two combined timeframe rows instead of four family-first rows.
  expect(screen.getByText("Session", { exact: true }).elements()).toHaveLength(1);
  expect(screen.getByText("Weekly", { exact: true }).elements()).toHaveLength(1);
  expect(screen.getByText("Claude and GPT session").query()).toBeNull();
  expect(screen.getByText("Claude and GPT weekly").query()).toBeNull();
  expect(screen.getByText("Gemini", { exact: true }).elements()).toHaveLength(2);
  expect(screen.getByText("Claude & GPT", { exact: true }).elements()).toHaveLength(2);

  // Combined 50/50 headlines and per-family percentages match Kevin's numbers.
  await expect.element(screen.getByText("91%")).toBeVisible();
  await expect.element(screen.getByText("70%")).toBeVisible();
  await expect.element(screen.getByText("82%")).toBeVisible();
  await expect.element(screen.getByText("71%")).toBeVisible();
  await expect.element(screen.getByText("68%")).toBeVisible();

  const panel = () => page.getByRole("dialog").query()?.querySelector("[data-current]");

  // Hovering bar segments opens the shared popover with the matching family and remaining %.
  await screen
    .getByRole("button", { name: /Gemini · Gemini \/ Antigravity · kvnloo \(proton\): 69% left/ })
    .first()
    .hover();
  await expect.poll(() => panel()?.textContent).toContain("Gemini");
  await expect.poll(() => panel()?.textContent).toContain("69%");

  await screen
    .getByRole("button", {
      name: /Claude & GPT · Gemini \/ Antigravity · kvnloo \(proton\): 41% left/,
    })
    .first()
    .hover();
  await expect.poll(() => panel()?.textContent).toContain("Claude & GPT");
  await expect.poll(() => panel()?.textContent).toContain("41%");

  // Clicking a narrow grouped legend cell opens the popover and stays mounted.
  await screen
    .getByRole("button", {
      name: /Claude & GPT · Gemini \/ Antigravity · veeman961: 95% left/,
    })
    .last()
    .click();
  await expect.poll(() => panel()?.textContent).toContain("Claude & GPT");
  await expect.poll(() => panel()?.textContent).toContain("95%");
});

it("renders a single-account Antigravity split bar without redundant legend rows", async () => {
  const providers = [
    antigravity({
      instanceId: "antigravity",
      displayName: "Antigravity",
      email: "solo@example.com",
      geminiSessionUsed: 31,
      geminiSessionResetsAt: "2026-01-01T00:25:00.000Z",
      claudeSessionUsed: 0,
      geminiWeeklyUsed: 43,
      geminiWeeklyResetsAt: "2026-01-01T13:04:00.000Z",
      claudeWeeklyUsed: 59,
      claudeWeeklyResetsAt: "2026-01-02T09:00:00.000Z",
    }),
  ];

  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <div className="w-[360px]">
        <UsageLimitsPooled
          now={now}
          presentations={
            new Map([
              [
                EnvironmentId.make("primary"),
                { entry: { target: { label: "Local" } }, serverConfig: { providers } },
              ],
            ])
          }
        />
      </div>
    </RegistryContext.Provider>,
  );

  expect(screen.getByText("Session", { exact: true }).elements()).toHaveLength(1);
  expect(screen.getByText("Weekly", { exact: true }).elements()).toHaveLength(1);
  expect(screen.getByText(/^Segment /).query()).toBeNull();
  // Only the four bar segment triggers (2 per timeframe), no duplicated legend buttons.
  expect(screen.getByRole("button", { name: /Antigravity:/ }).elements()).toHaveLength(4);

  const panel = () => page.getByRole("dialog").query()?.querySelector("[data-current]");
  await screen.getByRole("button", { name: /Gemini · Antigravity: 57% left/ }).hover();
  await expect.poll(() => panel()?.textContent).toContain("Gemini");
  await expect.poll(() => panel()?.textContent).toContain("57%");

  await screen.getByRole("button", { name: /Claude & GPT · Antigravity: 41% left/ }).hover();
  await expect.poll(() => panel()?.textContent).toContain("Claude & GPT");
  await expect.poll(() => panel()?.textContent).toContain("41%");
});

it("keeps wide split-bar legends visible and skips accounts absent from a timeframe", async () => {
  const fullAccount = antigravity({
    instanceId: "antigravity",
    displayName: "Gemini / Antigravity · full",
    email: "full@example.com",
    geminiSessionUsed: 30,
    claudeSessionUsed: 10,
    geminiWeeklyUsed: 40,
    claudeWeeklyUsed: 60,
  });
  const sessionOnlyAccount: ServerProvider = {
    ...antigravity({
      instanceId: "antigravity_2",
      displayName: "Gemini / Antigravity · session-only",
      email: "session-only@example.com",
      geminiSessionUsed: 20,
      claudeSessionUsed: 0,
      geminiWeeklyUsed: 0,
      claudeWeeklyUsed: 0,
    }),
    usageLimits: {
      checkedAt: "2026-01-01T00:00:00.000Z",
      windows: [
        {
          id: "gemini-5h",
          kind: "session",
          label: "Session",
          usedPercent: 20,
          windowDurationMins: 5 * 60,
        },
        {
          id: "3p-5h",
          kind: "session",
          label: "Claude and GPT session",
          usedPercent: 0,
          windowDurationMins: 5 * 60,
        },
      ],
    },
  };

  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <div className="w-[960px]">
        <UsageLimitsPooled
          now={now}
          presentations={
            new Map([
              [
                EnvironmentId.make("primary"),
                {
                  entry: { target: { label: "Local" } },
                  serverConfig: { providers: [fullAccount, sessionOnlyAccount] },
                },
              ],
            ])
          }
        />
      </div>
    </RegistryContext.Provider>,
  );

  // Full account appears in both Session and Weekly legends; session-only account only in Session.
  expect(screen.getByText("Gemini / Antigravity · full").elements()).toHaveLength(2);
  expect(screen.getByText("Gemini / Antigravity · session-only").elements()).toHaveLength(1);
});

it("unmounts an open grouped popover when its trigger disappears on live transitions", async () => {
  const first = antigravity({
    instanceId: "antigravity",
    displayName: "Antigravity One",
    email: "one@example.com",
    geminiSessionUsed: 30,
    claudeSessionUsed: 10,
    geminiWeeklyUsed: 40,
    claudeWeeklyUsed: 20,
  });
  const second = antigravity({
    instanceId: "antigravity_2",
    displayName: "Antigravity Two",
    email: "two@example.com",
    geminiSessionUsed: 50,
    claudeSessionUsed: 25,
    geminiWeeklyUsed: 60,
    claudeWeeklyUsed: 35,
  });
  const firstGeminiOnly: ServerProvider = {
    ...first,
    usageLimits: {
      checkedAt: "2026-01-01T00:00:00.000Z",
      windows: [
        {
          id: "gemini-5h",
          kind: "session",
          label: "Session",
          usedPercent: 30,
          windowDurationMins: 5 * 60,
        },
      ],
    },
  };
  const view = (providers: readonly ServerProvider[]) => (
    <RegistryContext.Provider value={appAtomRegistry}>
      <div className="w-[360px]">
        <UsageLimitsPooled
          now={now}
          presentations={
            new Map([
              [
                EnvironmentId.make("primary"),
                { entry: { target: { label: "Local" } }, serverConfig: { providers } },
              ],
            ])
          }
        />
      </div>
    </RegistryContext.Provider>
  );

  await using screen = await render(view([first, second]));
  const dialog = () => page.getByRole("dialog").query();

  // Open from a multi-account grouped legend cell, then drop to one account (legend unmounts).
  await screen
    .getByRole("button", { name: /Gemini · Antigravity One: 70% left/ })
    .last()
    .click();
  await expect.poll(() => dialog()?.textContent).toContain("70%");

  await screen.rerender(view([first]));
  await expect.poll(() => dialog()).toBeNull();

  // Open from the single-account grouped bar, then transition grouped -> ungrouped.
  await screen.getByRole("button", { name: /Gemini · Antigravity One: 70% left/ }).hover();
  await expect.poll(() => dialog()?.textContent).toContain("Gemini");

  await screen.rerender(view([firstGeminiOnly]));
  await expect.poll(() => dialog()).toBeNull();

  // The ungrouped trigger can still open the shared popover cleanly afterward.
  await screen
    .getByRole("button", { name: /Antigravity One: 70% left/ })
    .first()
    .hover();
  await expect.poll(() => dialog()?.textContent).toContain("70%");
});

it("keeps the popover open and labels an unknown non-hyphenated Antigravity window with an empty label", async () => {
  const base = antigravity({
    instanceId: "antigravity",
    displayName: "Antigravity One",
    email: "one@example.com",
    geminiSessionUsed: 30,
    claudeSessionUsed: 10,
    geminiWeeklyUsed: 40,
    claudeWeeklyUsed: 20,
  });
  const withCustom: ServerProvider = {
    ...base,
    usageLimits: {
      checkedAt: "2026-01-01T00:00:00.000Z",
      windows: [
        {
          id: "gemini-5h",
          kind: "session",
          label: "Session",
          usedPercent: 30,
          windowDurationMins: 5 * 60,
        },
        {
          id: "custom",
          kind: "session",
          label: "",
          usedPercent: 20,
          windowDurationMins: 5 * 60,
        },
      ],
    },
  };

  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <div className="w-[360px]">
        <UsageLimitsPooled
          now={now}
          presentations={
            new Map([
              [
                EnvironmentId.make("primary"),
                {
                  entry: { target: { label: "Local" } },
                  serverConfig: { providers: [withCustom] },
                },
              ],
            ])
          }
        />
      </div>
    </RegistryContext.Provider>,
  );

  // Open the shared popover on Gemini first, then move to the custom segment.
  await screen.getByRole("button", { name: /Gemini · Antigravity One: 70% left/ }).hover();
  await expect.poll(() => page.getByRole("dialog").query()?.textContent).toContain("Gemini");

  await screen.getByRole("button", { name: /Antigravity One: 80% left/ }).hover();
  await expect.poll(() => page.getByRole("dialog").query()?.textContent).toContain("80%");
  await expect.poll(() => page.getByRole("dialog").query()?.textContent).toContain("custom");
});

it("keeps the popover open when opening a grouped segment whose group label is empty", async () => {
  const base = antigravity({
    instanceId: "antigravity",
    displayName: "Antigravity One",
    email: "one@example.com",
    geminiSessionUsed: 30,
    claudeSessionUsed: 10,
    geminiWeeklyUsed: 40,
    claudeWeeklyUsed: 20,
  });
  const withBlankGroup: ServerProvider = {
    ...base,
    usageLimits: {
      checkedAt: "2026-01-01T00:00:00.000Z",
      windows: [
        {
          id: "gemini-5h",
          kind: "session",
          label: "Session",
          usedPercent: 30,
          windowDurationMins: 5 * 60,
        },
        {
          id: "",
          kind: "session",
          label: "",
          usedPercent: 20,
          windowDurationMins: 5 * 60,
        },
      ],
    },
  };

  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <div className="w-[360px]">
        <UsageLimitsPooled
          now={now}
          presentations={
            new Map([
              [
                EnvironmentId.make("primary"),
                {
                  entry: { target: { label: "Local" } },
                  serverConfig: { providers: [withBlankGroup] },
                },
              ],
            ])
          }
        />
      </div>
    </RegistryContext.Provider>,
  );

  const blankTrigger = screen.getByRole("button", { name: /Antigravity One: 80% left/ });
  await blankTrigger.click();
  await expect.poll(() => blankTrigger.element().hasAttribute("data-popup-open")).toBe(true);
  await expect.poll(() => page.getByRole("dialog").query()?.hasAttribute("data-open")).toBe(true);
  expect(page.getByRole("dialog").query()?.textContent).toContain("80%");
});
