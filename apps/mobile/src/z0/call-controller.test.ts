/* oxlint-disable t3code/no-mock-soup-in-tests -- unit tests for call-controller teardown sequencing and barrier recovery. */
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { voiceInstances, requestCallPermissionsMock, nativeCallServiceMock } = vi.hoisted(() => ({
  voiceInstances: [] as Array<{
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    mute: ReturnType<typeof vi.fn>;
    state: { phase: string; muted: boolean; lines: unknown[] };
  }>,
  requestCallPermissionsMock: vi.fn<() => Promise<boolean>>(),
  nativeCallServiceMock: vi.fn(() => null),
}));

vi.mock("./broker-io", () => ({
  createBrokerIO: vi.fn((_pairing: unknown, sink: { changed: (s: unknown) => void }) => ({ sink })),
}));

vi.mock("./call-service", () => ({
  bindCallService: vi.fn(() => () => {}),
  nativeCallService: nativeCallServiceMock,
  requestCallPermissions: requestCallPermissionsMock,
}));

vi.mock("./continuous-voice", () => ({
  ContinuousVoice: class MockContinuousVoice {
    state = { phase: "idle", muted: false, lines: [] as unknown[] };
    start = vi.fn(async () => {
      this.state = { phase: "listening", muted: false, lines: [] };
      this.io.sink.changed(this.state);
    });
    stop = vi.fn(async () => {
      this.state = { phase: "idle", muted: false, lines: [] };
    });
    mute = vi.fn();
    constructor(private readonly io: { sink: { changed: (s: unknown) => void } }) {
      voiceInstances.push(this);
    }
  },
}));

import { callState, hangUp, startCall } from "./call-controller";

const pairing = { origin: "https://z0.example", token: "tok" };

describe("call-controller teardown safety", () => {
  beforeEach(async () => {
    voiceInstances.length = 0;
    requestCallPermissionsMock.mockReset();
    requestCallPermissionsMock.mockResolvedValue(true);
    await hangUp();
  });

  it("stops local capture before publishing idle even if a state subscriber throws", async () => {
    const order: string[] = [];
    let releaseStop!: () => void;
    const unsub = callState.subscribe(() => {
      const phase = callState.get().phase;
      order.push(`state:${phase}`);
      if (phase === "idle") {
        throw new Error("foreground service stop threw");
      }
    });

    try {
      await startCall(pairing);
      const first = voiceInstances[0]!;
      first.stop.mockImplementation(async () => {
        order.push("voice.stop:start");
        await new Promise<void>((resolve) => {
          releaseStop = resolve;
        });
        order.push("voice.stop:done");
      });

      const hangP = hangUp();
      await Promise.resolve();
      // Local capture is still stopping, so idle has not been published yet.
      expect(callState.get().phase).toBe("listening");

      releaseStop();
      await expect(hangP).resolves.toBeUndefined();
      expect(callState.get().phase).toBe("idle");
      expect(order).toEqual([
        "state:listening",
        "voice.stop:start",
        "voice.stop:done",
        "state:idle",
      ]);
    } finally {
      unsub();
    }
  });

  it("does not poison releaseCapture when voice.stop rejects or throws synchronously", async () => {
    await startCall(pairing);
    voiceInstances[0]!.stop.mockRejectedValueOnce(new Error("teardown rejected"));
    await expect(hangUp()).resolves.toBeUndefined();
    expect(callState.get().phase).toBe("idle");

    // A subsequent call starts cleanly without hitting a poisoned barrier.
    await expect(startCall(pairing)).resolves.toBeUndefined();
    expect(voiceInstances).toHaveLength(2);
    expect(callState.get().phase).toBe("listening");

    voiceInstances[1]!.stop.mockImplementationOnce(() => {
      throw new Error("sync stop failure");
    });
    await expect(hangUp()).resolves.toBeUndefined();
    expect(callState.get().phase).toBe("idle");

    await expect(startCall(pairing)).resolves.toBeUndefined();
    expect(voiceInstances).toHaveLength(3);
    expect(callState.get().phase).toBe("listening");
  });

  it("does not clobber a concurrent redial while waiting on prior capture release", async () => {
    await startCall(pairing);
    let releaseFirstStop!: () => void;
    voiceInstances[0]!.stop.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseFirstStop = resolve;
        }),
    );

    const hangP = hangUp();
    const redialP = startCall(pairing);
    await Promise.resolve();
    expect(voiceInstances).toHaveLength(1);

    releaseFirstStop();
    await Promise.all([hangP, redialP]);

    expect(voiceInstances).toHaveLength(2);
    expect(callState.get().phase).toBe("listening");
  });
});
