import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

import {
  MOTION_DEADBAND,
  MOTION_SETTLE_MS,
  MotionGate,
  canAnimate,
  shouldRunFrameLoop,
  wantsSensor,
  type MotionEligibilityInput,
} from "./Z0LiquidGlassViewMotion";

const base: MotionEligibilityInput = {
  attached: true,
  windowVisible: true,
  preset: "prism",
  material: "none",
  kind: "backdrop",
  reduceMotion: false,
  thermalThrottled: false,
};

/** Simulates the Choreographer loop at 120Hz and counts doFrame callbacks. */
function simulateVsyncs(
  input: MotionEligibilityInput,
  gate: MotionGate,
  startMs: number,
  durationMs: number,
): number {
  let callbacks = 0;
  let running = shouldRunFrameLoop(input, gate, startMs);
  for (let t = startMs; t < startMs + durationMs && running; t += 1000 / 120) {
    callbacks += 1;
    running = shouldRunFrameLoop(input, gate, t);
  }
  return callbacks;
}

describe("Z0LiquidGlassView motion gate", () => {
  it("rest: zero vsync callbacks per second and no wake from a fresh gate", () => {
    const gate = new MotionGate();
    expect(shouldRunFrameLoop(base, gate, 10_000)).toBe(false);
    expect(simulateVsyncs(base, gate, 10_000, 1000)).toBe(0);
  });

  it("first sensor sample only sets the baseline", () => {
    const gate = new MotionGate();
    expect(gate.onSensorSample(0.3, 0.3, 1000)).toBe(false);
    expect(gate.isMoving(1000)).toBe(false);
  });

  it("sub-deadband sensor noise never wakes and never refreshes the settle timer", () => {
    const gate = new MotionGate();
    gate.onSensorSample(0.3, 0.3, 0);
    for (let t = 16; t < 5000; t += 16) {
      const jitter = (MOTION_DEADBAND / 2) * (t % 32 === 0 ? 1 : -1);
      expect(gate.onSensorSample(0.3 + jitter, 0.3 - jitter, t)).toBe(false);
    }
    expect(shouldRunFrameLoop(base, gate, 5000)).toBe(false);
    expect(simulateVsyncs(base, gate, 5000, 1000)).toBe(0);
  });

  it("slow drift is compared against the last ACCEPTED sample, not the previous one", () => {
    const gate = new MotionGate();
    gate.onSensorSample(0, 0, 0);
    const step = MOTION_DEADBAND / 3;
    const woke = [1, 2, 3, 4].map((i) => gate.onSensorSample(step * i, 0, i * 10));
    expect(woke).toEqual([false, false, false, true]);
  });

  it("tilt delta above the deadband wakes the loop", () => {
    const gate = new MotionGate();
    gate.onSensorSample(0, 0, 0);
    expect(gate.onSensorSample(MOTION_DEADBAND * 2, 0, 1000)).toBe(true);
    expect(shouldRunFrameLoop(base, gate, 1000)).toBe(true);
  });

  it("settles to zero vsync within the settle window after motion stops", () => {
    const gate = new MotionGate();
    gate.onSensorSample(0, 0, 0);
    gate.onSensorSample(0.2, 0, 1000);
    expect(shouldRunFrameLoop(base, gate, 1000 + MOTION_SETTLE_MS - 1)).toBe(true);
    expect(shouldRunFrameLoop(base, gate, 1000 + MOTION_SETTLE_MS)).toBe(false);
    expect(MOTION_SETTLE_MS).toBe(300);
    const callbacks = simulateVsyncs(base, gate, 1000, 3000);
    // 120Hz * 0.3s ~= 36 callbacks, then it stops by itself (no re-post).
    expect(callbacks).toBeGreaterThan(0);
    expect(callbacks).toBeLessThanOrEqual(Math.ceil((MOTION_SETTLE_MS / 1000) * 120) + 2);
    expect(simulateVsyncs(base, gate, 4000, 1000)).toBe(0);
  });

  it("native Z0MotionGate.kt SETTLE_MS stays equal to the TS twin (<=300ms native motion cap)", () => {
    const kt = NodeFS.readFileSync(
      NodeURL.fileURLToPath(
        new URL(
          "../../../modules/z0-window-glass/android/src/main/java/expo/modules/z0windowglass/Z0MotionGate.kt",
          import.meta.url,
        ),
      ),
      "utf8",
    );
    const match = /const val SETTLE_MS = (\d+)L/.exec(kt);
    expect(match).not.toBeNull();
    expect(Number(match?.[1])).toBe(MOTION_SETTLE_MS);
    expect(MOTION_SETTLE_MS).toBeLessThanOrEqual(300);
  });

  it("prop transition pulse wakes once and then settles (water without prism)", () => {
    const water = { ...base, preset: "clear", material: "water" };
    const gate = new MotionGate();
    expect(shouldRunFrameLoop(water, gate, 0)).toBe(false);
    gate.pulse(100);
    expect(shouldRunFrameLoop(water, gate, 100)).toBe(true);
    expect(shouldRunFrameLoop(water, gate, 100 + MOTION_SETTLE_MS)).toBe(false);
  });

  it("reduceMotion=true: no animation, no sensor, even right after a wake", () => {
    const input = { ...base, reduceMotion: true };
    const gate = new MotionGate();
    gate.pulse(0);
    expect(canAnimate(input)).toBe(false);
    expect(wantsSensor(input)).toBe(false);
    expect(shouldRunFrameLoop(input, gate, 1)).toBe(false);
  });

  it("thermalThrottled=true: loop disabled, sensor stays registered so thermal can re-check", () => {
    const input = { ...base, thermalThrottled: true };
    const gate = new MotionGate();
    gate.pulse(0);
    expect(shouldRunFrameLoop(input, gate, 1)).toBe(false);
    expect(wantsSensor(input)).toBe(true);
  });

  it('preset="off": nothing runs', () => {
    const input = { ...base, preset: "off", material: "water" };
    const gate = new MotionGate();
    gate.pulse(0);
    expect(canAnimate(input)).toBe(false);
    expect(wantsSensor(input)).toBe(false);
    expect(shouldRunFrameLoop(input, gate, 1)).toBe(false);
  });

  it('kind="preview" (settings strip) never animates or registers a sensor', () => {
    const input = { ...base, kind: "preview" };
    expect(canAnimate(input)).toBe(false);
    expect(wantsSensor(input)).toBe(false);
  });

  it("detached or hidden stops the loop and the sensor; reset clears the baseline", () => {
    const gate = new MotionGate();
    gate.onSensorSample(0, 0, 0);
    gate.onSensorSample(0.5, 0, 10);
    expect(shouldRunFrameLoop(base, gate, 11)).toBe(true);
    for (const input of [
      { ...base, attached: false },
      { ...base, windowVisible: false },
    ]) {
      expect(shouldRunFrameLoop(input, gate, 11)).toBe(false);
      expect(wantsSensor(input)).toBe(false);
    }
    gate.reset();
    expect(gate.isMoving(11)).toBe(false);
    // Baseline is cleared: the next sample after re-attach cannot be a spurious "motion".
    expect(gate.onSensorSample(0.9, 0.9, 20)).toBe(false);
  });

  it("non-animating presets (clear/frost, no water/quartz) never run the loop", () => {
    const input = { ...base, preset: "frost", material: "none" };
    const gate = new MotionGate();
    gate.pulse(0);
    expect(canAnimate(input)).toBe(false);
    expect(wantsSensor(input)).toBe(false);
  });

  it("quartz keeps the sensor and animates only on motion", () => {
    const input = { ...base, preset: "clear", material: "quartz" };
    expect(wantsSensor(input)).toBe(true);
    expect(shouldRunFrameLoop(input, new MotionGate(), 0)).toBe(false);
  });
});
