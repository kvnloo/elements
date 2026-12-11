// Phone-side mic-to-wire latency (benchmark J3): ms from the local speech-end signal
// (`input_audio_buffer.speech_stopped`) to the first outbound RTP packet counted after it.
// Event-driven: one bounded setTimeout chain per speech end, cancelled on teardown; no setInterval.

export interface OutboundStatsSource {
  /** Cumulative outbound-rtp audio `packetsSent`, or undefined when stats are unavailable. */
  outboundPackets?(): Promise<number | undefined>;
}

export interface MicToWireSample {
  speech_end_ts: number;
  first_upstream_packet_ts: number;
  mic_to_wire_ms: number;
}

export const MIC_TO_WIRE_POLL_MS = 20;
export const MIC_TO_WIRE_MAX_POLLS = 25;

export class MicToWireProbe {
  private timer?: ReturnType<typeof setTimeout>;
  private run = 0;

  constructor(
    private readonly source: () => OutboundStatsSource | undefined,
    private readonly emit: (sample: MicToWireSample) => void,
    private readonly now: () => number = Date.now,
  ) {}

  /** Call at speech end. No-op when stats are unavailable; never throws or blocks the caller. */
  speechEnded(): void {
    this.cancel();
    const read = this.source()?.outboundPackets;
    const peer = this.source();
    if (typeof read !== "function" || !peer) return;
    const run = ++this.run;
    const speechEnd = this.now();
    void read
      .call(peer)
      .then((baseline) => {
        if (baseline === undefined || run !== this.run) return;
        this.poll(run, peer, baseline, speechEnd, 0);
      })
      .catch(() => {});
  }

  private poll(
    run: number,
    peer: OutboundStatsSource,
    baseline: number,
    speechEnd: number,
    attempt: number,
  ): void {
    if (attempt >= MIC_TO_WIRE_MAX_POLLS) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (run !== this.run) return;
      void peer
        .outboundPackets?.()
        .then((packets) => {
          if (run !== this.run || packets === undefined) return;
          if (packets > baseline) {
            const first = this.now();
            this.emit({
              speech_end_ts: speechEnd,
              first_upstream_packet_ts: first,
              mic_to_wire_ms: Math.max(0, first - speechEnd),
            });
            return;
          }
          this.poll(run, peer, baseline, speechEnd, attempt + 1);
        })
        .catch(() => {});
    }, MIC_TO_WIRE_POLL_MS);
  }

  cancel(): void {
    this.run++;
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}

/** Sum outbound-rtp audio packetsSent from an RTCStatsReport-like `forEach` source. */
export function outboundAudioPackets(report: {
  forEach(cb: (stat: unknown) => void): void;
}): number | undefined {
  let total: number | undefined;
  report.forEach((stat) => {
    if (typeof stat !== "object" || stat === null) return;
    const s = stat as {
      type?: unknown;
      kind?: unknown;
      mediaType?: unknown;
      packetsSent?: unknown;
    };
    if (s.type !== "outbound-rtp" || (s.kind ?? s.mediaType) !== "audio") return;
    if (typeof s.packetsSent === "number") total = (total ?? 0) + s.packetsSent;
  });
  return total;
}
