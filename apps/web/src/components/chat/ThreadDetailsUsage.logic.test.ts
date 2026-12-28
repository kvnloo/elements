import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageLimits,
  UsageLimitSourceSnapshot,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import { describe, expect, it } from "vite-plus/test";

import { poolSources, resolveThreadDetailsLimits } from "./ThreadDetailsUsage.logic";

const now = Date.parse("2026-10-30T12:00:00.000Z");
const checkedAt = "2026-10-30T11:59:00.000Z";
const claude = ProviderDriverKind.make("claudeAgent");
const codex = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("claudeAgent");

function limitsAt(usedPercent: number): ServerProviderUsageLimits {
  return {
    checkedAt,
    windows: [
      {
        id: "five_hour",
        kind: "session",
        label: "Session",
        usedPercent,
        windowDurationMins: 300,
        resetsAt: "2026-10-30T13:17:00.000Z",
      },
    ],
  };
}

const unsupported: ServerProviderUsageLimits = {
  checkedAt,
  windows: [],
  unavailable: { reason: "unsupported" },
};

function claudeInstance(usageLimits: ServerProviderUsageLimits): ServerProvider {
  return {
    instanceId,
    driver: claude,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: {
      status: "authenticated",
      type: "customEndpoint",
      label: "Custom API endpoint",
      endpoint: "http://127.0.0.1:8317",
    },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits,
  };
}

interface HubAccountInput {
  readonly id: string;
  readonly driver?: ProviderDriverKind;
  readonly models?: readonly string[];
  readonly limits: ServerProviderUsageLimits;
}

function hub(
  label: string,
  accounts: readonly HubAccountInput[],
  origin = "http://127.0.0.1:8317",
): UsageLimitSourceSnapshot {
  return {
    id: UsageLimitSourceId.make(label),
    kind: "cliproxy",
    label,
    origin,
    checkedAt,
    accounts: accounts.map((account) => ({
      id: account.id,
      driver: account.driver ?? claude,
      ...(account.models ? { models: account.models } : {}),
      usageLimits: account.limits,
    })),
  };
}

function shown(
  own: ServerProviderUsageLimits,
  sources: readonly UsageLimitSourceSnapshot[],
  model: string | null,
) {
  const resolved = resolveThreadDetailsLimits(
    instanceId,
    model,
    [claudeInstance(own)],
    sources,
    now,
  );
  if (resolved?.kind !== "pool") return resolved;
  return {
    kind: resolved.kind,
    rows: resolved.windows.map((window) => ({
      label: window.label,
      left: window.remainingPercent,
      accounts: window.members.length,
      from: poolSources(window),
    })),
  };
}

describe("resolveThreadDetailsLimits", () => {
  it("pools only the accounts the hub routes the model to, even of another driver", () => {
    const sources = [
      hub("Hub", [
        { id: "a.json", models: ["claude-opus-5-5"], limits: limitsAt(10) },
        { id: "c.json", driver: codex, models: ["gpt-5.6-sol"], limits: limitsAt(30) },
      ]),
    ];
    expect(shown(unsupported, sources, "gpt-5.6-sol[1m]")).toEqual({
      kind: "pool",
      rows: [{ label: "Session", left: 70, accounts: 1, from: { hubs: ["Hub"], signedIn: false } }],
    });
  });

  it("orders Antigravity instance limits session-first and pools hub families by timeframe", () => {
    const antigravity = ProviderDriverKind.make("antigravity");
    const agyId = ProviderInstanceId.make("antigravity");
    const agyWindows = [
      { id: "gemini-weekly", kind: "weekly" as const, label: "Weekly", usedPercent: 40 },
      { id: "3p-5h", kind: "session" as const, label: "Claude and GPT session", usedPercent: 0 },
      { id: "gemini-5h", kind: "session" as const, label: "Session", usedPercent: 20 },
      { id: "3p-weekly", kind: "weekly" as const, label: "Claude and GPT weekly", usedPercent: 60 },
    ];
    const agyProvider: ServerProvider = {
      ...claudeInstance({ checkedAt, windows: agyWindows }),
      instanceId: agyId,
      driver: antigravity,
    };

    const instanceResult = resolveThreadDetailsLimits(agyId, null, [agyProvider], [], now);
    expect(
      instanceResult?.kind === "instance"
        ? instanceResult.limits.windows.map((window) => window.id)
        : null,
    ).toEqual(["gemini-5h", "3p-5h", "gemini-weekly", "3p-weekly"]);

    const hubResult = resolveThreadDetailsLimits(
      agyId,
      null,
      [{ ...agyProvider, usageLimits: unsupported }],
      [
        hub("Hub", [
          { id: "agy.json", driver: antigravity, limits: { checkedAt, windows: agyWindows } },
        ]),
      ],
      now,
    );
    expect(
      hubResult?.kind === "pool"
        ? hubResult.windows.map((window) => [
            window.id,
            window.remainingPercent,
            window.groups?.map((group) => [group.label, group.remainingPercent]),
          ])
        : null,
    ).toEqual([
      [
        "session",
        90,
        [
          ["Gemini", 80],
          ["Claude & GPT", 100],
        ],
      ],
      [
        "weekly",
        50,
        [
          ["Gemini", 60],
          ["Claude & GPT", 40],
        ],
      ],
    ]);
  });
});
