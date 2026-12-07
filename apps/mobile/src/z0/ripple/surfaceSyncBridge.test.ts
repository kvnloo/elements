import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));

import { castAvailable, castToRipple } from "../attention/attentionActions";
import type { Z0Pairing } from "../pairing";
import { bindSurfaceSyncCast } from "./surfaceSyncBridge";

const PAIRING: Z0Pairing = {
  origin: "https://0.taila30dc.ts.net:8791",
  token: "tok_test_12345678",
};

describe("surfaceSyncBridge", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("registers castToRipple into attentionActions and posts /v1/surface/cast with bearer auth", async () => {
    const fetchMock = vi.fn(
      async (_input: string, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            state: {
              surface: "ripple",
              thread_id: "thread-42",
              pr_url: "https://github.com/kvnloo/ripple/pull/27",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );

    const bound = bindSurfaceSyncCast(PAIRING, fetchMock);
    cleanup = bound.dispose;

    expect(castAvailable()).toBe(true);
    const result = await castToRipple({
      surface: "ripple",
      environment_id: "env-1",
      thread_id: "thread-42",
      pr_url: "https://github.com/kvnloo/ripple/pull/27",
      repo: "kvnloo/ripple",
    });

    expect(result).toBe("cast");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://0.taila30dc.ts.net:8791/v1/surface/cast");
    expect((init?.headers as Record<string, string> | undefined)?.authorization).toBe(
      "Bearer tok_test_12345678",
    );
    expect(JSON.parse(String(init?.body))).toEqual({
      target: "ripple",
      state: {
        surface: "elements",
        thread_id: "thread-42",
        pr_url: "https://github.com/kvnloo/ripple/pull/27",
        repo: "kvnloo/ripple",
      },
    });

    bound.dispose();
    expect(castAvailable()).toBe(false);
  });

  it("returns 'failed' when z0live broker rejects the cast", async () => {
    const fetchMock = vi.fn(async () => new Response("nope", { status: 503 }));
    const bound = bindSurfaceSyncCast(PAIRING, fetchMock);
    cleanup = bound.dispose;

    const result = await castToRipple({
      surface: "ripple",
      environment_id: "env-1",
      thread_id: "thread-99",
    });

    expect(result).toBe("failed");
  });
});
