import { describe, expect, it } from "vite-plus/test";

import {
  formatNextScheduledTaskRun,
  pickerRowValueClassName,
  scheduledTaskModelRowIsEmpty,
} from "./scheduledTaskPresentation";

describe("formatNextScheduledTaskRun", () => {
  it("names the rounded unit for a run later today", () => {
    const now = new Date(2026, 10, 3, 10, 0, 0).getTime();
    const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
    expect(formatNextScheduledTaskRun(at(59), now)).toBe("Next run in 59 minutes");
    expect(formatNextScheduledTaskRun(at(59.5), now)).toBe("Next run in 1 hour");
    expect(formatNextScheduledTaskRun(at(150), now)).toBe("Next run in 3 hours");
  });
});

describe("scheduledTaskModelRowIsEmpty", () => {
  it("is empty only with no catalog models and no saved selection", () => {
    expect(scheduledTaskModelRowIsEmpty(0, null)).toBe(true);
    expect(scheduledTaskModelRowIsEmpty(0, undefined)).toBe(true);
    expect(scheduledTaskModelRowIsEmpty(2, null)).toBe(false);
    expect(scheduledTaskModelRowIsEmpty(0, { instanceId: "a", model: "b" })).toBe(false);
  });
});

describe("pickerRowValueClassName (R36 P1-7)", () => {
  it("styles an empty-state row that opens provider settings as a link", () => {
    expect(pickerRowValueClassName(true)).toContain("text-primary-text");
    expect(pickerRowValueClassName(true)).toContain("underline");
    expect(pickerRowValueClassName(false)).toContain("text-foreground-muted");
    expect(pickerRowValueClassName(false)).not.toContain("underline");
  });
});
