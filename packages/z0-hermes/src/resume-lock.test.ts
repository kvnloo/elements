import { describe, expect, it } from "vite-plus/test";

import {
  INITIAL_RESUME_LOCK,
  isContentCovered,
  reduceResumeLock,
  type ResumeLockEvent,
  type ResumeLockState,
} from "./resume-lock.ts";

const run = (events: ReadonlyArray<ResumeLockEvent>, enabled = true): ResumeLockState =>
  events.reduce((s, e) => reduceResumeLock(s, e, enabled), INITIAL_RESUME_LOCK);

describe("resume lock", () => {
  it("does not lock on a quick app switch", () => {
    const s = run([
      { type: "background", at: 0 },
      { type: "foreground", at: 30_000 },
    ]);
    expect(s.kind).toBe("unlocked");
  });
  it("locks after the grace period and covers content", () => {
    const s = run([
      { type: "background", at: 0 },
      { type: "foreground", at: 30_001 },
    ]);
    expect(s.kind).toBe("locked");
    expect(isContentCovered(s)).toBe(true);
  });
  it("stays locked on cancel, unlocks on success", () => {
    const locked: ReadonlyArray<ResumeLockEvent> = [
      { type: "background", at: 0 },
      { type: "foreground", at: 60_000 },
      { type: "prompt-started" },
    ];
    expect(run([...locked, { type: "prompt-result", result: "cancelled" }]).kind).toBe("locked");
    expect(run([...locked, { type: "prompt-result", result: "failed" }]).kind).toBe("locked");
    expect(run([...locked, { type: "prompt-result", result: "success" }]).kind).toBe("unlocked");
  });
  it("never traps the owner when auth is unavailable or the lock is disabled", () => {
    const events: ReadonlyArray<ResumeLockEvent> = [
      { type: "background", at: 0 },
      { type: "foreground", at: 60_000 },
    ];
    expect(run(events, false).kind).toBe("unlocked");
    expect(
      run([...events, { type: "prompt-started" }, { type: "prompt-result", result: "unavailable" }])
        .kind,
    ).toBe("unlocked");
  });
  it("a lock survives repeated background/foreground edges until authenticated", () => {
    const s = run([
      { type: "background", at: 0 },
      { type: "foreground", at: 60_000 },
      { type: "background", at: 61_000 },
      { type: "foreground", at: 61_500 },
    ]);
    expect(s.kind).toBe("locked");
  });
});
