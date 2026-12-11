import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  MIC_TO_WIRE_MAX_POLLS,
  MicToWireProbe,
  outboundAudioPackets,
  type MicToWireSample,
} from "./mic-to-wire";

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe("MicToWireProbe", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("emits the delta between speech end and the first new outbound packet", async () => {
    const counts = [100, 100, 100, 104];
    const samples: MicToWireSample[] = [];
    const probe = new MicToWireProbe(
      () => ({ outboundPackets: async () => counts.shift() }),
      (s) => samples.push(s),
    );
    probe.speechEnded();
    await flush();
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(20);
    }
    expect(samples).toHaveLength(1);
    expect(samples[0]!.mic_to_wire_ms).toBe(60);
    expect(samples[0]!.first_upstream_packet_ts - samples[0]!.speech_end_ts).toBe(60);
  });

  it("is a no-op when stats are missing or the peer is gone", async () => {
    const emit = vi.fn();
    new MicToWireProbe(() => undefined, emit).speechEnded();
    new MicToWireProbe(() => ({}), emit).speechEnded();
    new MicToWireProbe(() => ({ outboundPackets: async () => undefined }), emit).speechEnded();
    new MicToWireProbe(
      () => ({
        outboundPackets: async () => {
          throw new Error("boom");
        },
      }),
      emit,
    ).speechEnded();
    await flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(emit).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up after a bounded number of polls and leaves no timers", async () => {
    const read = vi.fn(async () => 5);
    const emit = vi.fn();
    new MicToWireProbe(() => ({ outboundPackets: read }), emit).speechEnded();
    await flush();
    await vi.advanceTimersByTimeAsync(20 * (MIC_TO_WIRE_MAX_POLLS + 5));
    expect(emit).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(MIC_TO_WIRE_MAX_POLLS + 1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancel() clears the pending timer and suppresses late results", async () => {
    const emit = vi.fn();
    const counts = [1, 2];
    const probe = new MicToWireProbe(() => ({ outboundPackets: async () => counts.shift() }), emit);
    probe.speechEnded();
    await flush();
    expect(vi.getTimerCount()).toBe(1);
    probe.cancel();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(emit).not.toHaveBeenCalled();
  });
});

describe("outboundAudioPackets", () => {
  const report = (stats: object[]) => ({
    forEach: (cb: (s: unknown) => void) => stats.forEach(cb),
  });
  it("sums audio outbound-rtp packetsSent and ignores everything else", () => {
    expect(
      outboundAudioPackets(
        report([
          { type: "outbound-rtp", kind: "audio", packetsSent: 7 },
          { type: "outbound-rtp", mediaType: "audio", packetsSent: 3 },
          { type: "outbound-rtp", kind: "video", packetsSent: 99 },
          { type: "inbound-rtp", kind: "audio", packetsSent: 50 },
        ]),
      ),
    ).toBe(10);
  });
  it("returns undefined when there is no audio outbound stat", () => {
    expect(outboundAudioPackets(report([{ type: "candidate-pair" }]))).toBeUndefined();
  });
});
